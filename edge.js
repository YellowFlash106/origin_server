const http = require("http");
const url = require("url");

const ORIGIN_URL = "http://localhost:5001";

const TTL = 100 * 1000; // 100 seconds
const MAX_CACHE_SIZE = 3;

const cache = new Map();
const pendingRequests = new Map();

let cacheHits = 0;
let cacheMisses = 0;

const metrics = {
  totalRequests: 0,
  hits: 0,
  misses: 0,
  originTimeTotal: 0,
  edgeTimeTotal: 0
};


// CACHE KEY

function getCacheKey(req) {
  const parsedUrl = url.parse(req.url, true);

  const pathname = parsedUrl.pathname;
  const query = parsedUrl.query;

  const sortedKeys = Object.keys(query).sort();

  const normalizedQuery = sortedKeys
    .map(key => {
      return `${encodeURIComponent(key)}=${encodeURIComponent(query[key])}`;
    })
    .join("&");

  return `${req.method}:${pathname}${
    normalizedQuery ? "?" + normalizedQuery : ""
  }`;
}


// LRU CACHE

function setCache(key, value) {

  // If key already exists, remove it first.
  // This lets us move it to the newest position.
  if (cache.has(key)) {
    cache.delete(key);
  }

  // Remove oldest item if cache is full.
  if (cache.size >= MAX_CACHE_SIZE) {
    const oldestKey = cache.keys().next().value;

    if (oldestKey) {
      cache.delete(oldestKey);
      console.log("LRU EVICTED:", oldestKey);
    }
  }

  cache.set(key, value);

  console.log("CACHE STORED:", key);
  console.log("CACHE KEYS:", [...cache.keys()]);
}


// MOVE CACHE ENTRY TO MOST RECENT

function touchCache(key, value) {
  cache.delete(key);
  cache.set(key, value);
}


// FETCH FROM ORIGIN

function fetchFromOrigin(originUrl) {

  return new Promise((resolve, reject) => {

    const originStart = Date.now();

    http.get(originUrl, originRes => {

      let data = "";

      originRes.on("data", chunk => {
        data += chunk;
      });

      originRes.on("end", () => {

        const originTime = Date.now() - originStart;

        if (originRes.statusCode >= 400) {
          reject(
            new Error(`Origin returned ${originRes.statusCode}`)
          );
          return;
        }

        resolve({
          data,
          originTime
        });
      });

    }).on("error", reject);
  });
}


// SERVER

