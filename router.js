const http = require("http");

const edges = {
  us: "http://localhost:5002",
  in: "http://localhost:5004",
  jp: "http://localhost:5003"
};

function pickEdge(url) {
  if (url.includes("region=in")) return edges.in;
  if (url.includes("region=jp")) return edges.jp;
  return edges.us;
}

const server = http.createServer((req, res) => {
  const edgeUrl = pickEdge(req.url);

  console.log(`Routing ${req.url} → ${edgeUrl}`);

  const target = `${edgeUrl}${req.url}`;

  http.get(target, (edgeRes) => {
    let data = "";

    edgeRes.on("data", (chunk) => {
      data += chunk;
    });

    edgeRes.on("end", () => {
      res.writeHead(edgeRes.statusCode || 200, {
        "Content-Type": edgeRes.headers["content-type"] || "application/json",
        "X-Routed-To": edgeUrl
      });

      res.end(data);
    });

  }).on("error", (err) => {
    console.error(`Failed to connect to ${edgeUrl}:`, err.message);

    res.writeHead(502, {
      "Content-Type": "application/json"
    });

    res.end(JSON.stringify({
      error: "Edge server unavailable",
      edge: edgeUrl,
      details: err.message
    }));
  });
});

server.listen(4000, () => {
  console.log("Router running on http://localhost:4000");
});
