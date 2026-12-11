"""
###############################################################################
#  !!!  SYNTHETIC MOCK ENGINE — NOT NAVIDROME, NOT REAL MUSIC  !!!
#
#  A stand-in for Navidrome's Subsonic API, used ONLY to test the deck UI when
#  no real engine is available. Every artist, album, track and cover it serves
#  is MADE UP and labelled "SYNTHETIC". The audio is ffmpeg-generated tones.
#  Response shapes follow Navidrome's own snapshot files
#  (server/subsonic/responses/.snapshots/*.JSON) and api.go's JSON wrapper.
#
#  Never point this at real data. Never ship it as part of the stack.
###############################################################################

Usage (from the repo root):
    py tests/mock_engine.py            # builds tests/_synthetic_library once, serves http://127.0.0.1:8099
Login:  user  synthetic   password  synthetic-test-only
"""
import hashlib
import io
import json
import os
import random
import re
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
WWW = os.path.join(ROOT, "deck", "www")
LIB = os.path.join(HERE, "_synthetic_library")
USER, PASSWORD = "synthetic", "synthetic-test-only"
USERS = {USER: PASSWORD, "synthetic-b": "synthetic-test-only-b"}     # two SYNTHETIC accounts: per-user state tests
PORT = int(os.environ.get("XS_MOCK_PORT", "8099"))

# ------------------------------------------------------------------------------ synthetic catalogue
ARTISTS = [
    ("ar1", "SYNTHETIC Artist Alpha", [("al1", "SYNTHETIC Tones Vol. 1", 2019), ("al2", "SYNTHETIC Sweeps", 2021)]),
    ("ar2", "SYNTHETIC Artist Bravo", [("al3", "SYNTHETIC Chords", 2020)]),
    ("ar3", "SYNTHETIC Artist Charlie", [("al4", "SYNTHETIC Noise Study", 2023), ("al5", "SYNTHETIC Pulses", 2024)]),
]
SECS = 24


def tone_cmd(path, seed):
    """ffmpeg recipe per track: chords + sweep + rhythmic noise, so the spectrogram has something to show."""
    r = random.Random(seed)
    f = [r.choice([110, 147, 196, 220, 262, 330, 392, 440]) * m for m in (1, 1.25, 1.5)]
    sweep = f"sin(2*PI*({r.randint(200, 800)}*t+{r.randint(150, 600)}*t*t))"
    expr = (f"0.20*sin(2*PI*{f[0]}*t)+0.15*sin(2*PI*{f[1]}*t)+0.12*sin(2*PI*{f[2]}*t)"
            f"+0.10*{sweep}*lt(mod(t,6),3)")
    return ["ffmpeg", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", f"aevalsrc='{expr}':s=44100:d={SECS}",
            "-f", "lavfi", "-i", f"anoisesrc=d={SECS}:c=pink:a=0.25:seed={seed}",
            "-filter_complex", "[1]volume='0.6*lt(mod(t,0.5),0.08)':eval=frame[n];[0][n]amix=inputs=2:normalize=0,aformat=channel_layouts=stereo",
            "-c:a", "libmp3lame", "-b:a", "192k",
            "-metadata", "comment=SYNTHETIC TEST TONE - not music", path]


def build_library():
    os.makedirs(LIB, exist_ok=True)
    catalogue, n = {"artists": [], "albums": {}, "songs": {}}, 0
    jobs = []
    for ar_id, ar_name, albums in ARTISTS:
        catalogue["artists"].append({"id": ar_id, "name": ar_name, "albums": [a[0] for a in albums]})
        for al_id, al_name, year in albums:
            tracks = []
            for t in range(1, 4 + (n % 2)):
                n += 1
                sid = f"so{n}"
                path = os.path.join(LIB, f"{sid}.mp3")
                if not os.path.exists(path):
                    jobs.append((path, n))
                catalogue["songs"][sid] = {"id": sid, "title": f"SYNTHETIC Track {t:02d}", "album": al_name, "albumId": al_id,
                                           "artist": ar_name, "artistId": ar_id, "track": t, "year": year,
                                           "genre": "Synthetic", "duration": SECS, "path": path}
                tracks.append(sid)
            catalogue["albums"][al_id] = {"id": al_id, "name": al_name, "artist": ar_name, "artistId": ar_id, "year": year, "songs": tracks}
    if jobs:
        print(f"  building {len(jobs)} SYNTHETIC tone files ...")
        for k, (path, seed) in enumerate(jobs, 1):
            subprocess.run(tone_cmd(path, seed), check=True)
            sys.stdout.write(f"\r  [{'#' * (28 * k // len(jobs)):<28}] {k}/{len(jobs)}"); sys.stdout.flush()
        print()
    return catalogue


