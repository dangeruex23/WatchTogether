// Finish the Trakt device auth and bind to a username
const { exchangeDeviceCode, tokens } = require("../lib/core");

function sendJSON(res, obj, status = 200) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.end(JSON.stringify(obj));
}

module.exports = async (req, res) => {
  try {
    const url = new URL(req.url, "http://x");
    const device_code = url.searchParams.get("dc");
    const username = url.searchParams.get("username");

    if (!device_code) return sendJSON(res, { err: "missing_dc" }, 400);
    const tok = await exchangeDeviceCode(device_code);

    if (username) {
      tokens.set(username, tok);
      return sendJSON(res, { ok: true, bound: username });
    }

    // If no username provided, just show token basics (for debugging)
    return sendJSON(res, { ok: true, note: "authorized; call again with ?username=YOUR_TRAKT_USERNAME to bind" });
  } catch (e) {
    console.error("auth-poll error", e);
    return sendJSON(res, { err: "auth_poll_failed" }, 500);
  }
};
