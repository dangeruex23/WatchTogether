/* Core logic shared by all serverless endpoints (CommonJS) */
const fetch = require("node-fetch");

// -------- Trakt config --------
const TRAKT_API = "https://api.trakt.tv";
const CLIENT_ID = process.env.TRAKT_CLIENT_ID;
const CLIENT_SECRET = process.env.TRAKT_CLIENT_SECRET;

// NOTE: Serverless functions are stateless. For a quick start we keep tokens in memory.
// For production, swap this for a small DB (Vercel KV/Upstash/Mongo).
const tokens = new Map(); // username -> { access_token, refresh_token, created_at, expires_in }

const traktHeaders = (accessToken) => ({
  "Content-Type": "application/json",
  "trakt-api-version": "2",
  "trakt-api-key": CLIENT_ID,
  ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {})
});

// -------- Device flow (OAuth) --------
async function createDeviceCode() {
  const r = await fetch(`${TRAKT_API}/oauth/device/code`, {
    method: "POST",
    headers: traktHeaders(),
    body: JSON.stringify({ client_id: CLIENT_ID })
  });
  if (!r.ok) throw new Error("device_code_failed");
  return r.json(); // { device_code, user_code, verification_url, expires_in, interval }
}

async function exchangeDeviceCode(device_code) {
  const r = await fetch(`${TRAKT_API}/oauth/device/token`, {
    method: "POST",
    headers: traktHeaders(),
    body: JSON.stringify({
      code: device_code,
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET
    })
  });
  if (!r.ok) throw new Error(`token_exchange_failed_${r.status}`);
  return r.json(); // { access_token, refresh_token, created_at, expires_in, ... }
}

async function refreshToken(refresh_token) {
  const r = await fetch(`${TRAKT_API}/oauth/token`, {
    method: "POST",
    headers: traktHeaders(),
    body: JSON.stringify({
      refresh_token,
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      grant_type: "refresh_token"
    })
  });
  if (!r.ok) throw new Error("refresh_failed");
  return r.json();
}

async function getAuth(username) {
  const t = tokens.get(username);
  if (!t) throw new Error("not_authenticated");
  const now = Math.floor(Date.now() / 1000);
  if (t.created_at + t.expires_in - 120 > now) return t; // still valid
  const nt = await refreshToken(t.refresh_token);
  tokens.set(username, nt);
  return nt;
}

// -------- Trakt data fetchers --------
async function getFriends(username, accessToken) {
  const r = await fetch(`${TRAKT_API}/users/${encodeURIComponent(username)}/friends`, {
    headers: traktHeaders(accessToken)
  });
  if (!r.ok) throw new Error("friends_failed");
  const arr = await r.json();
  return arr
    .map(x => (x.user?.username || x.user?.ids?.slug))
    .filter(Boolean);
}

async function getWatching(username, accessToken) {
  const r = await fetch(`${TRAKT_API}/users/${encodeURIComponent(username)}/watching`, {
    headers: traktHeaders(accessToken)
  });
  if (r.status === 204) return null; // not watching
  if (!r.ok) return null;
  return r.json();
}

async function getRecent(username, accessToken) {
  const r = await fetch(`${TRAKT_API}/users/${encodeURIComponent(username)}/history?limit=1&page=1`, {
    headers: traktHeaders(accessToken)
  });
  if (!r.ok) return null;
  const arr = await r.json();
  return arr[0] || null;
}

// -------- Mapping to Stremio "meta stubs" --------
function toMetaStub(friend, item) {
  if (!item) return null;
  const isMovie = !!item.movie;
  const base = isMovie ? item.movie : (item.show || {});
  const ids = base.ids || {};

  const imdb = ids.imdb && ids.imdb.startsWith("tt") ? ids.imdb : null;
  const tmdb = ids.tmdb ? String(ids.tmdb) : null;

  // Prefer IMDB id; otherwise encode tmdb with a prefix Stremio understands
  const id = imdb || (isMovie ? (tmdb ? `tmdb:movie:${tmdb}` : null) : (tmdb ? `tmdb:show:${tmdb}` : null));
  if (!id) return null;

  const title = base.title || "Unknown";
  let name = `${friend} is watching ${title}`;
  if (item.type === "episode" && item.episode) {
    name = `${friend} is watching ${title} S${String(item.episode.season).padStart(2, "0")}E${String(item.episode.number).padStart(2, "0")}`;
  }

  return { id, type: isMovie ? "movie" : "series", name };
}

// -------- Stremio manifest & catalog handler --------
const manifest = {
  id: "com.ox4.watchtogether",
  version: "1.0.0",
  name: "WatchTogether (Trakt Friends)",
  description: "See what your Trakt friends are watching (now & recent).",
  resources: ["catalog"],
  types: ["movie", "series"],
  idPrefixes: ["tt", "tmdb:movie:", "tmdb:show:"],
  catalogs: [
    { type: "movie", id: "friends_watching_now_movies", name: "Friends — Watching Now (Movies)" },
    { type: "series", id: "friends_watching_now_series", name: "Friends — Watching Now (Series)" },
    { type: "movie", id: "friends_recent_movies", name: "Friends — Watched Recently (Movies)" },
    { type: "series", id: "friends_recent_series", name: "Friends — Watched Recently (Series)" }
  ],
  // Stremio will render a small settings UI for this key
  config: [
    { key: "trakt_username", title: "Your Trakt Username", type: "text", required: true },
    { key: "note", title: "Note", type: "info", value: "Open /api/auth-start to link your Trakt account (device code)." }
  ]
};

// Minimal catalog handler compatible with serverless routing
async function catalogHandler({ type, id, config }) {
  try {
    const username = config?.trakt_username;
    if (!username) return { metas: [] };

    const auth = await getAuth(username);
    const friends = await getFriends(username, auth.access_token);
    const metas = [];

    if (id.startsWith("friends_watching_now")) {
      const list = await Promise.all(
        friends.map(async f => ({ f, item: await getWatching(f, auth.access_token) }))
      );
      list.forEach(({ f, item }) => {
        const m = toMetaStub(f, item);
        if (!m) return;
        if ((type === "movie" && m.type === "movie") || (type === "series" && m.type === "series")) metas.push(m);
      });
    } else if (id.startsWith("friends_recent")) {
      const list = await Promise.all(
        friends.map(async f => ({ f, item: await getRecent(f, auth.access_token) }))
      );
      list.forEach(({ f, item }) => {
        const m = toMetaStub(f, item);
        if (!m) return;
        if ((type === "movie" && m.type === "movie") || (type === "series" && m.type === "series")) metas.push(m);
      });
    }

    // de-duplicate by ID
    const seen = new Set();
    const unique = metas.filter(m => !seen.has(m.id) && seen.add(m.id));
    return { metas: unique };
  } catch (e) {
    console.error("catalogHandler error:", e.message);
    return { metas: [] };
  }
}

module.exports = {
  manifest,
  catalogHandler,
  // auth helpers used by /api/auth-* endpoints
  createDeviceCode,
  exchangeDeviceCode,
  tokens
};