const server = http.createServer(async (req, res) => {

  const requestStart = Date.now();

  console.log(`\nREQUEST: ${req.method} ${req.url}`);


  // STATS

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
      }, null, 2)
    );
  }


  // METRICS

  if (req.url === "/metrics") {

    const hitRatio =
      metrics.totalRequests
        ? metrics.hits / metrics.totalRequests
        : 0;

    const avgOrigin =
      metrics.misses
        ? metrics.originTimeTotal / metrics.misses
        : 0;

    const avgEdge =
      metrics.totalRequests
        ? metrics.edgeTimeTotal / metrics.totalRequests
        : 0;

    res.writeHead(200, {
      "Content-Type": "application/json"
    });

    return res.end(
      JSON.stringify({
        totalRequests: metrics.totalRequests,
        hits: metrics.hits,
        misses: metrics.misses,
        hitRatio,
        avgOriginTime: avgOrigin,
        avgEdgeTime: avgEdge
      }, null, 2)
    );
  }


  // INVALIDATE ALL /data CACHE

  if (
    req.method === "POST" &&
    req.url === "/invalidate"
  ) {

    console.log("INVALIDATION RECEIVED");

    for (const key of [...cache.keys()]) {

      if (key.startsWith("GET:/data")) {

        cache.delete(key);

        console.log("INVALIDATED:", key);
      }
    }

    res.writeHead(200, {
      "Content-Type": "application/json"
    });

    return res.end(
      JSON.stringify({
        status: "invalidated",
        cacheKeys: [...cache.keys()]
      })
    );
  }


  // PURGE

  if (
    req.method === "POST" &&
    req.url.startsWith("/purge")
  ) {

    const parsed = url.parse(req.url, true);

    const purgeUrl = parsed.query.key;

    // Purge specific key
    if (purgeUrl) {

      const fakeReq = {
        method: "GET",
        url: purgeUrl
      };

      const key = getCacheKey(fakeReq);

      const deleted = cache.delete(key);

      console.log("PURGE:", {
        key,
        deleted
      });

      res.writeHead(200, {
        "Content-Type": "application/json"
      });

      return res.end(
        JSON.stringify({
          status: deleted ? "purged" : "not_found",
          key
        })
      );
    }

    // Purge everything
    cache.clear();

    console.log("PURGED ALL CACHE");

    res.writeHead(200, {
      "Content-Type": "application/json"
    });

    return res.end(
      JSON.stringify({
        status: "purged_all"
      })
    );
  }


  // GET /data

  if (
    req.method === "GET" &&
    req.url.startsWith("/data")
  ) {

    const key = getCacheKey(req);

    console.log("CACHE KEY:", key);

    // CHECK CACHE

    const cached = cache.get(key);

    if (cached) {

      const now = Date.now();

      // Cache still valid
      if (cached.expiry > now) {

        cacheHits++;

        metrics.totalRequests++;
        metrics.hits++;

        // Move to newest position for LRU
        touchCache(key, cached);

        const edgeTime = Date.now() - requestStart;

        metrics.edgeTimeTotal += edgeTime;

        console.log("CACHE HIT:", key);

        res.writeHead(200, {
          "Content-Type": "application/json",
          "X-Cache": "HIT",
          "X-Edge-Time": `${edgeTime}ms`
        });

        return res.end(cached.data);
      }

      // Cache expired
      console.log("CACHE EXPIRED:", key);

      cache.delete(key);
    }


    // REQUEST COALESCING

    if (pendingRequests.has(key)) {

      console.log(
        "WAITING FOR EXISTING ORIGIN REQUEST:",
        key
      );

      try {

        const result = await pendingRequests.get(key);

        const edgeTime = Date.now() - requestStart;

        metrics.totalRequests++;
        metrics.edgeTimeTotal += edgeTime;

        res.writeHead(200, {
          "Content-Type": "application/json",
          "X-Cache": "COALESCED",
          "X-Edge-Time": `${edgeTime}ms`
        });

        return res.end(result.data);

      } catch (error) {

        res.writeHead(500, {
          "Content-Type": "text/plain"
        });

        return res.end("Origin error");
      }
    }


    // CACHE MISS

    cacheMisses++;

    console.log("CACHE MISS:", key);

    const originUrl = `${ORIGIN_URL}${req.url}`;

    console.log("FORWARDING:", originUrl);


    // CREATE ORIGIN REQUEST

    const originPromise = fetchFromOrigin(originUrl);

    pendingRequests.set(key, originPromise);


    try {

      const result = await originPromise;

      // STORE RESPONSE IN CACHE

      let version = null;

      try {
        const parsedData = JSON.parse(result.data);

        version = parsedData.version ?? null;
      } catch (error) {
        // Response isn't JSON or doesn't contain version.
      }

      setCache(key, {
        data: result.data,
        version,
        expiry: Date.now() + TTL
      });


      // Remove pending request
      pendingRequests.delete(key);


      // METRICS

      metrics.totalRequests++;
      metrics.misses++;

      metrics.originTimeTotal += result.originTime;

      const edgeTime = Date.now() - requestStart;

      metrics.edgeTimeTotal += edgeTime;


      console.log("ORIGIN RESPONSE:", key);
      console.log("Origin time:", result.originTime + "ms");
      console.log("Edge time:", edgeTime + "ms");


      // RESPONSE

      res.writeHead(200, {
        "Content-Type": "application/json",
        "X-Cache": "MISS",
        "X-Origin-Time": `${result.originTime}ms`,
        "X-Edge-Time": `${edgeTime}ms`
      });

      return res.end(result.data);

    } catch (error) {

      console.error(
        "ORIGIN ERROR:",
        error.message
      );

      pendingRequests.delete(key);

      res.writeHead(500, {
        "Content-Type": "text/plain"
      });

      return res.end("Origin error");
    }
  }


  // 404

  res.writeHead(404);
  res.end("Not Found");
});


// START SERVER

server.listen(5000, () => {

  console.log(
    "Edge with LRU running at http://localhost:5000"
  );

});
