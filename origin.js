const http = require("http");
const url = require("url");

function randomDelay(min = 200, max = 1000) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

let version = 1;

const server = http.createServer((req, res) => {

  console.log(`Origin received: ${req.method} ${req.url}`);

  const parsedUrl = url.parse(req.url, true);


  // GET /data

  if (req.method === "GET" && parsedUrl.pathname === "/data") {

    const id = parsedUrl.query.id || "none";
    const delay = randomDelay(200, 1000);

    setTimeout(() => {

      const response = {
        id,
        message: "Hello from ORIGIN server",
        version,
        timestamp: new Date().toISOString(),
        processingTimeMs: delay
      };

      res.writeHead(200, {
        "Content-Type": "application/json"
      });

      res.end(JSON.stringify(response));

    }, delay);
    return;
  }


  // POST /update

  if (req.method === "POST" && parsedUrl.pathname === "/update") {
    version++;

    console.log("Origin version updated to:", version);


    // Tell edge to invalidate its cached /data entries
    const invalidateRequest = http.request(
      {
        hostname: "localhost",
        port: 5000,
        path: "/invalidate",
        method: "POST"
      },
      invalidateRes => {

        let data = "";

        invalidateRes.on("data", chunk => { data += chunk;});

        invalidateRes.on("end", () => {

          console.log(
            "Edge invalidation response:",
            data
          );

          res.writeHead(200, {
            "Content-Type": "application/json"
          });

          res.end(
            JSON.stringify({
              status: "update_complete",
              newVersion: version,
              invalidation: JSON.parse(data)
            })
          );
        });
      }
    );


    invalidateRequest.on("error", error => {

      console.error(
        "Failed to invalidate edge:",
        error.message
      );

      res.writeHead(500, {
        "Content-Type": "text/plain"
      });

      res.end(
        "Failed to invalidate edge"
      );
    });


    invalidateRequest.end();

    return;
  }


  // 404

  res.writeHead(404);
  res.end("Not Found");
});


const PORT = 5001;

server.listen(PORT, () => {

  console.log(
    `Origin running at http://localhost:${PORT}`
  );

});
