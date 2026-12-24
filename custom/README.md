# Your own beats and radio

Put audio files (mp3, m4a, ogg, opus, wav, flac) in these folders:

- `custom/beats/`: each file becomes one more station on the old radio
- `custom/radio/`: each file is played as a radio transmission, mixed in with the Apollo ones

In a copy served from `<name>.github.io`, that is all: the page asks GitHub what is in
the folders of the repository's default branch, and names each beat after its file.

Anywhere else (your own domain, a local server, or the original Apoll-hop site), list the
files in `custom/playlist.json`. A list there is always used instead of asking GitHub, and
it can carry nicer names and credits:

```json
{
  "builtInBeats": true,
  "builtInRadio": true,
  "beats": [
    "rainy-day.mp3",
    { "file": "night bus.mp3", "title": "Night bus", "by": "Someone, CC BY 4.0" }
  ],
  "radio": []
}
```

Set `builtInBeats` or `builtInRadio` to `false` to hear only your own.

Keep beats to a few minutes each: a whole file is decoded into memory before it plays.
Only add recordings you have the right to share. Credits appear in the page's Credits.
