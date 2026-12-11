# CROSS-STREAM

Self-hosted music streaming from your own collection, on your own machine.
Engine: [Navidrome](https://www.navidrome.org/) (scans, streams, transcodes, speaks the Subsonic API).
Deck: our own TRON Ares web player in front of it. Recommender: [CROSSBONES](https://n-herling-mk1.github.io/_cross_bones_/) (later).

Nathan "Steve_" Herling

```
 browser ──► deck (nginx :8080) ──► /            deck/www  (our UI: player, dial, spectrogram, queue)
                                └──► /rest/*     engine (Navidrome :4533) ──► MUSIC_DIR (read-only)
```

## Run it (Windows, Docker Desktop)

1. Install Docker Desktop and start it.
2. `copy .env.example .env`, then set `MUSIC_DIR` (forward slashes, e.g. `D:/Music`).
3. `docker compose up -d`
4. Open **http://127.0.0.1:4533** once: Navidrome asks you to create the admin account. The first scan starts on its own;
   a big library takes a while (the deck's status chip shows `SCANNING · n files`).
5. Open **http://127.0.0.1:8080** and sign in with that account.

Stop: `docker compose down`. Logs: `docker compose logs -f engine`. Update Navidrome: `docker compose pull && docker compose up -d`.

The deck's files are mounted read-only into nginx: edit `deck/www`, refresh the browser. No rebuild.

## Other devices

Don't port-forward your router. Put [Tailscale](https://tailscale.com/) (or WireGuard) on this machine and your phone,
set `DECK_BIND=0.0.0.0` in `.env`, `docker compose up -d`, then open `http://<machine's Tailscale IP>:8080`.
Windows may ask to allow Docker through the firewall. Subsonic phone apps (Symfonium, Substreamer, play:Sub)
can use the same address: the deck proxies `/rest`.

## What the deck does (mk1)

- Sign in with your Navidrome account (Subsonic token auth; your password is never stored, only a salted token).
- Deck (recently added, heavy rotation, random), albums (sortable, endless scroll), artists A–Z, artist and album pages, starred, search.
- Play / queue / play next / shuffle / repeat, star tracks and albums, random mix.
- **Dial:** segmented block arc for track progress, yellow→green→blue; click it to seek.
- **Spectrum:** chunky-cell scrolling spectrogram, 22 log-spaced bands 32 Hz–16 kHz, live from the stream.
- Scan status chip (click to rescan; admin only), a busy bar on every engine call, buffering shown on the dial.
- Queue, position, volume and quality survive a reload. Lock-screen / media-key controls. Phone layout with a mini player.
- Keys: space play/pause · ←/→ seek 10 s · shift+←/→ previous/next · `/` search.

## Known limits

- **Seeking a transcoded stream** (quality other than Original) doesn't work yet: Navidrome can't range-seek a live
  transcode. Fix planned: restart the stream with Subsonic's `timeOffset`.
- **Fonts** load from Google Fonts; with no internet the deck falls back to system fonts. Self-hosting them is on the list.
- **iPhone/iPad:** routing audio through Web Audio for the spectrogram can stop playback when the screen locks.
  A "spectrogram off" switch is planned; Subsonic apps avoid it entirely.

## Tests (no Docker, no real music)

`tests/mock_engine.py` is a **SYNTHETIC** stand-in for Navidrome's API, built from Navidrome's own response
snapshots, serving made-up artists and ffmpeg tones, all labelled SYNTHETIC. It exists only to exercise the UI.

    py -m pip install playwright pillow && py -m playwright install chromium     # ffmpeg on PATH
    py tests\e2e_deck.py           # 24 checks; screenshots in tests\_shots\
    py tests\mock_engine.py        # or click around yourself: http://127.0.0.1:8099  (synthetic / synthetic-test-only)

## Layout

| Path | What |
|---|---|
| `docker-compose.yml` | engine (Navidrome) + deck (nginx) |
| `.env.example` | settings: music folder, ports, scan schedule, Last.fm on/off, Navidrome version |
| `deck/nginx.conf` | serves the UI, proxies `/rest` to the engine (same origin, so the spectrogram can read the audio) |
| `deck/www/` | the UI: `index.html`, `css/deck.css`, `js/{subsonic,player,viz,app,md5}.js`, `img/` |
| `docs/PLAN.md` | roadmap |
| `tests/` | synthetic mock engine + end-to-end test |
| `data/` | Navidrome's database and cache (gitignored) |
