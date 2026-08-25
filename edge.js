const http = require("http");

const ORIGIN_URL = "http://localhost:5001";

// In-memory cache
// key → { data, expiry }
const cache = new Map();

const TTL = 10 * 1000; // 10 seconds

let cacheHits = 0;
let cacheMisses = 0;

function getCacheKey(req) {
    return `${req.method}:${req.url}`;
}

function getStats() {
    const total = cacheHits + cacheMisses;
    return {
        hits: cacheHits,
        misses: cacheMisses,
        hitRatio: total === 0 ? 0 : cacheHits / total
    };
}


const server = http.createServer((req, res) => {

    if (req.url === "/stats") {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify(getStats()));
    }

    if (req.url === "/data" && req.method === "GET") {

        const key = getCacheKey(req);

        // 1. CHECK CACHE
        const cached = cache.get(key);

        if (cached && cached.expiry > Date.now()) {
            console.log("CACHE HIT");

            res.writeHead(200, {
                "Content-Type": "application/json",
                "X-Cache": "HIT"
            });

            return res.end(cached.data);
        }

        cacheMisses++;
        
        console.log("CACHE MISS");

        const start = Date.now();

        // 2. FETCH FROM ORIGIN
        http.get(`${ORIGIN_URL}/data`, (originRes) => {

            let data = "";

            originRes.on("data", (chunk) => {
                data += chunk;
            });

            originRes.on("end", () => {

                const duration = Date.now() - start;

                // 3. STORE IN CACHE
                cache.set(key, {
                    data,
                    expiry: Date.now() + TTL
                });

                // 4. RETURN RESPONSE
                res.writeHead(200, {
                    "Content-Type": "application/json",
                    "X-Cache": "MISS",
                    "X-Edge-Time": `${duration}ms`
                });

                res.end(data);
            });

        }).on("error", () => {
            res.writeHead(500);
            res.end("Origin error");
        });

    } else {
        res.writeHead(404);
        res.end("Not Found");
    }
});

server.listen(5000, () => {
    console.log("Edge server running with CACHE at http://localhost:5000");
});