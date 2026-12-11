# CROSS-STREAM · radio.liq  (Liquidsoap 2.2+)
# One Icecast mount per channel in channels.json (written by xs_channels.py).
# Track lists hot-reload when their .m3u changes; adding/removing a channel needs: docker compose restart radio

settings.log.stdout.set(true)
settings.log.file.set(false)
settings.log.level.set(3)
settings.init.allow_root.set(true)                   # harmless in the image (non-root); lets tests run as root

dir  = environment.get(default="/channels", "CHANNELS_DIR")
host = environment.get(default="icecast", "ICECAST_HOST")
port = int_of_string(environment.get(default="8000", "ICECAST_PORT"))
pw   = environment.get("ICECAST_SOURCE_PASSWORD")

let json.parse (channels : [{id: string, title: string, description: string, shuffle: bool}]) =
  file.contents("#{dir}/channels.json")

def on_air(c) =
  log.important(label="xs", "on air: /#{c.id}  (#{c.title})")
  s = playlist(id=c.id, mode=if c.shuffle then "randomize" else "normal" end,
               reload_mode="watch", "#{dir}/#{c.id}.m3u")
  s = crossfade(duration=4., s)                       # CROSS-STREAM: every channel crossfades
  s = mksafe(s)                                       # silence instead of dropping the mount
  output.icecast(%mp3(bitrate=192, samplerate=44100, stereo=true),
                 host=host, port=port, password=pw, mount="/#{c.id}",
                 name=c.title, description=c.description, genre="CROSS-STREAM",
                 s)
end

if list.length(channels) == 0 then
  log.severe(label="xs", "channels.json lists no channels: nothing on air")
  output.dummy(blank())                               # stay up; restart after adding channels
end
list.iter(on_air, channels)
