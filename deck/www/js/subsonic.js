/* CROSS-STREAM · subsonic.js — talks to the engine (Navidrome) through /rest on the same origin.
   Auth: Subsonic token scheme. t = md5(password + salt); the password itself is never stored,
   only (u, s, t). Every response is JSON wrapped in "subsonic-response". */
(function (root) {
  "use strict";
  const API_VERSION = "1.16.1";
  const CLIENT = "cross-stream";
  const KEY = "xs.auth";

  let auth = null;          // { u, s, t }
  let lib = "";             // selected library (musicFolderId); "" = every library this user can see
  const listeners = { busy: [] };
  let inflight = 0;

  function emitBusy(d) {
    inflight = Math.max(0, inflight + d);
    listeners.busy.forEach(f => { try { f(inflight); } catch (e) { /* listener error is not ours */ } });
  }

  function store(remember) {
    try {
      const s = JSON.stringify(auth);
      (remember ? localStorage : sessionStorage).setItem(KEY, s);
      (remember ? sessionStorage : localStorage).removeItem(KEY);
    } catch (e) { /* storage blocked: stay logged in for this page only */ }
  }

  function restore() {
    try {
      const s = sessionStorage.getItem(KEY) || localStorage.getItem(KEY);
      auth = s ? JSON.parse(s) : null;
    } catch (e) { auth = null; }
    if (auth) loadLib();
    return !!auth;
  }

  function libKey() { return `xs.lib.${auth?.u || ""}`; }
  function loadLib() { try { lib = localStorage.getItem(libKey()) || ""; } catch (e) { lib = ""; } }
  function setLib(id) { lib = id ? String(id) : ""; try { localStorage.setItem(libKey(), lib); } catch (e) { /* not remembered */ } }

  function logout() {
    auth = null; lib = "";
    try { localStorage.removeItem(KEY); sessionStorage.removeItem(KEY); } catch (e) { /* ignore */ }
  }

  function salt() {
    const b = new Uint8Array(8);
    crypto.getRandomValues(b);
    return Array.from(b, x => x.toString(16).padStart(2, "0")).join("");
  }

  function params(extra) {
    const p = new URLSearchParams({ u: auth.u, t: auth.t, s: auth.s, v: API_VERSION, c: CLIENT, f: "json" });
    for (const [k, v] of Object.entries(extra || {})) {
      if (v === undefined || v === null || v === "") continue;
      if (Array.isArray(v)) v.forEach(x => p.append(k, x)); else p.set(k, v);
    }
    return p;
  }

  class ApiError extends Error {
    constructor(code, message) { super(message); this.code = code; }
  }

  async function call(endpoint, extra) {
    if (!auth) throw new ApiError(10, "not logged in");
    emitBusy(+1);
    try {
      const r = await fetch(`rest/${endpoint}?${params(extra)}`, { headers: { Accept: "application/json" } });
      if (!r.ok) throw new ApiError(r.status, `HTTP ${r.status} from the engine`);
      const body = await r.json();
      const res = body["subsonic-response"];
      if (!res) throw new ApiError(0, "not a Subsonic response (is the engine running?)");
      if (res.status !== "ok") throw new ApiError(res.error?.code ?? 0, res.error?.message || "engine error");
      return res;
    } catch (e) {
      if (e instanceof ApiError) throw e;
      throw new ApiError(0, `engine unreachable: ${e.message}`);
    } finally {
      emitBusy(-1);
    }
  }

  async function login(user, password, remember) {
    const s = salt();
    auth = { u: user, s, t: md5(password + s) };
    try {
      const res = await call("ping");
      store(remember);
      loadLib();
      return res;
    } catch (e) {
      auth = null;
      throw e;
    }
  }

  const url = {
    stream: (id, maxBitRate) => `rest/stream?${params({ id, maxBitRate: maxBitRate || undefined })}`,
    cover: (id, size) => id ? `rest/getCoverArt?${params({ id, size })}` : "img/nocover.svg",
    download: id => `rest/download?${params({ id })}`,
  };

  const L = () => ({ musicFolderId: lib || undefined });     // library filter for library-wide calls

  const S = {
    API_VERSION, ApiError, call, login, logout, restore, url,
    user: () => auth?.u || "",
    library: () => lib, setLibrary: setLib,
    libraries: () => call("getMusicFolders").then(r => r.musicFolders?.musicFolder || []),
    on: (ev, f) => listeners[ev]?.push(f),
    // ---- endpoints used by the deck
    ping: () => call("ping"),
    artists: () => call("getArtists", L()).then(r => (r.artists?.index || [])),
    artist: id => call("getArtist", { id }).then(r => r.artist),
    album: id => call("getAlbum", { id }).then(r => r.album),
    albumList: (type, size = 24, offset = 0, extra = {}) =>
      call("getAlbumList2", { type, size, offset, ...L(), ...extra }).then(r => r.albumList2?.album || []),
    search: (query, n = 20) => call("search3", { query, artistCount: n, albumCount: n, songCount: n * 2, ...L() })
      .then(r => r.searchResult3 || {}),
    starred: () => call("getStarred2", L()).then(r => r.starred2 || {}),
    randomSongs: (size = 50) => call("getRandomSongs", { size, ...L() }).then(r => r.randomSongs?.song || []),
    star: id => call("star", { id }),
    unstar: id => call("unstar", { id }),
    scrobble: (id, submission) => call("scrobble", { id, submission: submission ? "true" : "false", time: Date.now() }),
    scanStatus: () => call("getScanStatus").then(r => r.scanStatus || {}),
    startScan: () => call("startScan").then(r => r.scanStatus || {}),
  };
  root.Subsonic = S;
})(window);
