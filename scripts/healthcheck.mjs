// Docker healthcheck: exits 0 when the MCP HTTP endpoint answers on
// 127.0.0.1. A request without the bearer token must get 401, which
// proves the server is up without putting the token in the check.
const port = process.env.MCP_HTTP_PORT || "3333";
try {
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    signal: AbortSignal.timeout(3000),
  });
  process.exit(res.status === 401 ? 0 : 1);
} catch {
  process.exit(1);
}