CAT = build_library()
LIBS = {1: "SYNTHETIC Library One", 2: "SYNTHETIC Library Two"}
ART_LIB = {"ar1": 1, "ar2": 1, "ar3": 2}
PLAYLISTS = {"pl1": {"name": "SYNTHETIC Playlist", "songs": ["so1", "so5", "so9"], "public": True}}
STARRED = set()
SCAN = {"scanning": False, "until": 0}


def cover_png(key, size):
    """A generated cover clearly labelled SYNTHETIC."""
    from PIL import Image, ImageDraw
    size = max(32, min(int(size or 300), 600))
    h = int(hashlib.md5(key.encode()).hexdigest()[:6], 16)
    im = Image.new("RGB", (size, size), (3, 7, 11))
    d = ImageDraw.Draw(im)
    hue = [(25, 230, 255), (255, 176, 0), (255, 106, 26), (40, 230, 120)][h % 4]
    for i in range(0, size, max(4, size // 12)):
        d.line([(i, 0), (size - i, size)], fill=tuple(int(c * 0.35) for c in hue), width=max(1, size // 60))
    d.rectangle([size * .08, size * .62, size * .92, size * .86], fill=(3, 7, 11), outline=hue, width=max(1, size // 80))
    d.text((size * .12, size * .66), "SYNTHETIC", fill=hue)
    d.text((size * .12, size * .76), key, fill=(200, 220, 230))
    b = io.BytesIO(); im.save(b, "PNG"); return b.getvalue()


# ------------------------------------------------------------------------------ Subsonic shapes
def ok(**payload):
    return {"subsonic-response": {"status": "ok", "version": "1.16.1", "type": "navidrome",
                                  "serverVersion": "SYNTHETIC-MOCK", "openSubsonic": True, **payload}}


def err(code, msg):
    return {"subsonic-response": {"status": "failed", "version": "1.16.1", "type": "navidrome",
                                  "serverVersion": "SYNTHETIC-MOCK", "openSubsonic": True, "error": {"code": code, "message": msg}}}


def child(sid):
    s = CAT["songs"][sid]
    c = {"id": sid, "parent": s["albumId"], "isDir": False, "title": s["title"], "album": s["album"], "artist": s["artist"],
         "track": s["track"], "year": s["year"], "genre": s["genre"], "coverArt": s["albumId"], "size": os.path.getsize(s["path"]),
         "contentType": "audio/mpeg", "suffix": "mp3", "duration": s["duration"], "bitRate": 192, "path": f"SYNTHETIC/{sid}.mp3",
         "albumId": s["albumId"], "artistId": s["artistId"], "type": "music", "mediaType": "song",
         "samplingRate": 44100, "channelCount": 2, "displayArtist": s["artist"]}
    if sid in STARRED: c["starred"] = "2026-12-11T00:00:00Z"
    return c


def album_id3(al_id, with_songs=False):
    a = CAT["albums"][al_id]
    out = {"id": al_id, "name": a["name"], "artist": a["artist"], "artistId": a["artistId"], "coverArt": al_id,
           "songCount": len(a["songs"]), "duration": SECS * len(a["songs"]), "created": "2026-12-01T00:00:00Z",
           "year": a["year"], "genre": "Synthetic", "userRating": 0, "genres": [{"name": "Synthetic"}], "musicBrainzId": "",
           "isCompilation": False, "sortName": a["name"].lower(), "discTitles": [], "originalReleaseDate": {}, "releaseDate": {},
           "releaseTypes": [], "recordLabels": [], "moods": [], "artists": [{"id": a["artistId"], "name": a["artist"]}],
           "displayArtist": a["artist"], "explicitStatus": "", "version": ""}
    if al_id in STARRED: out["starred"] = "2026-12-11T00:00:00Z"
    if with_songs: out["song"] = [child(s) for s in a["songs"]]
    return out


def artist_id3(ar):
    o = {"id": ar["id"], "name": ar["name"], "coverArt": ar["albums"][0], "albumCount": len(ar["albums"])}
    if ar["id"] in STARRED: o["starred"] = "2026-12-11T00:00:00Z"
    return o


def handle(endpoint, q):
    u, t, s = q.get("u", [""])[0], q.get("t", [""])[0], q.get("s", [""])[0]
    if u not in USERS or t != hashlib.md5((USERS[u] + s).encode()).hexdigest():
        return err(40, "Wrong username or password")
    libs = [int(x) for x in q.get("musicFolderId", [])]
    in_lib = lambda ar_id: not libs or ART_LIB[ar_id] in libs
    albums = [a for a in CAT["albums"] if in_lib(CAT["albums"][a]["artistId"])]
    song_ids = [s for s in CAT["songs"] if in_lib(CAT["songs"][s]["artistId"])]
    artists = [a for a in CAT["artists"] if in_lib(a["id"])]
    if any(l not in LIBS for l in libs):
        return err(70, "Library not found or not accessible")
    if endpoint == "getMusicFolders":
        return ok(musicFolders={"musicFolder": [{"id": k, "name": v} for k, v in LIBS.items()]})
    if endpoint == "getPlaylists":
        return ok(playlists={"playlist": [{"id": k, "name": p["name"], "songCount": len(p["songs"]), "duration": SECS * len(p["songs"]),
                                           "public": p["public"], "owner": "synthetic", "created": "2026-12-11T00:00:00Z",
                                           "changed": "2026-12-11T00:00:00Z"} for k, p in PLAYLISTS.items()]})
    if endpoint == "getPlaylist":
        p = PLAYLISTS.get(q.get("id", [""])[0])
        if not p: return err(70, "Playlist not found")
        return ok(playlist={"id": q["id"][0], "name": p["name"], "songCount": len(p["songs"]), "entry": [child(s) for s in p["songs"]]})
    if endpoint == "getSongsByGenre":
        g = q.get("genre", [""])[0]
        return ok(songsByGenre={"song": [child(s) for s in song_ids if CAT["songs"][s]["genre"] == g]})
    if endpoint == "ping":
        return ok()
    if endpoint == "getArtists":
        idx = {}
        for ar in artists:
            idx.setdefault(ar["name"].split()[-1][0].upper(), []).append(artist_id3(ar))
        return ok(artists={"index": [{"name": k, "artist": v} for k, v in sorted(idx.items())], "lastModified": 1, "ignoredArticles": ""})
    if endpoint == "getArtist":
        ar = next((a for a in CAT["artists"] if a["id"] == q.get("id", [""])[0]), None)
        if not ar: return err(70, "Artist not found")
        return ok(artist={**artist_id3(ar), "album": [album_id3(a) for a in ar["albums"]]})
    if endpoint == "getAlbum":
        al = q.get("id", [""])[0]
        return ok(album=album_id3(al, True)) if al in CAT["albums"] else err(70, "Album not found")
    if endpoint == "getAlbumList2":
        typ, size, off = q.get("type", ["newest"])[0], int(q.get("size", ["10"])[0]), int(q.get("offset", ["0"])[0])
        lst = albums[:]
        if typ == "random": random.shuffle(lst)
        elif typ == "newest": lst.reverse()
        elif typ == "starred": lst = [a for a in lst if a in STARRED]
        elif typ in ("frequent", "recent"): lst = lst[:2]
        return ok(albumList2={"album": [album_id3(a) for a in lst[off:off + size]]})
    if endpoint == "search3":
        term = q.get("query", [""])[0].lower().strip('"')
        hit = lambda x: term in x.lower()
        return ok(searchResult3={"artist": [artist_id3(a) for a in artists if hit(a["name"])],
                                 "album": [album_id3(a) for a in albums if hit(CAT["albums"][a]["name"])],
                                 "song": [child(s) for s in song_ids if hit(CAT["songs"][s]["title"]) or hit(CAT["songs"][s]["artist"])][:40]})
    if endpoint == "getStarred2":
        return ok(starred2={"artist": [artist_id3(a) for a in artists if a["id"] in STARRED],
                            "album": [album_id3(a) for a in albums if a in STARRED],
                            "song": [child(s) for s in song_ids if s in STARRED]})
    if endpoint == "getRandomSongs":
        ids = song_ids[:]; random.shuffle(ids)
        return ok(randomSongs={"song": [child(s) for s in ids[:int(q.get("size", ["10"])[0])]]})
    if endpoint in ("star", "unstar"):
        for i in q.get("id", []) + q.get("albumId", []) + q.get("artistId", []):
            (STARRED.add if endpoint == "star" else STARRED.discard)(i)
        return ok()
    if endpoint == "scrobble":
        return ok()
    if endpoint == "getScanStatus":
        scanning = time.time() < SCAN["until"]
        return ok(scanStatus={"scanning": scanning, "count": len(CAT["songs"]), "folderCount": len(albums), "lastScan": "2026-12-11T15:00:00Z"})
    if endpoint == "startScan":
        SCAN["until"] = time.time() + 5
        return ok(scanStatus={"scanning": True, "count": 0, "folderCount": 0})
    return err(0, f"SYNTHETIC mock: {endpoint} not implemented")


class H(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=WWW, **k)
    def log_message(self, fmt, *a): pass

    def do_GET(self):
        p = urllib.parse.urlparse(self.path)
        if p.path.startswith("/radio/"):                  # TEST ONLY: stands in for the deck's nginx /radio proxy
            return self._proxy_radio(p)
        m = re.match(r"^/rest/([A-Za-z0-9]+?)(?:\.view)?$", p.path)
        if not m:
            return super().do_GET()
        ep, q = m.group(1), urllib.parse.parse_qs(p.query)
        if ep in ("stream", "getCoverArt", "download"):
            chk = handle("ping", q)
            if chk["subsonic-response"]["status"] != "ok":
                return self._json(chk)
            i = q.get("id", [""])[0]
            if ep == "getCoverArt":
                return self._bytes(cover_png(i, q.get("size", ["300"])[0]), "image/png")
            if i not in CAT["songs"]:
                return self._json(err(70, "not found"))
            return self._file(CAT["songs"][i]["path"], "audio/mpeg")
        self._json(handle(ep, q))

    def _proxy_radio(self, p):
        target = os.environ.get("XS_ICECAST", "http://127.0.0.1:8010") + p.path[len("/radio"):] + ("?" + p.query if p.query else "")
        try:
            r = urllib.request.urlopen(target, timeout=10)
        except Exception as e:
            self.send_response(502); self.end_headers(); self.wfile.write(str(e).encode()); return
        self.send_response(r.status)
        for k in ("Content-Type", "icy-name", "icy-description"):
            if r.headers.get(k): self.send_header(k, r.headers[k])
        self.end_headers()
        try:
            while True:
                chunk = r.read(4096)
                if not chunk: break
                self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _json(self, obj):
        b = json.dumps(obj).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b)))
        self.end_headers(); self.wfile.write(b)

    def _bytes(self, b, ctype):
        self.send_response(200); self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(b)))
        self.end_headers(); self.wfile.write(b)

    def _file(self, path, ctype):                    # Range support, like http.ServeContent
        size = os.path.getsize(path)
        rng = self.headers.get("Range")
        start, end = 0, size - 1
        m = re.match(r"bytes=(\d*)-(\d*)", rng or "")
        if m:
            start = int(m.group(1)) if m.group(1) else size - int(m.group(2))
            end = int(m.group(2)) if m.group(1) and m.group(2) else size - 1
            self.send_response(206); self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        else:
            self.send_response(200)
        self.send_header("Content-Type", ctype); self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1)); self.end_headers()
        with open(path, "rb") as f:
            f.seek(start)
            try: self.wfile.write(f.read(end - start + 1))
            except (BrokenPipeError, ConnectionResetError): pass


def serve(port=PORT):
    srv = ThreadingHTTPServer(("127.0.0.1", port), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


if __name__ == "__main__":
    print("=" * 72)
    print("  CROSS-STREAM · SYNTHETIC MOCK ENGINE (not Navidrome, not real music)")
    print(f"  deck + mock /rest on http://127.0.0.1:{PORT}   login: {USER} / {PASSWORD}")
    print("=" * 72)
    serve()
    try:
        while True: time.sleep(3600)
    except KeyboardInterrupt:
        pass
