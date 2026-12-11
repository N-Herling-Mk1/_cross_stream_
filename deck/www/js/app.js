/* CROSS-STREAM · app.js — views, routing, deck wiring. Vanilla JS, no build step. */
(function () {
  "use strict";
  const S = window.Subsonic;
  const $ = s => document.querySelector(s);
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = s => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${x}` : `${m}:${x}`; };
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

  // ---------------------------------------------------------------- toasts + busy bar
  function toast(msg, err = false, ms = 4200) {
    const t = document.createElement("div");
    t.className = "toast" + (err ? " err" : ""); t.textContent = msg;
    $("#toasts").append(t); setTimeout(() => t.remove(), ms);
  }
  S.on("busy", n => $("#busy").classList.toggle("on", n > 0));

  // ---------------------------------------------------------------- player + instruments
  const audio = $("#audio");
  const player = new XSPlayer(audio);
  const spec = new XSViz.Spectrogram($("#spec"), { bands: 22 });   // few, big cells: the chunky look
  const dial = new XSViz.Dial($("#dial"), t => player.seek(t));
  let buffering = false;
  let starredIds = new Set();

  player.on("gesture", () => spec.attach(audio));
  player.on("state", st => {
    const playing = st === "playing";
    $("#b-play").textContent = $("#mini-play").textContent = playing ? "❚❚" : "▶";
    spec.setPlaying(playing);
    document.title = playing && player.current ? `▶ ${player.current.title} · CROSS-STREAM` : "CROSS-STREAM";
  });
  player.on("buffering", b => { buffering = b; dial.set(audio.currentTime, player._dur(), b); });
  player.on("time", (t, d) => { dial.set(t, d, buffering); $("#mini-bar").style.width = d ? `${t / d * 100}%` : "0"; });
  player.on("error", m => toast(m, true));
  player.on("track", s => {
    if (!s) {
      $("#np-art").src = $("#mini-art").src = "img/nocover.svg";
      $("#np-title").textContent = $("#mini-title").textContent = "—";
      ["#np-artist", "#np-album", "#np-tech", "#mini-artist"].forEach(k => { $(k).textContent = ""; });
      dial.set(0, 0, false); return;
    }
    const art = S.url.cover(s.coverArt || s.albumId, 300);
    $("#np-art").src = art; $("#mini-art").src = art;
    $("#np-title").textContent = $("#mini-title").textContent = s.title || "—";
    $("#np-artist").innerHTML = s.artistId ? `<a href="#/artist/${esc(s.artistId)}">${esc(s.displayArtist || s.artist)}</a>` : esc(s.artist || "");
    $("#mini-artist").textContent = s.artist || "";
    $("#np-album").innerHTML = s.albumId ? `<a href="#/album/${esc(s.albumId)}">${esc(s.album)}</a>${s.year ? " · " + s.year : ""}` : esc(s.album || "");
    const tech = [s.suffix?.toUpperCase(), s.bitRate && `${s.bitRate} kbps`, s.samplingRate && `${(s.samplingRate / 1000).toFixed(1)} kHz`,
      s.bitDepth && `${s.bitDepth}-bit`, player.quality && `→ ${player.quality} kbps`].filter(Boolean).join(" · ");
    $("#np-tech").textContent = tech;
    markStar(s);
    highlightNow();
  });
  player.on("queue", (q, i) => renderQueue(q, i));
  player.on("live", ch => {
    dial.setLive(!!ch);
    document.body.classList.toggle("is-live", !!ch);
    if (!ch) { if (!player.current) player._emit("track", null, -1); return; }
    $("#np-art").src = $("#mini-art").src = "img/channel.svg";
    $("#np-title").textContent = $("#mini-title").textContent = ch.title;
    $("#np-artist").textContent = $("#mini-artist").textContent = ch.now || "tuning…";
    $("#np-album").textContent = ch.description || "";
    $("#np-tech").textContent = `LIVE · ${ch.bitrate || "?"} kbps · ${plural(ch.listeners ?? 0, "listener")}`;
    markStar(null);
    if ("mediaSession" in navigator) try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: ch.now || ch.title, artist: ch.title, album: "CROSS-STREAM channel" });
    } catch (e) { /* unsupported */ }
    highlightChannels();
  });
  player.on("modes", p => {
    $("#b-shuffle").classList.toggle("on", p.shuffled);
    const r = $("#b-repeat"); r.classList.toggle("on", p.repeat !== "off"); r.classList.toggle("one", p.repeat === "one");
    r.title = `Repeat: ${p.repeat}`;
    $("#vol").value = audio.volume; $("#quality").value = String(p.quality || 0);
  });

  $("#b-play").onclick = $("#mini-play").onclick = () => player.current ? player.toggle() : randomMix();
  $("#b-next").onclick = () => player.next();
  $("#b-prev").onclick = () => player.prev();
  $("#b-shuffle").onclick = () => player.setShuffle(!player.shuffled);
  $("#b-repeat").onclick = () => player.cycleRepeat();
  $("#vol").oninput = e => player.setVolume(+e.target.value);
  $("#quality").onchange = e => { player.setQuality(+e.target.value); toast(+e.target.value ? `Streaming at ${e.target.value} kbps from the next track` : "Streaming original files from the next track"); };
  $("#b-star").onclick = () => player.current && toggleStar(player.current);
  $("#deck-close").onclick = () => $(".deck").classList.remove("open");
  $("#mini").onclick = e => { if (!e.target.closest("button")) $(".deck").classList.toggle("open"); };
  window.addEventListener("beforeunload", () => player._save());

  document.addEventListener("keydown", e => {
    if (e.target.matches("input, select, textarea")) { if (e.key === "Escape") e.target.blur(); return; }
    if (e.key === " ") { e.preventDefault(); player.toggle(); }
    else if (e.key === "ArrowRight") { e.preventDefault(); e.shiftKey ? player.next() : player.seek(audio.currentTime + 10); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); e.shiftKey ? player.prev() : player.seek(audio.currentTime - 10); }
    else if (e.key === "/") { e.preventDefault(); $("#q").focus(); }
  });

  function renderQueue(q, i) {
    $("#q-count").textContent = q.length ? `${i >= 0 ? i + 1 : "–"} / ${q.length}` : "empty";
    const from = Math.max(0, i - 2), list = q.slice(from, from + 60);
    $("#queue").innerHTML = list.map((s, k) => `
      <li data-k="${from + k}" class="${from + k === i ? "now" : ""}">
        <img loading="lazy" src="${esc(S.url.cover(s.coverArt || s.albumId, 80))}" alt="">
        <div><b>${esc(s.title)}</b><span>${esc(s.artist)} · ${fmt(s.duration)}</span></div>
        <button data-rm="${from + k}" title="Remove from queue">✕</button></li>`).join("")
      + (q.length > from + 60 ? `<li class="more"><span>+ ${q.length - from - 60} more</span></li>` : "");
  }
  $("#queue").onclick = e => {
    const rm = e.target.closest("[data-rm]");
    if (rm) { player.removeAt(+rm.dataset.rm); return; }
    const li = e.target.closest("li[data-k]"); if (li) player.jump(+li.dataset.k);
  };

  // ---------------------------------------------------------------- libraries (per user)
  async function loadLibraries() {
    const sel = $("#lib");
    try {
      const libs = await S.libraries();
      $("#lib-wrap").hidden = libs.length < 2;
      sel.innerHTML = `<option value="">All libraries</option>` + libs.map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join("");
      if (S.library() && !libs.some(l => String(l.id) === S.library())) S.setLibrary("");   // library removed or access revoked
      sel.value = S.library();
    } catch (e) { $("#lib-wrap").hidden = true; }
  }
  $("#lib").onchange = e => { S.setLibrary(e.target.value); toast(e.target.value ? `Library: ${e.target.selectedOptions[0].text}` : "All libraries"); route(); };

  // ---------------------------------------------------------------- channels (Liquidsoap -> Icecast, proxied at /radio)
  let channels = [], chanTimer = null;
  // Icecast 2.4 quirks: titles arrive with HTML numeric entities (&#8212;); names/descriptions sent as
  // ice-* headers arrive as UTF-8 read as Latin-1 ("Â·"). Undo both so accents and symbols show right.
  function iceText(v) {
    let s = String(v ?? "").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    if (/[\u00C2-\u00F4][\u0080-\u00BF]/.test(s) && [...s].every(c => c.charCodeAt(0) < 256)) {
      try { s = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from([...s].map(c => c.charCodeAt(0)))); } catch (e) { /* not mojibake */ }
    }
    return s;
  }
  async function fetchChannels() {
    const r = await fetch(`radio/status-json.xsl?xs=${Date.now()}`, { cache: "no-store" });
    if (!r.ok) throw new Error(`radio offline (HTTP ${r.status})`);
    const j = JSON.parse((await r.text()).replace(/"bitrate":\s*(\d+)\s*kbps/g, '"bitrate":$1'));   // Icecast can emit "128 kbps" unquoted
    let src = j.icestats?.source || [];
    if (!Array.isArray(src)) src = [src];
    return src.map(s => {
      const mount = new URL(s.listenurl, location.href).pathname;
      const now = iceText([s.artist, s.title].filter(Boolean).join(" – "));
      const desc = iceText(s.server_description);
      return { id: mount.replace(/^\//, ""), mount, title: iceText(s.server_name) || mount, description: /^unspecified/i.test(desc) ? "" : desc,
        genre: s.genre || "", listeners: s.listeners ?? 0, bitrate: s.bitrate || s["ice-bitrate"] || s.audio_bitrate && Math.round(s.audio_bitrate / 1000), now,
        since: s.stream_start_iso8601 || "" };
    }).sort((a, b) => a.title.localeCompare(b.title));
  }
  async function pollChannels() {
    clearTimeout(chanTimer);
    const onView = location.hash.startsWith("#/channels");
    if (!onView && !player.live) return;
    try {
      channels = await fetchChannels();
      if (player.live) {
        const c = channels.find(x => x.mount === player.live.mount);
        if (c) { Object.assign(player.live, c); player._emit("live", player.live); }
      }
      if (onView) renderChannels();
    } catch (e) {
      if (onView) $("#chgrid") && ($("#chgrid").innerHTML = `<p class="empty">Channels are offline: ${esc(e.message)}. Is the radio part of the stack running? (docker compose ps)</p>`);
    }
    chanTimer = setTimeout(pollChannels, 8000);
  }
  function highlightChannels() {
    document.getElementById("view").querySelectorAll(".chan").forEach(c => {
      const on = !!player.live && c.dataset.mount === player.live.mount;
      c.classList.toggle("on", on);
      const b = c.querySelector("[data-tune]"); if (b) b.textContent = on ? "◼ Tuned" : "◉ Tune in";
    });
  }
  function renderChannels() {
    const grid = $("#chgrid"); if (!grid) return;
    $("#chcount").textContent = plural(channels.length, "channel") + " · " + plural(channels.reduce((n, c) => n + (+c.listeners || 0), 0), "listener");
    grid.innerHTML = channels.length ? channels.map(c => `
      <article class="chan" data-mount="${esc(c.mount)}">
        <header><span class="pill">● LIVE</span><span class="lis">${plural(+c.listeners || 0, "listener")}</span></header>
        <h3>${esc(c.title)}</h3>
        <p class="desc">${esc(c.description)}</p>
        <p class="now"><em>NOW</em> ${esc(c.now || "—")}</p>
        <footer><button class="btn primary" data-tune="${esc(c.mount)}">${player.live?.mount === c.mount ? "◼ Tuned" : "◉ Tune in"}</button><span>${esc(c.bitrate ? c.bitrate + " kbps" : "")} · ${esc(c.mount)}</span></footer>
      </article>`).join("") : `<p class="empty">No channels on air. Channels are defined in channels/channels.toml; after editing it run <code>docker compose restart radio</code>.</p>`;
    highlightChannels();
  }
  async function vChannels() {
    document.getElementById("view").innerHTML = `<div class="h"><h1>Channels</h1><span class="count" id="chcount"></span></div>
      <p class="lede">Live radio: everyone tuned to a channel hears the same thing. Your own queue is separate.</p>
      <div class="chgrid" id="chgrid"><p class="loading">SCANNING THE DIAL</p></div>`;
    pollChannels();
  }
  document.getElementById("view").addEventListener("click", e => {
    const b = e.target.closest("[data-tune]"); if (!b) return;
    const c = channels.find(x => x.mount === b.dataset.tune); if (!c) return;
    if (player.live?.mount === c.mount) { player.untune(); highlightChannels(); return; }
    player.tune({ ...c }); pollChannels();
  });

  // ---------------------------------------------------------------- stars
  function isStarred(x) { return starredIds.has(x.id) || !!x.starred; }
  function markStar(s) { const b = $("#b-star"); b.disabled = !s; const on = s && isStarred(s); b.textContent = on ? "★" : "☆"; b.classList.toggle("starred", on); }
  async function toggleStar(x, btn) {
    const on = isStarred(x);
    try {
      await (on ? S.unstar(x.id) : S.star(x.id));
      if (on) { starredIds.delete(x.id); delete x.starred; } else { starredIds.add(x.id); x.starred = new Date().toISOString(); }
      if (btn) { btn.textContent = on ? "☆" : "★"; btn.classList.toggle("starred", !on); }
      if (player.current?.id === x.id) markStar(player.current);
    } catch (e) { toast(`Star failed: ${e.message}`, true); }
  }

  // ---------------------------------------------------------------- scan status chip
  let scanTimer = null;
  async function pollScan() {
    clearTimeout(scanTimer);
    const chip = $("#scan");
    try {
      const st = await S.scanStatus();
      chip.className = "chip scan " + (st.scanning ? "scanning" : "ok");
      $("#scan-text").textContent = st.scanning ? `SCANNING · ${st.count ?? 0} files` : `ENGINE OK · ${st.count ?? "?"} tracks`;
      chip.title = st.lastScan ? `Last scan ${new Date(st.lastScan).toLocaleString()} · click to rescan` : "Click to rescan";
      scanTimer = setTimeout(pollScan, st.scanning ? 2000 : 60000);
      if (pollScan.was && !st.scanning) { toast("Library scan finished"); route(); }
      pollScan.was = !!st.scanning;
    } catch (e) {
      chip.className = "chip scan bad"; $("#scan-text").textContent = "ENGINE OFFLINE"; chip.title = e.message;
      scanTimer = setTimeout(pollScan, 15000);
    }
  }
  $("#scan").onclick = async () => {
    try { await S.startScan(); toast("Scan started"); pollScan(); }
    catch (e) { toast(e.code === 50 ? "Only an admin can start a scan" : `Scan: ${e.message}`, true); }
  };

  // ---------------------------------------------------------------- views
  const view = $("#view");
  const albumCard = a => `
    <a class="card" href="#/album/${esc(a.id)}">
      <div class="art"><img loading="lazy" src="${esc(S.url.cover(a.coverArt || a.id, 300))}" alt="">
        <button class="play" data-play-album="${esc(a.id)}" title="Play">▶</button></div>
      <b>${esc(a.name || a.title)}</b><span>${esc(a.artist || "")}${a.year ? " · " + a.year : ""}</span></a>`;
  const artistCard = a => `
    <a class="card" href="#/artist/${esc(a.id)}">
      <div class="art"><img loading="lazy" src="${esc(S.url.cover(a.coverArt || a.id, 300))}" alt=""></div>
      <b>${esc(a.name)}</b><span>${plural(a.albumCount || 0, "album")}</span></a>`;

  function trackTable(songs, opts = {}) {
    if (!songs.length) return `<p class="empty">No tracks.</p>`;
    return `<table class="tracks" data-list="${opts.list || ""}"><thead><tr><th>#</th><th>Title</th>${opts.album ? "<th>Album</th>" : ""}<th>Time</th><th></th></tr></thead><tbody>
      ${songs.map((s, k) => `<tr data-k="${k}" data-id="${esc(s.id)}" class="${player.current?.id === s.id ? "now" : ""}">
        <td class="n">${opts.album ? k + 1 : (s.track || k + 1)}</td>
        <td class="t"><b>${esc(s.title)}</b><span>${esc(s.displayArtist || s.artist)}</span></td>
        ${opts.album ? `<td><a href="#/album/${esc(s.albumId)}">${esc(s.album)}</a></td>` : ""}
        <td class="d">${fmt(s.duration)}</td>
        <td class="x"><button data-star="${k}" class="${isStarred(s) ? "starred" : ""}" title="Star">${isStarred(s) ? "★" : "☆"}</button>
          <button data-next="${k}" title="Play next">↳</button><button data-add="${k}" title="Add to queue">＋</button></td></tr>`).join("")}
      </tbody></table>`;
  }

  let current = { songs: [] };                 // songs of the visible track list, for click handlers
  function highlightNow() {
    view.querySelectorAll(".tracks tr[data-id]").forEach(tr => tr.classList.toggle("now", tr.dataset.id === player.current?.id));
  }

  view.addEventListener("click", async e => {
    const pa = e.target.closest("[data-play-album]");
    if (pa) { e.preventDefault(); try { const al = await S.album(pa.dataset.playAlbum); player.load(al.song || []); } catch (er) { toast(er.message, true); } return; }
    const tr = e.target.closest(".tracks tr[data-k]");
    if (!tr) return;
    if (e.target.closest("a")) return;
    const k = +tr.dataset.k, s = current.songs[k];
    if (e.target.closest("[data-star]")) return toggleStar(s, e.target.closest("button"));
    if (e.target.closest("[data-next]")) { player.enqueue([s], true); return toast(`Next up: ${s.title}`); }
    if (e.target.closest("[data-add]")) { player.enqueue([s]); return toast(`Queued: ${s.title}`); }
    player.load(current.songs, k);
  });
  view.addEventListener("click", e => {
    const b = e.target.closest("[data-act]"); if (!b) return;
    const songs = current.songs;
    if (b.dataset.act === "play") player.load(songs);
    if (b.dataset.act === "shuffle") { player.setShuffle(true); player.load(songs, Math.floor(Math.random() * songs.length)); }
    if (b.dataset.act === "queue") { player.enqueue(songs); toast(`Queued ${plural(songs.length, "track")}`); }
  });

  const loading = label => { view.innerHTML = `<p class="loading">${esc(label)}</p>`; };
  const fail = (e) => { view.innerHTML = `<p class="empty">Couldn't load this: ${esc(e.message)}</p>`; };

  async function vHome() {
    loading("LINKING ENGINE");
    const [recent, random, frequent] = await Promise.all([
      S.albumList("newest", 18), S.albumList("random", 18), S.albumList("frequent", 18).catch(() => [])]);
    if (!recent.length) {
      view.innerHTML = `<div class="h"><h1>Deck</h1></div><p class="empty">The library is empty. If a scan is running, albums appear when it finishes (watch the chip at the top).
        Otherwise check MUSIC_DIR in .env.</p>`;
      return;
    }
    const row = (title, list, href) => list.length ? `<div class="section"><div class="h"><h2>${title}</h2>${href ? `<a class="more" href="${href}">ALL ›</a>` : ""}</div>
      <div class="row">${list.map(albumCard).join("")}</div></div>` : "";
    view.innerHTML = `<div class="h"><h1>Deck</h1></div>
      ${row("Recently added", recent, "#/albums/newest")}${row("Heavy rotation", frequent)}${row("Random pulls", random, "#/albums/random")}`;
  }

  const ALBUM_SORTS = { alphabeticalByName: "A–Z", alphabeticalByArtist: "By artist", newest: "Recently added", recent: "Recently played", frequent: "Most played", random: "Random", starred: "Starred" };
  async function vAlbums(sort = "alphabeticalByName") {
    if (!ALBUM_SORTS[sort]) sort = "alphabeticalByName";
    loading("READING ALBUMS");
    const page = 60; let offset = 0, done = false;
    view.innerHTML = `<div class="h"><h1>Albums</h1><span class="count" id="acount"></span>
      <span class="more">${Object.entries(ALBUM_SORTS).map(([k, v]) => `<a href="#/albums/${k}" style="${k === sort ? "color:var(--amber)" : ""}">${v}</a>`).join(" · ")}</span></div>
      <div class="grid" id="agrid"></div><p class="loading" id="amore">LOADING</p>`;
    const grid = $("#agrid"), more = $("#amore");
    async function next() {
      if (done) return;
      const list = await S.albumList(sort, page, offset);
      grid.insertAdjacentHTML("beforeend", list.map(albumCard).join(""));
      offset += list.length; $("#acount").textContent = plural(offset, "album") + (list.length === page ? "+" : "");
      if (list.length < page || sort === "random") { done = true; more.remove(); }
    }
    await next();
    const io = new IntersectionObserver(es => { if (es[0].isIntersecting) next().catch(e => toast(e.message, true)); }, { root: view });
    if (!done) io.observe(more);
  }

  async function vArtists() {
    loading("READING ARTISTS");
    const idx = await S.artists();
    const total = idx.reduce((n, g) => n + (g.artist?.length || 0), 0);
    view.innerHTML = `<div class="h"><h1>Artists</h1><span class="count">${plural(total, "artist")}</span></div>
      <div class="letters">${idx.map(g => `<a href="#" data-jump="L-${esc(g.name)}">${esc(g.name)}</a>`).join("")}</div>
      <div class="alist">${idx.map(g => `<h3 id="L-${esc(g.name)}">${esc(g.name)}</h3>${(g.artist || []).map(a =>
        `<a href="#/artist/${esc(a.id)}">${esc(a.name)}<span>${a.albumCount ?? ""}</span></a>`).join("")}`).join("")}</div>`;
    view.querySelector(".letters").onclick = e => { const a = e.target.closest("[data-jump]"); if (a) { e.preventDefault(); document.getElementById(a.dataset.jump)?.scrollIntoView({ block: "start" }); } };
  }

  async function vArtist(id) {
    loading("READING ARTIST");
    const ar = await S.artist(id);
    const albums = (ar.album || []).slice().sort((a, b) => (b.year || 0) - (a.year || 0));
    view.innerHTML = `<div class="hero"><img src="${esc(S.url.cover(ar.coverArt || ar.id, 440))}" alt="">
      <div><p class="kind">Artist</p><h1>${esc(ar.name)}</h1><p class="meta">${plural(albums.length, "album")}</p>
      <div class="actions"><button class="btn primary" id="ar-play">▶ Play all</button><button class="btn" id="ar-shuf">⤮ Shuffle</button></div></div></div>
      <div class="grid">${albums.map(albumCard).join("")}</div>`;
    const all = async () => { const al = await Promise.all(albums.map(a => S.album(a.id))); return al.flatMap(a => a.song || []); };
    $("#ar-play").onclick = async () => player.load(await all());
    $("#ar-shuf").onclick = async () => { const s = await all(); player.setShuffle(true); player.load(s, Math.floor(Math.random() * s.length)); };
  }

  async function vAlbum(id) {
    loading("READING ALBUM");
    const al = await S.album(id);
    current.songs = al.song || [];
    const total = current.songs.reduce((n, s) => n + (s.duration || 0), 0);
    const fmtTypes = [...new Set(current.songs.map(s => s.suffix).filter(Boolean))].join("/").toUpperCase();
    view.innerHTML = `<div class="hero"><img src="${esc(S.url.cover(al.coverArt || al.id, 440))}" alt="">
      <div><p class="kind">Album${al.year ? " · " + al.year : ""}${al.genre ? " · " + esc(al.genre) : ""}</p><h1>${esc(al.name)}</h1>
      <p class="meta">${al.artistId ? `<a href="#/artist/${esc(al.artistId)}">${esc(al.displayArtist || al.artist)}</a>` : esc(al.artist)} · ${plural(current.songs.length, "track")} · ${fmt(total)}${fmtTypes ? " · " + fmtTypes : ""}</p>
      <div class="actions"><button class="btn primary" data-act="play">▶ Play</button><button class="btn" data-act="shuffle">⤮ Shuffle</button>
      <button class="btn" data-act="queue">＋ Queue</button><button class="btn" id="al-star">${isStarred(al) ? "★ Starred" : "☆ Star"}</button></div></div></div>
      ${trackTable(current.songs)}`;
    $("#al-star").onclick = async e => { await toggleStar(al); e.target.textContent = isStarred(al) ? "★ Starred" : "☆ Star"; };
  }

  async function vStarred() {
    loading("READING STARRED");
    const st = await S.starred();
    current.songs = st.song || [];
    (st.song || []).concat(st.album || [], st.artist || []).forEach(x => starredIds.add(x.id));
    view.innerHTML = `<div class="h"><h1>Starred</h1></div>
      ${(st.album || []).length ? `<div class="section"><div class="h"><h2>Albums</h2></div><div class="row">${st.album.map(albumCard).join("")}</div></div>` : ""}
      ${(st.artist || []).length ? `<div class="section"><div class="h"><h2>Artists</h2></div><div class="row">${st.artist.map(artistCard).join("")}</div></div>` : ""}
      <div class="section"><div class="h"><h2>Tracks</h2><span class="count">${plural(current.songs.length, "track")}</span>
      ${current.songs.length ? `<span class="more"><button class="btn primary" data-act="play">▶ Play</button></span>` : ""}</div>
      ${current.songs.length ? trackTable(current.songs, { album: true }) : `<p class="empty">Nothing starred yet. Use ☆ on a track or album.</p>`}</div>`;
  }

  async function vSearch(q) {
    $("#q").value = q;
    if (!q.trim()) { view.innerHTML = `<p class="empty">Type to search.</p>`; return; }
    loading("SEARCHING");
    const r = await S.search(q);
    current.songs = r.song || [];
    const none = !(r.artist?.length || r.album?.length || r.song?.length);
    view.innerHTML = `<div class="h"><h1>Search</h1><span class="count">“${esc(q)}”</span></div>
      ${none ? `<p class="empty">No matches.</p>` : ""}
      ${(r.artist || []).length ? `<div class="section"><div class="h"><h2>Artists</h2></div><div class="row">${r.artist.map(artistCard).join("")}</div></div>` : ""}
      ${(r.album || []).length ? `<div class="section"><div class="h"><h2>Albums</h2></div><div class="row">${r.album.map(albumCard).join("")}</div></div>` : ""}
      ${(r.song || []).length ? `<div class="section"><div class="h"><h2>Tracks</h2></div>${trackTable(r.song, { album: true })}</div>` : ""}`;
  }

  async function randomMix() {
    try { const s = await S.randomSongs(60); if (!s.length) return toast("Library is empty", true); player.load(s); toast(`Random mix · ${plural(s.length, "track")}`); }
    catch (e) { toast(e.message, true); }
  }
  $("#mix").onclick = randomMix;

  let searchTimer = null;
  $("#q").addEventListener("input", e => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { location.hash = `#/search/${encodeURIComponent(e.target.value)}`; }, 300); });
  $("#search-form").onsubmit = e => { e.preventDefault(); location.hash = `#/search/${encodeURIComponent($("#q").value)}`; };

  // ---------------------------------------------------------------- router
  async function route() {
    const [, name = "home", arg = ""] = (location.hash.replace(/^#\/?/, "/") || "/home").split("/");
    document.querySelectorAll("[data-nav]").forEach(a => a.classList.toggle("on", a.dataset.nav === name));
    $(".deck").classList.remove("open");
    current = { songs: [] };
    view.scrollTop = 0;
    try {
      const a = decodeURIComponent(arg);
      if (name === "albums") await vAlbums(a);
      else if (name === "artists") await vArtists();
      else if (name === "artist") await vArtist(a);
      else if (name === "album") await vAlbum(a);
      else if (name === "starred") await vStarred();
      else if (name === "search") await vSearch(a);
      else if (name === "channels") await vChannels();
      else await vHome();
      highlightNow();
    } catch (e) {
      if (e.code === 40 || e.code === 10) return showLogin("Session expired: sign in again.");
      fail(e);
    }
  }
  window.addEventListener("hashchange", route);

  // ---------------------------------------------------------------- login / boot
  function showLogin(msg = "") {
    $("#app").hidden = true; $("#login").hidden = false;
    $("#login-msg").textContent = msg;
    $("#login-form [name=u]").focus();
  }

  async function enter() {
    $("#login").hidden = true; $("#app").hidden = false;
    $("#who").textContent = S.user();
    player.setUser(S.user());
    starredIds = new Set();
    pollScan();
    loadLibraries();
    S.starred().then(st => (st.song || []).concat(st.album || [], st.artist || []).forEach(x => starredIds.add(x.id))).catch(() => { /* stars are cosmetic */ });
    player.restore();
    route();
  }

  $("#login-form").onsubmit = async e => {
    e.preventDefault();
    const f = e.target, btn = f.querySelector("button");
    btn.disabled = true; btn.textContent = "LINKING…"; $("#login-msg").textContent = "";
    try {
      await S.login(f.u.value.trim(), f.p.value, f.remember.checked);
      f.p.value = "";
      enter();
    } catch (er) {
      $("#login-msg").textContent = er.code === 40 ? "Wrong user or password." : er.message;
    } finally { btn.disabled = false; btn.textContent = "CONNECT"; }
  };
  $("#logout").onclick = () => { player.untune(); player.setUser(""); S.logout(); showLogin("Signed out."); };

  (async function boot() {
    if (!S.restore()) return showLogin();
    try { await S.ping(); enter(); }
    catch (e) { S.logout(); showLogin(e.code === 40 ? "Session expired: sign in again." : e.message); }
  })();
})();
