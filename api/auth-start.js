// Start the Trakt device auth flow
const { createDeviceCode } = require("../lib/core");

function sendJSON(res, obj, status = 200) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.end(JSON.stringify(obj));
}

module.exports = async (_req, res) => {
  try {
    const dc = await createDeviceCode();
    // Show simple instructions in browser
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`
      <h1>Trakt Device Login</h1>
      <p>Go to <a href="${dc.verification_url}" target="_blank">${dc.verification_url}</a></p>
      <p>Enter this code: <b>${dc.user_code}</b></p>
      <p>Leave this page open. Next step: call <code>/api/auth-poll?dc=${dc.device_code}&username=YOUR_TRAKT_USERNAME</code></p>
    `);
  } catch (e) {
    console.error("auth-start error", e);
    sendJSON(res, { err: "auth_start_failed" }, 500);
  }
};
