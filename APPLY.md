# CROSS-STREAM: set up the repository

The zip holds the whole repository (no `.git`), so the commits are yours.

1. Unzip so `docker-compose.yml`, `deck\`, `tests\` sit directly inside `_cross_stream_\`.
2. Optional check, no Docker needed (ffmpeg on PATH):

       py -m pip install playwright pillow
       py -m playwright install chromium
       py tests\e2e_deck.py              # expect: ALL PASS (SYNTHETIC mock engine)

3. Repository. On GitHub create an **empty** repo `_cross_stream_` (no README / .gitignore / licence), then:

       cd _cross_stream_
       git init -b main
       git add -A
       git status --short                # no .env, no data\, no tests\_synthetic_library
       git commit -m "CROSS-STREAM mk1.5: engine, deck, users, libraries, channels"
       git remote add origin https://github.com/N-Herling-Mk1/_cross_stream_.git

   Push when you're ready (not done here). Delete this APPLY.md afterwards if you like.

4. At home: follow "Run it" in README.md (note step 5: the radio user).

Note: unlike CROSSBONES, GitHub Pages can't run this; it needs Docker and your music. The repo is the code only.
