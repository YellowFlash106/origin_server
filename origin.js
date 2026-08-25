const http = require("http");

function randomDelay(min = 200, max = 1000) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

const server = http.createServer((req, res) => {
  if (req.url === "/data" && req.method === "GET") {
    
    const delay = randomDelay(200, 1000);

    setTimeout(() => {
      const response = {
        message: "Hello from ORIGIN server",
        timestamp: new Date().toISOString(),
        processingTimeMs: delay,
      };

      res.writeHead(200, {
        "Content-Type": "application/json",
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