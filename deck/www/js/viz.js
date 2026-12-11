/* CROSS-STREAM · viz.js — the two instruments on the deck.
   Spectrogram: chunky-cell scrolling spectrogram (log-spaced bands, quantized colour) fed by Web Audio.
   Dial: segmented block arc for track progress (yellow -> green -> blue ramp), click to seek. */
(function (root) {
  "use strict";

  // ---------------------------------------------------------------- colour
  // quantized ramp: the blocky look comes from few levels + gaps between cells
  const RAMP = ["#071019", "#0b2238", "#0d3f66", "#0f6f9a", "#19e6ff", "#7ff3d0", "#ffb000", "#ff6a1a", "#fff1dc"];
  function rampColor(v) { return RAMP[Math.max(0, Math.min(RAMP.length - 1, Math.round(v * (RAMP.length - 1))))]; }

  function fit(canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; return true; }
    return false;
  }

  // ---------------------------------------------------------------- spectrogram
  class Spectrogram {
    constructor(canvas, opts = {}) {
      this.c = canvas;
      this.g = canvas.getContext("2d");
      this.bands = opts.bands || 36;
      this.stepMs = opts.stepMs || 70;
      this.ctx = null; this.analyser = null; this.src = null; this.data = null;
      this.state = "idle";                     // idle | live | paused | offline
      this.last = 0;
      this.edges = null;
      this._loop = this._loop.bind(this);
      new ResizeObserver(() => { fit(this.c); this._grid(); }).observe(canvas);
      fit(canvas); this._grid();
      requestAnimationFrame(this._loop);
    }

    // Must be called from a user gesture (first play): browsers block audio contexts otherwise.
    attach(audio) {
      if (this.src || this.state === "offline") return this.ctx?.resume?.();
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        this.ctx = new AC();
        this.src = this.ctx.createMediaElementSource(audio);
        this.analyser = this.ctx.createAnalyser();
        this.analyser.fftSize = 4096;
        this.analyser.smoothingTimeConstant = 0.55;
        this.analyser.minDecibels = -95;
        this.analyser.maxDecibels = -20;
        this.src.connect(this.analyser);
        this.analyser.connect(this.ctx.destination);
        this.data = new Uint8Array(this.analyser.frequencyBinCount);
        this._edges();
      } catch (e) {
        this.state = "offline";               // audio still plays through the element itself
        console.warn("spectrogram offline:", e);
      }
      return this.ctx?.resume?.();
    }

    setPlaying(on) { if (this.state !== "offline") this.state = on && this.analyser ? "live" : "paused"; }

    _edges() {                                 // log-spaced band edges, 32 Hz .. 16 kHz, as FFT bin indices
      const nyq = this.ctx.sampleRate / 2, n = this.data.length, lo = 32, hi = Math.min(16000, nyq);
      this.edges = [];
      for (let i = 0; i <= this.bands; i++) {
        const f = lo * Math.pow(hi / lo, i / this.bands);
        this.edges.push(Math.min(n - 1, Math.max(0, Math.round(f / nyq * n))));
      }
    }

    _cell() { return Math.max(4, Math.floor(this.c.height / this.bands)); }

    _grid() {                                  // the empty instrument: dim cells
      const g = this.g, cell = this._cell(), cols = Math.ceil(this.c.width / cell);
      g.fillStyle = "#03070b"; g.fillRect(0, 0, this.c.width, this.c.height);
      g.fillStyle = RAMP[0];
      for (let x = 0; x < cols; x++) for (let y = 0; y < this.bands; y++)
        g.fillRect(x * cell + 1, this.c.height - (y + 1) * cell + 1, cell - 2, cell - 2);
      if (this.state === "offline") {
        g.fillStyle = "#ff6a1a"; g.font = `${Math.round(cell * 1.6)}px "Share Tech Mono", monospace`;
        g.fillText("VIZ OFFLINE", cell, cell * 2.5);
      }
    }

    _loop(t) {
      requestAnimationFrame(this._loop);
      if (this.state !== "live" || t - this.last < this.stepMs) return;
      this.last = t;
      const g = this.g, cell = this._cell(), w = this.c.width, h = this.c.height;
      g.drawImage(this.c, cell, 0, w - cell, h, 0, 0, w - cell, h);     // scroll left one column
      this.analyser.getByteFrequencyData(this.data);
      const x = w - cell;
      g.fillStyle = "#03070b"; g.fillRect(x, 0, cell, h);
      for (let b = 0; b < this.bands; b++) {
        let peak = 0;
        for (let k = this.edges[b]; k <= Math.max(this.edges[b], this.edges[b + 1] - 1); k++) peak = Math.max(peak, this.data[k]);
        const v = Math.pow(peak / 255, 1.35);
        g.fillStyle = rampColor(v);
        g.fillRect(x + 1, h - (b + 1) * cell + 1, cell - 2, cell - 2);
      }
    }
  }

  // ---------------------------------------------------------------- dial
  class Dial {
    constructor(canvas, onSeek) {
      this.c = canvas; this.g = canvas.getContext("2d");
      this.onSeek = onSeek;
      this.pos = 0; this.dur = 0; this.buffering = false; this.hover = -1; this.live = false;
      this.segments = 48; this.sweep = Math.PI * 1.5; this.start = Math.PI * 0.75;
      new ResizeObserver(() => { fit(this.c); this.draw(); }).observe(canvas);
      canvas.addEventListener("click", e => { if (this.live) return; const f = this._frac(e); if (f !== null && this.dur) this.onSeek(f * this.dur); });
      canvas.addEventListener("mousemove", e => { if (this.live) return; const f = this._frac(e); this.hover = f === null ? -1 : f; this.draw(); });
      canvas.addEventListener("mouseleave", () => { this.hover = -1; this.draw(); });
      fit(canvas);
    }

    _frac(e) {                                  // pointer -> fraction along the arc, or null off the ring
      const r = this.c.getBoundingClientRect();
      const x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2;
      const rad = Math.hypot(x, y) / (Math.min(r.width, r.height) / 2);
      if (rad < 0.55 || rad > 1.05) return null;
      let a = Math.atan2(y, x) - this.start;
      while (a < 0) a += Math.PI * 2;
      return a > this.sweep ? null : a / this.sweep;
    }

    set(pos, dur, buffering) { this.pos = pos || 0; this.dur = dur || 0; this.buffering = !!buffering; this.draw(); }
    setLive(on) { this.live = !!on; this.hover = -1; this.c.style.cursor = on ? "default" : "pointer"; this.draw(); }

    _segColor(i) {                              // yellow -> green -> blue across the arc
      const t = i / (this.segments - 1);
      const stops = [[255, 214, 0], [40, 230, 120], [25, 160, 255]];
      const k = t < 0.5 ? 0 : 1, u = t < 0.5 ? t * 2 : (t - 0.5) * 2;
      const c = stops[k].map((v, j) => Math.round(v + (stops[k + 1][j] - v) * u));
      return `rgb(${c[0]},${c[1]},${c[2]})`;
    }

    _drawLive(g, cx, cy, R, r) {               // live channel: no end, so a comet runs round the ring
      const head = Math.floor(this.pos * 4) % this.segments, gap = 0.018;
      for (let i = 0; i < this.segments; i++) {
        const a0 = this.start + this.sweep * i / this.segments + gap, a1 = this.start + this.sweep * (i + 1) / this.segments - gap;
        const d = (head - i + this.segments) % this.segments, on = d < 8;
        g.beginPath(); g.arc(cx, cy, R, a0, a1); g.arc(cx, cy, r, a1, a0, true); g.closePath();
        g.fillStyle = on ? `rgba(255,106,26,${1 - d / 8})` : "rgba(255,106,26,0.10)";
        g.shadowColor = "#ff6a1a"; g.shadowBlur = on ? R * 0.06 : 0; g.fill();
      }
      g.shadowBlur = 0; g.textAlign = "center"; g.textBaseline = "middle";
      g.fillStyle = "#ff6a1a"; g.font = `900 ${Math.round(R * 0.28)}px Orbitron, sans-serif`; g.fillText("LIVE", cx, cy - R * 0.06);
      const s = Math.floor(this.pos), t = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
      g.fillStyle = "#6f8fa0"; g.font = `${Math.round(R * 0.13)}px "Share Tech Mono", monospace`;
      g.fillText(this.buffering ? "TUNING" : `tuned in ${t}`, cx, cy + R * 0.22);
    }

    draw() {
      const g = this.g, w = this.c.width, h = this.c.height, cx = w / 2, cy = h / 2;
      const R = Math.min(w, h) / 2 * 0.94, r = R * 0.74;
      g.clearRect(0, 0, w, h);
      const frac = this.dur ? Math.min(1, this.pos / this.dur) : 0;
      const lit = Math.round(frac * this.segments);
      if (this.live) return this._drawLive(g, cx, cy, R, r);
      const gap = 0.018;
      for (let i = 0; i < this.segments; i++) {
        const a0 = this.start + this.sweep * i / this.segments + gap, a1 = this.start + this.sweep * (i + 1) / this.segments - gap;
        g.beginPath(); g.arc(cx, cy, R, a0, a1); g.arc(cx, cy, r, a1, a0, true); g.closePath();
        const on = i < lit, hov = this.hover >= 0 && i <= Math.floor(this.hover * this.segments);
        g.fillStyle = on ? this._segColor(i) : hov ? "rgba(25,230,255,0.28)" : "rgba(25,230,255,0.08)";
        if (on) { g.shadowColor = this._segColor(i); g.shadowBlur = R * 0.06; } else g.shadowBlur = 0;
        g.fill();
      }
      g.shadowBlur = 0;
      const fmt = s => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
      g.textAlign = "center"; g.textBaseline = "middle";
      g.fillStyle = "#e9f8ff"; g.font = `700 ${Math.round(R * 0.30)}px Orbitron, sans-serif`;
      g.fillText(fmt(this.hover >= 0 && this.dur ? this.hover * this.dur : this.pos), cx, cy - R * 0.06);
      g.fillStyle = "#6f8fa0"; g.font = `${Math.round(R * 0.13)}px "Share Tech Mono", monospace`;
      g.fillText(this.buffering ? "BUFFERING" : `/ ${fmt(this.dur)} · ${Math.round(frac * 100)}%`, cx, cy + R * 0.22);
    }
  }

  root.XSViz = { Spectrogram, Dial };
})(window);
