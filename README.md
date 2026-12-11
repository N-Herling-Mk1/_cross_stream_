<p align="center"><img src="deck/www/img/icon-512.png" alt="CROSS-STREAM logo" width="180"></p>

# CROSS-STREAM

Self-hosted music streaming from your own collection, on your own machine.
Engine: [Navidrome](https://www.navidrome.org/) (scans, streams, transcodes, speaks the Subsonic API).
Deck: our own TRON Ares web player in front of it. Recommender: [CROSSBONES](https://n-herling-mk1.github.io/_cross_bones_/) (later).

Nathan "Steve_" Herling

```
 browser ──► deck (nginx :8080) ──► /           deck/www   (our UI: player, dial, spectrogram, queue, channels)
                                ├──► /rest/*    engine     (Navidrome: users, libraries, streaming) ──► MUSIC_DIR (read-only)
                                └──► /radio/*   icecast  ◄── radio (Liquidsoap, one crossfaded stream per channel)
                                                                ▲
                                     channels/channels.toml ──► channels (builder: asks the engine for each channel's tracks)
```

## Run it (Windows, Docker Desktop)

1. Install Docker Desktop and start it.
2. `copy .env.example .env`, then set `MUSIC_DIR` (forward slashes, e.g. `D:/Music`) and the three `change-me` passwords.
3. `docker compose up -d engine`
4. Open **http://127.0.0.1:4533**: Navidrome asks you to create the admin account. The first scan starts on its own;
   a big library takes a while.
5. In Navidrome, create the **radio** user (Settings > Users): name = `RADIO_USER`, password = `RADIO_PASSWORD` from `.env`.
   It doesn't need admin. Give it access to the libraries the channels should play from.
6. `docker compose up -d` (starts the rest: channels, radio, icecast, deck).
7. Open **http://127.0.0.1:8080** and sign in with your account.

Stop: `docker compose down`. Logs: `docker compose logs -f engine`. Update Navidrome: `docker compose pull && docker compose up -d`.

The deck's files are mounted read-only into nginx: edit `deck/www`, refresh the browser. No rebuild.

## Users

Each person gets a Navidrome account (admin UI, `:4533` > Settings > Users). Per account: login, stars, play counts,
playlists, and in the deck their own queue, position and library choice, even on a shared browser. The deck can't create
users: Navidrome's Subsonic API doesn't implement user management, so that stays in its admin UI.

## Libraries

One folder per library. Mount each in `docker-compose.yml` under the engine (`- "E:/Other:/music2:ro"`), restart,
then add it in Navidrome (Settings > Libraries) as `/music2` and choose which users see it. The deck shows a **Library**
picker in the side menu once a user can see two or more; "All libraries" is the default.

## Channels (live radio)

Everyone tuned to a channel hears the same stream at the same moment; your own queue is separate. Channels are defined in
`channels/channels.toml`, one block each:

```toml
[channel.dark-country]            # stream address: /radio/dark-country
title = "Dark Country"
description = "Rob Zombie meets the outlaws"
source = "playlist"               # random | genre | playlist | starred | newest
playlist = "Dark Country"         # a Navidrome playlist the radio user can see (make it public)
```

- **Add or remove a channel:** edit the file, then `docker compose restart channels radio`.
- **Track lists** rebuild by themselves every `CHANNEL_REFRESH_MIN` minutes, and whenever the file changes. Playlist
  edits in Navidrome reach the channel at the next rebuild, with no restart.
- Every channel crossfades (4 s) and plays at 192 kbps MP3. The Channels page shows what's playing and how many are listening.
- A channel whose source fails (playlist missing, genre empty) is skipped and logged: `docker compose logs channels`.

## Other devices

Don't port-forward your router. Put [Tailscale](https://tailscale.com/) (or WireGuard) on this machine and your phone,
set `DECK_BIND=0.0.0.0` in `.env`, `docker compose up -d`, then open `http://<machine's Tailscale IP>:8080`.
Windows may ask to allow Docker through the firewall. Subsonic phone apps (Symfonium, Substreamer, play:Sub)
can use the same address: the deck proxies `/rest`.

## What the deck does

- Sign in with your Navidrome account (Subsonic token auth; your password is never stored, only a salted token).
- Deck (recently added, heavy rotation, random), albums (sortable, endless scroll), artists A–Z, artist and album pages, starred, search.
- Play / queue / play next / shuffle / repeat, star tracks and albums, random mix.
- **Dial:** segmented block arc for track progress, yellow→green→blue; click it to seek.
- **Spectrum:** chunky-cell scrolling spectrogram, 22 log-spaced bands 32 Hz–16 kHz, live from the stream.
- Scan status chip (click to rescan; admin only), a busy bar on every engine call, buffering shown on the dial.
- Queue, position, volume and quality survive a reload, per user. Lock-screen / media-key controls. Phone layout with a mini player.
- Library picker; Channels page with live now-playing and listener counts; tuning in puts the dial into LIVE mode.
- Keys: space play/pause · ←/→ seek 10 s · shift+←/→ previous/next · `/` search.

## Known limits

- **Channel streams don't ask for a login.** Anyone who can reach the deck's address can listen to `/radio/<id>`.
  That's why the deck is bound to 127.0.0.1 and remote access goes over Tailscale. (Login-gating the streams through
  nginx is on the list.)
- **The channel track lists contain the radio user's Subsonic token** (in `data/channels`, gitignored, never served).
  Keep the radio user non-admin.
- **Liquidsoap version:** the stack pins `v2.3.3`; the script was run end to end on Liquidsoap 2.2.4 (the version
  available here). If the radio container logs a script error, set `LIQUIDSOAP_TAG` in `.env` and tell me the error.

- **Seeking a transcoded stream** (quality other than Original) doesn't work yet: Navidrome can't range-seek a live
  transcode. Fix planned: restart the stream with Subsonic's `timeOffset`.
- **Fonts** load from Google Fonts; with no internet the deck falls back to system fonts. Self-hosting them is on the list.
- **iPhone/iPad:** routing audio through Web Audio for the spectrogram can stop playback when the screen locks.
  A "spectrogram off" switch is planned; Subsonic apps avoid it entirely.

## Tests (no Docker, no real music)

`tests/mock_engine.py` is a **SYNTHETIC** stand-in for Navidrome's API, built from Navidrome's own response
snapshots, serving made-up artists and ffmpeg tones, all labelled SYNTHETIC. It exists only to exercise the UI.

    py -m pip install playwright pillow && py -m playwright install chromium     # ffmpeg on PATH
    py tests\e2e_deck.py           # 38 checks (channel checks need a radio, see tests/README.md); screenshots in tests\_shots\
    py tests\mock_engine.py        # or click around yourself: http://127.0.0.1:8099  (synthetic / synthetic-test-only)

## Layout

| Path | What |
|---|---|
| `docker-compose.yml` | engine (Navidrome), deck (nginx), channels (builder), radio (Liquidsoap), icecast |
| `.env.example` | settings: music folder, ports, scan schedule, Last.fm, radio user, icecast passwords, versions |
| `deck/nginx.conf` | serves the UI, proxies `/rest` to the engine and `/radio` to icecast (same origin, so the spectrogram can read the audio) |
| `channels/channels.toml` | your channels |
| `channels/xs_channels.py` | channel builder (stdlib Python): engine → one track list per channel |
| `radio/radio.liq` | Liquidsoap: one crossfaded Icecast mount per channel |
| `deck/www/` | the UI: `index.html`, `css/deck.css`, `js/{subsonic,player,viz,app,md5}.js`, `img/` |
| `docs/PLAN.md` | roadmap |
| `tests/` | synthetic mock engine + end-to-end test |
| `data/` | Navidrome's database and cache (gitignored) |
