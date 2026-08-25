const http = require("http");
const url = require("url");

function randomDelay(min = 200, max = 1000) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

const server = http.createServer((req, res) => {

  console.log(`Origin received: ${req.method} ${req.url}`);

  const parsedUrl = url.parse(req.url, true);

  if (parsedUrl.pathname === "/data" && req.method === "GET") {

    const id = parsedUrl.query.id || "none";

    const delay = randomDelay(200, 1000);

    setTimeout(() => {

      const response = {
        id: id,
        message: "Hello from ORIGIN server",
        timestamp: new Date().toISOString(),
        processingTimeMs: delay
      };

      res.writeHead(200, {
        "Content-Type": "application/json"
      });

      res.end(JSON.stringify(response));

    }, delay);

  } else {

    res.writeHead(404);
    res.end("Not Found");
  }
});

const PORT = 5001;

server.listen(PORT, () => {
  console.log(`Origin running at http://localhost:${PORT}`);
});
