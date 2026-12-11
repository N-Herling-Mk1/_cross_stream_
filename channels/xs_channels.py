"""
===============================================================================
   CROSS-STREAM · xs_channels.py  (channel builder)
   ------------------------------------------------
   Reads channels.toml, asks the engine (Navidrome, Subsonic API) for each
   channel's tracks, and writes what the radio (Liquidsoap) plays:
       <out>/<id>.m3u        one line per track: annotate:title=..,artist=..:<engine stream URL>
       <out>/channels.json   the channel list (id, title, description, shuffle)
   Files are written atomically, so Liquidsoap (reload_mode="watch") never
   sees a half-written playlist.

   Tracks are referenced by engine stream URLs, not file paths: Navidrome
   doesn't reveal real paths by default, and URLs work across libraries.
   The URLs carry the radio user's Subsonic token, so <out> stays inside the
   Docker network (data/channels, gitignored) and is never served by the deck.

   Standard library only (Python 3.11+). Env:
     ENGINE_URL      default http://engine:4533
     RADIO_USER / RADIO_PASSWORD   a Navidrome account for the radio (non-admin is fine)
     CHANNELS_FILE   default /app/channels.toml      OUT_DIR default /channels
     REFRESH_MIN     default 60

   Usage:  python xs_channels.py            build once
           python xs_channels.py --watch    build, then rebuild every REFRESH_MIN or when channels.toml changes
===============================================================================
"""
import hashlib
import json
import os
import random
import re
import secrets
import sys
import time
import tomllib
import urllib.error
import urllib.parse
import urllib.request

ENGINE = os.environ.get("ENGINE_URL", "http://engine:4533").rstrip("/")
USER = os.environ.get("RADIO_USER", "")
PASSWORD = os.environ.get("RADIO_PASSWORD", "")
CHANNELS_FILE = os.environ.get("CHANNELS_FILE", "/app/channels.toml")
OUT = os.environ.get("OUT_DIR", "/channels")
REFRESH_MIN = float(os.environ.get("REFRESH_MIN", "60"))
ID_OK = re.compile(r"^[a-z0-9][a-z0-9_-]{0,40}$")
SOURCES = ("random", "genre", "playlist", "starred", "newest")


def log(msg):
    print(time.strftime("%H:%M:%S"), msg, flush=True)


class Engine:
    def __init__(self):
        if not USER or not PASSWORD:
            raise SystemExit("✖ Set RADIO_USER and RADIO_PASSWORD in .env (a Navidrome account the radio logs in as).")
        self.salt = secrets.token_hex(8)
        self.token = hashlib.md5((PASSWORD + self.salt).encode()).hexdigest()

    def auth(self):
        return {"u": USER, "t": self.token, "s": self.salt, "v": "1.16.1", "c": "xs-radio"}

    def call(self, endpoint, **params):
        q = urllib.parse.urlencode({**self.auth(), "f": "json", **{k: v for k, v in params.items() if v is not None}})
        try:
            with urllib.request.urlopen(f"{ENGINE}/rest/{endpoint}?{q}", timeout=60) as r:
                res = json.load(r)["subsonic-response"]
        except (urllib.error.URLError, TimeoutError) as e:
            raise RuntimeError(f"engine unreachable at {ENGINE}: {e}")
        if res.get("status") != "ok":
            err = res.get("error", {})
            raise RuntimeError(f"{endpoint}: {err.get('message', 'error')} (code {err.get('code')})")
        return res

    def stream_url(self, song_id):
        return f"{ENGINE}/rest/stream?" + urllib.parse.urlencode({**self.auth(), "id": song_id, "format": "raw"})


