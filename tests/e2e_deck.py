"""
###############################################################################
#  End-to-end check of the deck UI against the SYNTHETIC MOCK ENGINE.
#  All data here is SYNTHETIC (see tests/mock_engine.py). No real engine, no real music.
###############################################################################
Needs:  pip install playwright pillow  ·  playwright install chromium  ·  ffmpeg on PATH
Run:    py tests/e2e_deck.py           -> screenshots in tests/_shots/
Channels: the channel checks need a live icecast with channels on air (see tests/README.md); without one they SKIP.
Full stack: set XS_E2E_BASE to a running deck (e.g. nginx in front of the mock) to test through the real proxy.
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
os.environ.setdefault("XS_MOCK_PORT", "8098")
import mock_engine  # noqa: E402  (builds the SYNTHETIC library, then we serve it)
from playwright.sync_api import sync_playwright  # noqa: E402

BASE = os.environ.get("XS_E2E_BASE") or f"http://127.0.0.1:{mock_engine.PORT}/"
SHOTS = os.path.join(HERE, "_shots")
os.makedirs(SHOTS, exist_ok=True)
fails = []


def skip(msg):
    print("  SKIP " + msg)


def login(pg, user, pw):
    pg.fill("[name=u]", user); pg.fill("[name=p]", pw); pg.click("#login-form button")
    pg.wait_for_selector("#app:not([hidden])", timeout=5000)


def check(cond, msg):
    print(("  PASS " if cond else "  FAIL ") + msg)
    if not cond:
        fails.append(msg)


def main():
    print("=" * 72 + "\n  CROSS-STREAM deck · e2e on SYNTHETIC mock engine\n" + "=" * 72)
    srv = mock_engine.serve()
    with sync_playwright() as p:
        b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
        pg = b.new_page(viewport={"width": 1440, "height": 900})
        errors = []
        pg.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        pg.on("pageerror", lambda e: errors.append(str(e)))

        pg.goto(BASE)
        check(pg.is_visible("#login"), "login screen on first visit")
        pg.fill("[name=u]", "synthetic"); pg.fill("[name=p]", "wrong")
        pg.click("#login-form button"); pg.wait_for_timeout(500)
        check("Wrong user" in pg.inner_text("#login-msg"), "wrong password rejected (code 40)")
        pg.fill("[name=p]", mock_engine.PASSWORD); pg.click("#login-form button")
        pg.wait_for_selector(".card", timeout=5000)
        check(pg.is_visible("#app"), "logged in, deck visible")
        check(pg.locator(".section").count() >= 2, "home rows rendered")
        pg.wait_for_timeout(600)
        check("ENGINE OK" in pg.inner_text("#scan-text"), "scan chip reads engine status")
        pg.screenshot(path=os.path.join(SHOTS, "01_home.png"))

        pg.click(".card >> nth=0"); pg.wait_for_selector(".tracks")
        rows = pg.locator(".tracks tbody tr").count()
        check(rows >= 3, f"album view lists tracks ({rows})")
        pg.click(".tracks tbody tr >> nth=0")
        pg.wait_for_function("document.getElementById('audio').currentTime > 2.5", timeout=10000)
        check(pg.inner_text("#np-title").startswith("SYNTHETIC Track"), "now playing title set")
        check(pg.locator(".tracks tr.now").count() == 1, "playing row highlighted")
        pg.wait_for_timeout(1500)
        lit = pg.evaluate("""() => { const c = document.getElementById('spec'), g = c.getContext('2d');
            const d = g.getImageData(c.width - 60, 0, 60, c.height).data; let n = 0;
            for (let i = 0; i < d.length; i += 4) if (d[i+2] > 120 || d[i] > 200) n++; return n; }""")
        check(lit > 50, f"spectrogram drawing live cells ({lit} bright px)")
        check(pg.locator("#queue li").count() >= 3, "queue populated")
        pg.screenshot(path=os.path.join(SHOTS, "02_album_playing.png"))

        # seek by clicking the dial on its right side (~75% of the arc)
        before = pg.evaluate("document.getElementById('audio').currentTime")
        box = pg.locator("#dial").bounding_box()
        pg.mouse.click(box["x"] + box["width"] * 0.88, box["y"] + box["height"] * 0.62)
        pg.wait_for_timeout(400)
        after = pg.evaluate("document.getElementById('audio').currentTime")
        check(after > before + 5, f"dial click seeks ({before:.1f}s -> {after:.1f}s)")

        pg.click("#b-next"); pg.wait_for_timeout(800)
        check(pg.inner_text("#np-title").endswith("02"), "next track")
        if pg.inner_text("#b-star") == "★":                     # a long-running mock may remember an earlier run's star
            pg.click("#b-star"); pg.wait_for_timeout(400)
        pg.click("#b-star"); pg.wait_for_timeout(400)
        check(pg.inner_text("#b-star") == "★", "star current track")
        pg.goto(BASE + "#/starred"); pg.wait_for_selector(".tracks")
        check(pg.locator(".tracks tbody tr").count() >= 1, "starred view shows the starred track")

        pg.goto(BASE + "#/artists"); pg.wait_for_selector(".alist a")
        check(pg.locator(".alist a").count() == 3, "artists index (3 SYNTHETIC artists)")
        pg.click(".alist a >> nth=0"); pg.wait_for_selector(".hero")
        check(pg.locator(".grid .card").count() >= 1, "artist page lists albums")

        pg.fill("#q", "Bravo"); pg.wait_for_timeout(900)
        check("search" in pg.url and pg.locator(".tracks tbody tr").count() >= 3, "search finds tracks")
        pg.goto(BASE + "#/albums"); pg.wait_for_selector("#agrid .card")
        check(pg.locator("#agrid .card").count() == 5, "albums grid (5 SYNTHETIC albums)")

        pg.click("#scan"); pg.wait_for_timeout(700)
        check("SCANNING" in pg.inner_text("#scan-text"), "rescan shows scanning state")
        pg.screenshot(path=os.path.join(SHOTS, "03_albums_scanning.png"))

        pg.keyboard.press("Space"); pg.wait_for_timeout(300)
        paused = pg.evaluate("document.getElementById('audio').paused")
        check(paused, "space toggles pause")

        pg.reload(); pg.wait_for_selector(".card")
        check(pg.inner_text("#np-title").endswith("02"), "queue + track restored after reload")

        # ---- libraries
        check(pg.is_visible("#lib-wrap"), "library picker shown (2 SYNTHETIC libraries)")
        pg.goto(BASE + "#/albums"); pg.wait_for_selector("#agrid .card")
        pg.select_option("#lib", "2"); pg.wait_for_timeout(800)
        n2 = pg.locator("#agrid .card").count()
        check(n2 == 2, f"library Two only: {n2} albums")
        pg.goto(BASE + "#/artists"); pg.wait_for_selector(".alist a")
        check(pg.locator(".alist a").count() == 1, "artists filtered by library")
        pg.select_option("#lib", ""); pg.wait_for_timeout(600)
        check(pg.locator(".alist a").count() == 3, "back to all libraries")

        # ---- multi-user: each account keeps its own queue
        pg.click("#logout"); pg.wait_for_selector("#login:not([hidden])")
        login(pg, "synthetic-b", mock_engine.USERS["synthetic-b"])
        pg.wait_for_timeout(500)
        qc, nt = pg.inner_text("#q-count"), pg.inner_text("#np-title")
        check(qc.lower() == "empty" and nt == "—", f"second user starts with an empty queue (queue '{qc}', now playing '{nt}')")
        check(pg.inner_text("#who") == "synthetic-b", "header shows the signed-in user")
        pg.click("#logout"); pg.wait_for_selector("#login:not([hidden])")
        login(pg, "synthetic", mock_engine.PASSWORD); pg.wait_for_timeout(500)
        check(pg.inner_text("#np-title").endswith("02"), "first user's queue comes back")

        # ---- channels (live radio)
        radio_up = pg.evaluate("fetch('radio/status-json.xsl').then(r => r.ok).catch(() => false)")
        if not radio_up:
            skip("channels: no icecast reachable at radio/ (see tests/README.md)")
        else:
            pg.goto(BASE + "#/channels"); pg.wait_for_selector(".chan", timeout=10000)
            nch = pg.locator(".chan").count()
            check(nch >= 4, f"channels view lists live channels ({nch})")
            check("SYNTHETIC" in pg.inner_text(".chan .now >> nth=0"), "channel shows what's playing")
            title = pg.inner_text(".chan h3 >> nth=0")
            pg.click(".chan [data-tune] >> nth=0")
            pg.wait_for_function("document.getElementById('audio').currentTime > 3", timeout=15000)
            check(pg.evaluate("document.body.classList.contains('is-live')"), "deck in live mode")
            check(pg.inner_text("#np-title").upper() == title.upper(), f"now playing = channel ({title})")
            pg.wait_for_timeout(1500)
            lit = pg.evaluate("""() => { const c = document.getElementById('spec'), g = c.getContext('2d');
                const d = g.getImageData(c.width - 60, 0, 60, c.height).data; let n = 0;
                for (let i = 0; i < d.length; i += 4) if (d[i+2] > 120 || d[i] > 200) n++; return n; }""")
            check(lit > 50, f"spectrogram live on the channel ({lit} px)")
            pg.click("#b-next", force=True); pg.wait_for_timeout(300)
            check(pg.evaluate("document.body.classList.contains('is-live')"), "next does nothing on a live channel")
            check(pg.locator(".chan.on").count() == 1, "tuned channel highlighted")
            pg.wait_for_timeout(2500)
            pg.screenshot(path=os.path.join(SHOTS, "06_channels_live.png"))
            pg.goto(BASE + "#/album/al1"); pg.wait_for_selector(".tracks")
            pg.click(".tracks tbody tr >> nth=0"); pg.wait_for_timeout(800)
            check(not pg.evaluate("document.body.classList.contains('is-live')"), "playing a track leaves the channel")

        m = pg; m.set_viewport_size({"width": 390, "height": 844})   # same page: stays signed in
        m.goto(BASE + "#/album/al3"); m.wait_for_selector(".tracks")
        m.screenshot(path=os.path.join(SHOTS, "04_mobile.png"))
        check(m.is_visible("#mini"), "mobile mini-player bar")
        m.click("#mini"); m.wait_for_timeout(400)
        m.screenshot(path=os.path.join(SHOTS, "05_mobile_deck.png"))

        real = [e for e in errors if "favicon" not in e and "fonts.g" not in e and not (not radio_up and "502" in e)]
        check(not real, f"no console errors ({real[:3]})")
        b.close()
    srv.shutdown()
    print("=" * 72 + f"\n  {'ALL PASS' if not fails else str(len(fails)) + ' FAILED'}  (SYNTHETIC mock engine)\n" + "=" * 72)
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
