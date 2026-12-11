# CROSS-STREAM plan

Dec 11, 2026 · Nathan "Steve_" Herling

## Decisions

| Decision | Why |
|---|---|
| Name: CROSS-STREAM; repo `_cross_stream_` | the CROSSFADE / CROSSBONES family |
| Engine: Navidrome, unmodified, in Docker | scanning, streaming, transcoding and phone clients are solved problems; we build what's seen |
| Deck: own UI, vanilla JS, served by nginx | no build step; edit and refresh |
| Same-origin `/rest` proxy | Web Audio (spectrogram) needs the stream on the deck's origin; no CORS setup |
| Bound to 127.0.0.1 by default; remote only over Tailscale/WireGuard | home server, never port-forwarded |
| Music mounted read-only | the stack can't damage the collection |

## Milestones

| # | What | Status |
|---|---|---|
| mk1 | Compose stack; deck: browse, search, play, queue, stars, dial, spectrogram, scan chip, phone layout | built; tested on the synthetic mock only |
| mk1.1 | First real run on the home machine and collection; pin the Navidrome version that works | next |
| mk2 | `timeOffset` seeking for transcodes · self-hosted fonts · spectrogram on/off · playlists · lyrics · now-playing view (full-screen dial + spectrum) | planned |
| mk3 | CROSSBONES sidecar container: votes (👍/👎/skip per station), stations, scores; `/api` proxied by the deck | planned |
| mk4 | Remote access over Tailscale; multi-user | planned |

## Open questions

1. Which machine hosts it: the AM5 home server or the current PC?
2. Library size and formats (FLAC / MP3 / WAV): decides whether transcoding matters for phones.
3. Keep Last.fm artist images on, or nothing leaves the machine?