# ------------------------------------------------------------------------------ sources
def songs_for(eng, cid, ch):
    src = ch.get("source", "random")
    if src == "random":
        size = int(ch.get("size", 300))
        got, seen = [], set()
        while len(got) < size:                                   # getRandomSongs caps at 500 per call
            batch = eng.call("getRandomSongs", size=min(500, size - len(got)), genre=ch.get("genre"),
                             fromYear=ch.get("from_year"), toYear=ch.get("to_year"),
                             musicFolderId=ch.get("library")).get("randomSongs", {}).get("song", [])
            new = [s for s in batch if s["id"] not in seen]
            if not new:
                break
            seen.update(s["id"] for s in new); got += new
        return got
    if src == "genre":
        genre, size, got = ch["genre"], int(ch.get("size", 2000)), []
        while len(got) < size:
            batch = eng.call("getSongsByGenre", genre=genre, count=min(500, size - len(got)), offset=len(got)) \
                .get("songsByGenre", {}).get("song", [])
            got += batch
            if len(batch) < 500:
                break
        return got
    if src == "playlist":
        name = ch["playlist"]
        pls = eng.call("getPlaylists").get("playlists", {}).get("playlist", [])
        pl = next((p for p in pls if p["name"].lower() == name.lower()), None)
        if not pl:
            raise RuntimeError(f'playlist "{name}" not visible to {USER} (make it public, or create it as {USER})')
        return eng.call("getPlaylist", id=pl["id"]).get("playlist", {}).get("entry", [])
    if src == "starred":
        return eng.call("getStarred2").get("starred2", {}).get("song", [])
    if src == "newest":
        albums = eng.call("getAlbumList2", type="newest", size=int(ch.get("albums", 30))).get("albumList2", {}).get("album", [])
        out = []
        for a in albums:
            out += eng.call("getAlbum", id=a["id"]).get("album", {}).get("song", [])
        return out
    raise RuntimeError(f"unknown source {src!r} (use one of {', '.join(SOURCES)})")


def clean(v):
    return str(v or "").replace('"', "'").replace("\n", " ").replace("\r", " ")


def m3u_line(eng, s):
    meta = f'title="{clean(s.get("title"))}",artist="{clean(s.get("displayArtist") or s.get("artist"))}",album="{clean(s.get("album"))}",xs_song="{clean(s["id"])}"'
    return f"annotate:{meta}:{eng.stream_url(s['id'])}"


def write_atomic(path, text):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, path)


# ------------------------------------------------------------------------------ build
def build():
    with open(CHANNELS_FILE, "rb") as f:
        conf = tomllib.load(f).get("channel", {})
    os.makedirs(OUT, exist_ok=True)
    eng = Engine()
    eng.call("ping")
    index, total = [], len(conf)
    log(f"building {total} channel(s) from {CHANNELS_FILE} via {ENGINE}")
    for k, (cid, ch) in enumerate(conf.items(), 1):
        label = f"[{k}/{total}] {cid}"
        if not ID_OK.match(cid):
            log(f"  ✖ {label}: id must be lowercase letters, digits, - or _ ; skipped"); continue
        try:
            songs = songs_for(eng, cid, ch)
        except Exception as e:                                   # one bad channel never stops the others
            log(f"  ✖ {label}: {e}"); continue
        shuffle = bool(ch.get("shuffle", ch.get("source") != "playlist"))
        if shuffle:
            random.shuffle(songs)
        if not songs:
            log(f"  ! {label}: no tracks; channel stays off air"); continue
        write_atomic(os.path.join(OUT, f"{cid}.m3u"), "\n".join(m3u_line(eng, s) for s in songs) + "\n")
        desc = ch.get("description") or f'{ch.get("source", "random")} - {len(songs)} tracks'
        index.append({"id": cid, "title": clean(ch.get("title", cid)), "description": clean(desc),
                      "shuffle": shuffle, "tracks": len(songs)})
        bar = "#" * (24 * k // total)
        log(f"  ✔ {label:<28} {len(songs):>5} tracks   [{bar:<24}]")
    write_atomic(os.path.join(OUT, "channels.json"), json.dumps(index, indent=1))
    log(f"done: {len(index)} on air, {total - len(index)} skipped")
    return len(index)


def main():
    watch = "--watch" in sys.argv
    last_conf, last_build = None, 0.0
    while True:
        try:
            mtime = os.path.getmtime(CHANNELS_FILE)
            if not watch or mtime != last_conf or time.time() - last_build > REFRESH_MIN * 60:
                build()
                last_conf, last_build = mtime, time.time()
        except SystemExit:
            raise
        except Exception as e:
            log(f"✖ build failed: {e}  (retrying in 60 s)")
            last_build = time.time() - REFRESH_MIN * 60 + 60
        if not watch:
            return
        time.sleep(10)


if __name__ == "__main__":
    main()
