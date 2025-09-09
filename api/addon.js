// Vercel serverless handler for the Stremio add-on
// This single function answers both /manifest.json and /catalog/... requests.
// vercel.json will rewrite those URLs here.

const { manifest, catalogHandler } = require("../lib/core");

function sendJSON(res, obj, status = 200) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.end(JSON.stringify(obj));
}

function notFound(res) {
  sendJSON(res, { err: "not_found" }, 404);
}

module.exports = async (req, res) => {
  try {
    const url = new URL(req.url, "http://x"); // base not used, just to parse
    const path = url.pathname;                // e.g. /manifest.json or /catalog/movie/xyz.json
    const q = Object.fromEntries(url.searchParams.entries());

    // 1) Manifest
    if (path === "/manifest.json" || path === "/manifest") {
      return sendJSON(res, manifest);
    }

    // 2) Catalog: /catalog/:type/:id(.json)? with optional ?extra= JSON
    // Stremio typically calls: /catalog/movie/friends_watching_now_movies.json?extra=...
    if (path.startsWith("/catalog/")) {
      const parts = path.split("/").filter(Boolean); // ["catalog","movie","friends_watching_now_movies.json"]
      const type = parts[1];
      let id = parts[2] || "";

      // strip .json if present
      if (id.endsWith(".json")) id = id.slice(0, -5);

      // Parse extra -> config
      let extra = {};
      if (q.extra) {
        try { extra = JSON.parse(q.extra); } catch (_) {}
      }
      const config = extra.config || {};

      const result = await catalogHandler({ type, id, config, extra });
      return sendJSON(res, result || { metas: [] });
    }

    // 3) Otherwise
    return notFound(res);
  } catch (e) {
    console.error("addon handler error:", e);
    return sendJSON(res, { err: "internal_error" }, 500);
  }
};
