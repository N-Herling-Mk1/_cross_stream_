/* CROSS-STREAM · player.js — queue, transport, scrobbling, lock-screen controls.
   One <audio> element; the spectrogram taps it through Web Audio (same-origin /rest stream). */
(function (root) {
  "use strict";
  const S = root.Subsonic;
  const SAVE_BASE = "xs.queue.";              // + user: each account keeps its own queue on a shared browser

  class Player {
    constructor(audio) {
      this.a = audio;
      this.queue = []; this.i = -1;
      this.repeat = "off";                    // off | all | one
      this.shuffled = false; this.order = null;
      this.quality = 0;                       // maxBitRate in kbps, 0 = original
      this.scrobbled = false;
      this.handlers = {};
      this.user = "";
      this.live = null;                       // { id, mount, title, description } while tuned to a channel
      this.tunedAt = 0;
      this._wire();
    }

    // switch account: stop, forget the old queue in memory (it stays saved under the old user), load this user's
    setUser(u) {
      this.a.pause(); this.a.removeAttribute("src"); this.a.load();
      this.queue = []; this.i = -1; this.order = null; this.live = null;
      this.user = u || "";
      this._emit("queue", this.queue, this.i);
      this._emit("track", null, -1);
    }

    on(ev, f) { (this.handlers[ev] = this.handlers[ev] || []).push(f); }
    _emit(ev, ...a) { (this.handlers[ev] || []).forEach(f => { try { f(...a); } catch (e) { console.error(e); } }); }

    get current() { return this.queue[this.i] || null; }

    _wire() {
      const a = this.a;
      a.preload = "auto";
      a.addEventListener("play", () => this._emit("state", "playing"));
      a.addEventListener("pause", () => { this._emit("state", "paused"); this._save(); });
      a.addEventListener("waiting", () => this._emit("buffering", true));
      a.addEventListener("playing", () => this._emit("buffering", false));
      a.addEventListener("canplay", () => this._emit("buffering", false));
      a.addEventListener("timeupdate", () => {
        this._emit("time", a.currentTime, this._dur());
        const d = this._dur();
        if (!this.scrobbled && this.current && d > 0 && (a.currentTime >= d / 2 || a.currentTime >= 240)) {
          this.scrobbled = true;
          S.scrobble(this.current.id, true).catch(() => { /* a missed scrobble is not worth an alert */ });
        }
      });
      a.addEventListener("ended", () => {
        if (this.live) return this._reconnect("channel stream ended");
        this.next(true);
      });
      a.addEventListener("error", () => {
        if (this.live) return this._reconnect(a.error?.message || "channel stream error");
        if (!this.current) return;
        this._emit("error", `Can't play "${this.current.title}" (${a.error?.message || "media error " + (a.error?.code ?? "?")})`);
      });
      if ("mediaSession" in navigator) {
        const ms = navigator.mediaSession;
        const set = (k, f) => { try { ms.setActionHandler(k, f); } catch (e) { /* unsupported action */ } };
        set("play", () => this.play()); set("pause", () => this.pause());
        set("previoustrack", () => this.prev()); set("nexttrack", () => this.next());
        set("seekto", d => this.seek(d.seekTime));
      }
    }

    // ---------------------------------------------------------------- live channels (Icecast via /radio)
    tune(ch) {
      this.live = ch; this.i = -1; this.scrobbled = true;
      this.tunedAt = Date.now(); this._retries = 0;
      this.a.src = `radio${ch.mount}?xs=${Date.now()}`;   // fresh URL: always join at the live edge
      this._emit("live", ch);
      this._emit("queue", this.queue, this.i);
      this.play();
    }
    untune() { if (!this.live) return; this.live = null; this.a.pause(); this.a.removeAttribute("src"); this.a.load(); this._emit("live", null); }
    _reconnect(why) {
      const ch = this.live; if (!ch) return;
      this._retries = (this._retries || 0) + 1;
      if (this._retries > 5) { this._emit("error", `${ch.title}: ${why} (gave up after 5 tries)`); return this.untune(); }
      this._emit("buffering", true);
      setTimeout(() => { if (this.live === ch) { this.a.src = `radio${ch.mount}?xs=${Date.now()}`; this.play(); } }, 1500 * this._retries);
    }

    _dur() { return isFinite(this.a.duration) && this.a.duration > 0 ? this.a.duration : (this.current?.duration || 0); }

    load(songs, start = 0, autoplay = true) {
      if (this.live) { this.live = null; this._emit("live", null); }
      this.queue = songs.slice(); this.order = null;
      if (this.shuffled) this._shuffleOrder(start);
      this._go(start, autoplay);
    }

    enqueue(songs, nextUp = false) {
      if (!this.queue.length) return this.load(songs);
      const at = nextUp ? this.i + 1 : this.queue.length;
      this.queue.splice(at, 0, ...songs);
      if (this.order) this.order = null, this.shuffled && this._shuffleOrder(this.i);
      this._emit("queue", this.queue, this.i); this._save();
    }

    removeAt(k) {
      if (k === this.i) return;
      this.queue.splice(k, 1);
      if (k < this.i) this.i--;
      this.order = null; if (this.shuffled) this._shuffleOrder(this.i);
      this._emit("queue", this.queue, this.i); this._save();
    }

    _shuffleOrder(keep) {
      const idx = this.queue.map((_, k) => k).filter(k => k !== keep);
      for (let k = idx.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [idx[k], idx[j]] = [idx[j], idx[k]]; }
      this.order = [keep, ...idx];
    }

    _step(dir) {
      if (!this.queue.length) return -1;
      if (this.order) {
        const p = this.order.indexOf(this.i) + dir;
        if (p >= 0 && p < this.order.length) return this.order[p];
        return this.repeat === "all" ? this.order[(p + this.order.length) % this.order.length] : -1;
      }
      const n = this.i + dir;
      if (n >= 0 && n < this.queue.length) return n;
      return this.repeat === "all" ? (n + this.queue.length) % this.queue.length : -1;
    }

    _go(k, autoplay = true, resumeAt = 0) {
      if (k < 0 || k >= this.queue.length) return;
      if (this.live) { this.live = null; this._emit("live", null); }
      this.i = k; this.scrobbled = false;
      const s = this.current;
      this.a.src = S.url.stream(s.id, this.quality);
      if (resumeAt) this.a.addEventListener("loadedmetadata", () => { this.a.currentTime = resumeAt; }, { once: true });
      this._emit("track", s, this.i);
      this._emit("queue", this.queue, this.i);
      this._meta(s);
      this._save();
      if (autoplay) {
        this.play();
        S.scrobble(s.id, false).catch(() => { /* "now playing" is best effort */ });
      }
    }

    _meta(s) {
      if (!("mediaSession" in navigator) || !s) return;
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: s.title, artist: s.displayArtist || s.artist || "", album: s.album || "",
          artwork: [{ src: new URL(S.url.cover(s.coverArt || s.albumId, 512), location.href).href, sizes: "512x512" }],
        });
      } catch (e) { /* MediaMetadata unsupported */ }
    }

    play() {
      this._emit("gesture");                  // first user gesture: lets the spectrogram start its audio context
      if (this.live && this.a.paused && this.a.currentTime > 0) this.a.src = `radio${this.live.mount}?xs=${Date.now()}`;  // resume = rejoin live
      const p = this.a.play();
      if (p && p.catch) p.catch(e => { if (e.name !== "AbortError") this._emit("error", `Playback blocked: ${e.message}`); });
    }
    pause() { this.a.pause(); }
    toggle() { if (!this.current && !this.live) return; this.a.paused ? this.play() : this.pause(); }
    seek(t) { if (this.live) return; if (isFinite(t)) this.a.currentTime = Math.max(0, Math.min(t, this._dur() || t)); }
    jump(k) { this._go(k); }

    next(auto = false) {
      if (this.live) return;
      if (auto && this.repeat === "one") { this.seek(0); return this.play(); }
      const k = this._step(+1);
      if (k < 0) { this.pause(); this.seek(0); this._emit("state", "ended"); return; }
      this._go(k);
    }

    prev() {
      if (this.live) return;
      if (this.a.currentTime > 4) return this.seek(0);
      const k = this._step(-1);
      if (k >= 0) this._go(k); else this.seek(0);
    }

    setShuffle(on) {
      this.shuffled = on;
      this.order = null;
      if (on && this.queue.length) this._shuffleOrder(this.i);
      this._emit("modes", this); this._save();
    }
    cycleRepeat() { this.repeat = { off: "all", all: "one", one: "off" }[this.repeat]; this._emit("modes", this); this._save(); }
    setVolume(v) { this.a.volume = Math.max(0, Math.min(1, v)); this._save(); }
    setQuality(kbps) { this.quality = kbps; this._save(); }

    _save() {
      try {
        if (!this.user || this.live) return;     // live channels aren't a queue
        localStorage.setItem(SAVE_BASE + this.user, JSON.stringify({
          q: this.queue.slice(0, 500), i: this.i, t: this.a.currentTime || 0, repeat: this.repeat,
          shuffled: this.shuffled, vol: this.a.volume, quality: this.quality,
        }));
      } catch (e) { /* storage full or blocked: queue just isn't remembered */ }
    }

    restore() {
      try {
        const s = JSON.parse(localStorage.getItem(SAVE_BASE + this.user) || "null");
        if (!s) return false;
        this.repeat = s.repeat || "off"; this.shuffled = !!s.shuffled;
        this.a.volume = typeof s.vol === "number" ? s.vol : 1; this.quality = s.quality || 0;
        this._emit("modes", this);
        if (s.q?.length && s.i >= 0) {
          this.queue = s.q;
          if (this.shuffled) this._shuffleOrder(s.i);
          this._go(s.i, false, s.t || 0);
          return true;
        }
      } catch (e) { /* corrupt saved queue: start empty */ }
      return false;
    }
  }

  root.XSPlayer = Player;
})(window);
