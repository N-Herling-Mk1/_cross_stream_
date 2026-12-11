# Tests — SYNTHETIC data only

Everything here runs on made-up data: `mock_engine.py` stands in for Navidrome's Subsonic API (shapes taken from
Navidrome's own response snapshots) and serves ffmpeg tones. Every artist, album, track and cover says SYNTHETIC.
Two synthetic accounts: `synthetic` / `synthetic-test-only` and `synthetic-b` / `synthetic-test-only-b`.

## Deck only (no radio)

    py -m pip install playwright pillow && py -m playwright install chromium     # ffmpeg on PATH
    py tests\e2e_deck.py            # channel checks SKIP

## With channels (Linux / WSL: liquidsoap + icecast2 from apt)

    python3 tests/mock_engine.py &                                    # mock engine on :8099
    ENGINE_URL=http://127.0.0.1:8099 RADIO_USER=synthetic RADIO_PASSWORD=synthetic-test-only \
      CHANNELS_FILE=channels/channels.toml OUT_DIR=/tmp/xs_ch python3 channels/xs_channels.py
    icecast2 -c <an icecast.xml listening on 8000, source password S, sources >= 8> &
    CHANNELS_DIR=/tmp/xs_ch ICECAST_HOST=127.0.0.1 ICECAST_PORT=8000 ICECAST_SOURCE_PASSWORD=S liquidsoap radio/radio.liq &
    XS_MOCK_PORT=8097 XS_ICECAST=http://127.0.0.1:8000 python3 tests/e2e_deck.py        # 38 checks

`XS_E2E_BASE=http://127.0.0.1:<port>/` runs the same checks through a real nginx using `deck/nginx.conf`
(how it was verified on Dec 11, 2026: all 38 pass, through the shipped proxy config).
