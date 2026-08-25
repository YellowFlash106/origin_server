const http = require("http");
const url = require("url");

const ORIGIN_URL = "http://localhost:5001";

const cache = new Map();
const pendingRequests = new Map();

const TTL = 100 * 1000;  
const MAX_CACHE_SIZE = 3;

let cacheHits = 0;
let cacheMisses = 0;

function getCacheKey(req) {
  const parsedUrl = url.parse(req.url, true);

  const pathname = parsedUrl.pathname;
  const query = parsedUrl.query;

  const sortedKeys = Object.keys(query).sort();

  const normalizedQuery = sortedKeys
    .map(
      key =>
        `${encodeURIComponent(key)}=${encodeURIComponent(query[key])}`
    )
    .join("&");

  return `${req.method}:${pathname}${
    normalizedQuery ? "?" + normalizedQuery : ""
  }`;
}

function setCache(key, value) {
  if (cache.has(key)) {
    cache.delete(key);
  }

  if (cache.size >= MAX_CACHE_SIZE) {
    const oldestKey = cache.keys().next().value;

    cache.delete(oldestKey);

    // console.log("LRU EVICTED:", oldestKey);
  }

  cache.set(key, value);

//   console.log("CACHE STORED:", key);
//   console.log("CACHE KEYS:", [...cache.keys()]);
}

const server = http.createServer((req, res) => {

//   console.log("REQUEST:", req.method, req.url);

  if (req.url === "/stats") {
    const total = cacheHits + cacheMisses;

    res.writeHead(200, {
      "Content-Type": "application/json"
    });

    return res.end(
      JSON.stringify({
        hits: cacheHits,
        misses: cacheMisses,
        hitRatio: total ? cacheHits / total : 0,
        cacheSize: cache.size,
        cacheKeys: [...cache.keys()]
      })
    );
  }

  if (req.url.startsWith("/data") && req.method === "GET") {

    const key = getCacheKey(req);

    // console.log("CACHE KEY:", key);

    const cached = cache.get(key);

    if (cached) {

      const now = Date.now();

    //   console.log("CACHE LOOKUP:", {
    //     key,
    //     now,
    //     expiry: cached.expiry,
    //     remaining: cached.expiry - now
    //   });

      if (cached.expiry > now) {

        cacheHits++;

        console.log("CACHE HIT:", key);

        cache.delete(key);
        cache.set(key, cached);

        res.writeHead(200, {
          "Content-Type": "application/json",
          "X-Cache": "HIT"
        });

        return res.end(cached.data);
      }

    //   console.log("CACHE EXPIRED:", key);

      cache.delete(key);
    }

    if (pendingRequests.has(key)) {

    //   console.log("WAITING FOR EXISTING ORIGIN REQUEST:", key);

      pendingRequests
        .get(key)
        .then(data => {

          res.writeHead(200, {
            "Content-Type": "application/json",
            "X-Cache": "COALESCED"
          });

          res.end(data);

        })
        .catch(() => {

          res.writeHead(500);
          res.end("Origin error");

        });

      return;
    }
    cacheMisses++;

    console.log("CACHE MISS:", key);

    const start = Date.now();

    const originUrl = `${ORIGIN_URL}${req.url}`;

    console.log("FORWARDING:", originUrl);
    const originPromise = new Promise((resolve, reject) => {

      http.get(originUrl, originRes => {

        let data = "";

        originRes.on("data", chunk => {
          data += chunk;
        });

        originRes.on("end", () => {
          if (originRes.statusCode >= 400) {
            reject(
              new Error(`Origin returned ${originRes.statusCode}`)
            );
            return;
          }
          resolve(data);
        });
      }).on("error", reject);

    });

    pendingRequests.set(key, originPromise);

    originPromise
      .then(data => {

        const latency = Date.now() - start;

        setCache(key, {
          data: data,
          expiry: Date.now() + TTL
        });

        pendingRequests.delete(key);

        // console.log("ORIGIN RESPONSE");
        // console.log("EDGE TIME:", `${latency}ms`);

        res.writeHead(200, {
          "Content-Type": "application/json",
          "X-Edge-Time": `${latency}ms`,
          "X-Cache": "MISS"
        });

        res.end(data);

      })
      .catch(error => {

        console.error("ORIGIN ERROR:", error.message);
        pendingRequests.delete(key);

        res.writeHead(500, {
          "Content-Type": "text/plain"
        });
        res.end("Origin error");
      });

    return;
  }

  res.writeHead(404);
  res.end("Not Found");
});

server.listen(5000, () => {
  console.log("Edge with LRU running at http://localhost:5000");
});
