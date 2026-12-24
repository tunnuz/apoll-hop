# Apoll-hop

**[Listen at tunnuz.github.io/apoll-hop](https://tunnuz.github.io/apoll-hop/)**

![A pixel-art capsule cabin with two radio-loop screens and stars through the window](social.png)

A focus page: real Apollo 13 and Apollo 17 mission radio chatter over an
endless lo-fi jazz-hop beat that is generated live in your browser, from inside
a pixel-art capsule drifting through space. About 18 hours of transmissions
(548 of them), with quiet beat-only gaps in between.

Press play (or Space). Change the beat with the buttons beside it, the
previous/next media keys, or by tapping the old radio on the dash. Tap a loop screen to
listen to one comm loop and tap again for both, or switch with the left and right arrows
(or A/D, J/K). "Take the tour" in About shows every control. The volume slider and
full-screen button are at the bottom right; the VOL knob on the console, the up and down
arrows, M (mute) and F (full screen) work too. Options has the voices/beat balance, the
auto-switching glove, astronaut sighs and the proximity alarm. If your system asks
for reduced motion, the cabin doesn't shake and the alarm starts switched off.

## Add your own beats and radio

Put audio files in `custom/beats/` and `custom/radio/` and the page picks them up: beats
become extra stations on the old radio, and radio files play as transmissions. See
[custom/README.md](custom/README.md) for names, credits, and hosting outside github.io.
The page code is MIT, but the compiled engine and the artwork are not licensed for reuse
(see [LICENSE](LICENSE)), so ask first if you want to publish a copy that includes them.

Got royalty-free beats you'd be keen to add to the original? Write to
[apollhop.yoyo382@passinbox.com](mailto:apollhop.yoyo382@passinbox.com?subject=Beats%20for%20Apoll-hop).

## What's in this repository

Only the built site, served by GitHub Pages:

- `index.html`, `main.js`, `style.css`, `beat-worklet.js`: the page
- `engine.wasm`: the beat engine, run in an AudioWorklet
- `visuals.wasm`: the pixel-art renderer
- `assets/apollo/loops/`: the Apollo transmissions, listed in `loops.json`
- `custom/`: your own beats and radio
- `icons/`, `social.png`: icons and the link-preview image

## Credits and licences

- **Made with AI:** the code, the beat engine and the artwork were made with
  [Claude](https://claude.ai/), Anthropic's AI model. The Apollo recordings are real.
- **Apollo audio:** NASA, digitized by the Houston Audio Control Room at NASA
  Johnson Space Center and hosted by the Internet Archive. Public domain; sources
  in [assets/apollo/CREDITS.md](assets/apollo/CREDITS.md). Use does not imply
  NASA endorsement.
- **Page code** (HTML, JS, CSS): MIT.
- **Compiled engine, visuals and artwork:** all rights reserved.

See [LICENSE](LICENSE) for the details. Inspired by
[Apollo in Real Time](https://apolloinrealtime.org/).
