const http = require("http");
const url = require("url");
const zlib = require("zlib");

const PORT = 5003;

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

    const acceptEncoding = req.headers["accept-encoding"] || "";
    const supportsGzip = acceptEncoding.includes("gzip");

    const chunks = [];
    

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
        const totalTime = Date.now() - now;

        console.log("CACHE HIT:", key);

        cache.delete(key);
        cache.set(key, cached);
         

        if (supportsGzip) {
          const compressed = zlib.gzipSync(cached.data);

          res.writeHead(200, {
            "Content-Type": "application/json",
            "Content-Encoding": "gzip",
            "X-Cache": "HIT",
            "X-Edge-Time": `${totalTime}ms`
          });

          return res.end(compressed);
        }

        res.writeHead(200, {
          "Content-Type": "application/json",
          "X-Cache": "HIT",
          "X-Edge-Time": `${totalTime}ms`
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

        const originStart = Date.now();
        const chunks = [];

        if (originRes.statusCode >= 400) {
          originRes.resume();
          reject(
            new Error(`Origin returned ${originRes.statusCode}`)
          );
          return;
        }

        // Collect chunks for caching
        originRes.on("data", chunk => {
          chunks.push(chunk);
        });

        originRes.on("end", () => {
          const originTime = Date.now() - originStart;
          const fullData = Buffer.concat(chunks).toString();

          setCache(key, {
            data: fullData,
            expiry: Date.now() + TTL
          });

          console.log("Stored in cache:", key);

          resolve({
            data: fullData,
            originTime
          });
        });

        // Stream origin response directly to client
        const acceptEncoding = req.headers["accept-encoding"] || "";
        const supportsGzip = acceptEncoding.includes("gzip");

        let stream = originRes;

        if (supportsGzip) {
          const gzip = zlib.createGzip();
          res.setHeader("Content-Encoding", "gzip");
          stream = originRes.pipe(gzip);
        }

        res.writeHead(200, {
          "Content-Type": "application/json",
          "X-Cache": "MISS"
        });

        stream.pipe(res);

      }).on("error", reject);
    });

    pendingRequests.set(key, originPromise);

    originPromise
      .then(({ data, originTime }) => {

        pendingRequests.delete(key);

        // Response has already been streamed to the client.
        // Nothing else needs to be sent here.
        console.log(
          "ORIGIN RESPONSE:",
          key,
          `${originTime}ms`
        );

      })
      .catch(error => {

        console.error("ORIGIN ERROR:", error.message);

        pendingRequests.delete(key);

        if (!res.headersSent) {
          res.writeHead(500, {
            "Content-Type": "text/plain"
          });

          res.end("Origin error");
        }
      });

    return;
  }

  res.writeHead(404);
  res.end("Not Found");
});

server.listen(PORT, () => {
  console.log(`Japan Edge running on http://localhost:${PORT}`);
});
