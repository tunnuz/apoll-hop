// The release time in Unix seconds, bumped on each release so browsers fetch fresh
// files. The welcome dialog shows it as the version, and opens once for each new one.
const BUILD = "1798109557";
// Apoll-hop: wires the Rust beat engine, the Apollo chatter and the Rust visuals together.

const BEAT_GAIN = 0.5; // the beat sits under the voices
const MASTER_GAIN = 1.8; // overall level, before the limiter
const CHATTER_GAIN = 1.0;
const GAP_MIN = 15; // seconds of beat-only quiet between transmissions
const GAP_MAX = 60;
const VIS_MIN = 216; // internal render size of the shorter screen side
const TALK_THRESHOLD = 0.1;
const OVERLAP_SECONDS = 2.5; // how long both loops may talk before the astronaut steps in
const HAND_SECONDS = 1.6; // the astronaut's own switch
const REACH_SECONDS = 1.1; // the same hand following your clicks and keys
// The beats on the radio dial, in the order of STYLES in engine/src/music.rs.
const STYLES = ["Boom-bap keys", "Late-night piano trio", "Dusty guitar", "Vibes and flute", "Smoky horn", "Chillhop bounce", "Rainy minor keys", "Dorian keys",
  "Bossa nova", "Jazz waltz", "Walking swing", "Dub echoes", "Kalimba and congas", "Slow tape synths", "Harp and strings", "Drifting, no drums"];
const TUNE_SECONDS = 0.6; // the engine's burst of static, as in engine/src/lib.rs

const $ = (id) => document.getElementById(id);
const body = document.body;
const playBtn = $("play");
const nowEl = $("now");

// ---------------------------------------------------------------------------
// Options (remembered between visits)
// ---------------------------------------------------------------------------
const OPTIONS_KEY = "apollhop.options";
function loadOptions() {
  try {
    const saved = localStorage.getItem(OPTIONS_KEY) ?? localStorage.getItem("oddTune.options"); // the prototype's key
    return JSON.parse(saved || "{}");
  } catch { return {}; }
}
function saveOptions() {
  try { localStorage.setItem(OPTIONS_KEY, JSON.stringify(options)); } catch {}
}
// People who ask their system for less motion get no shake and a steady beacon,
// and the proximity alarm starts switched off for them.
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const options = Object.assign({ autoSwitch: true, sighs: true, alarm: !reducedMotion.matches, balance: 0.5, volume: 1, muted: false }, loadOptions());
for (const key of ["autoSwitch", "sighs", "alarm"]) {
  const box = $("opt-" + key);
  box.checked = options[key];
  box.addEventListener("change", () => {
    options[key] = box.checked;
    saveOptions();
    if (key === "autoSwitch" && !box.checked && ctx && sel !== 0 && !manual) requestSwitch(0);
    if (key === "alarm") applyVisualOptions();
  });
}
reducedMotion.addEventListener?.("change", () => applyVisualOptions());
function applyVisualOptions() {
  if (vz && vz.vz_options) vz.vz_options(scene, options.alarm ? 1 : 0, reducedMotion.matches ? 1 : 0);
}

// Voices / beat balance: 0 is all beat, 1 is all voices, 0.5 is the default mix.
const balanceEl = $("opt-balance");
balanceEl.value = options.balance;
balanceEl.addEventListener("input", () => {
  options.balance = Number(balanceEl.value);
  applyBalance();
  saveOptions();
});
let beatGain, radio;
function applyBalance() {
  if (!ctx) return;
  const b = options.balance;
  // Each side keeps its full level up to the middle and fades out towards its end.
  const voices = Math.min(1, b * 2);
  const beat = Math.min(1, (1 - b) * 2);
  const t = ctx.currentTime;
  radio.gain.setTargetAtTime(CHATTER_GAIN * voices, t, 0.05);
  beatGain.gain.setTargetAtTime(BEAT_GAIN * beat, t, 0.05);
}

// Overall volume. It sits after the limiter, so turning it down keeps the mix as it is.
const volumeEl = $("volume");
const muteBtn = $("mute");
let volumeGain;
function applyVolume() {
  const silent = options.muted || options.volume === 0;
  volumeEl.value = options.muted ? 0 : options.volume;
  body.classList.toggle("muted", silent);
  muteBtn.setAttribute("aria-label", silent ? "Unmute" : "Mute");
  muteBtn.title = silent ? "Unmute (M)" : "Mute (M)";
  // Squared, because ears hear loudness on a curve.
  if (volumeGain) volumeGain.gain.setTargetAtTime(silent ? 0 : options.volume ** 2, ctx.currentTime, 0.03);
}
function setVolume(v) {
  options.volume = Math.max(0, Math.min(1, Math.round(v * 20) / 20));
  options.muted = false;
  reachFor(VOLUME_KNOB);
  applyVolume();
  saveOptions();
}
function toggleMute() {
  if (options.volume === 0) options.volume = 0.5; // unmuting from zero has to be audible
  else options.muted = !options.muted;
  reachFor(VOLUME_KNOB);
  applyVolume();
  saveOptions();
}
volumeEl.addEventListener("input", () => { setVolume(Number(volumeEl.value)); wake(); });
volumeEl.addEventListener("pointerup", () => volumeEl.blur()); // give the arrow keys back to the page
muteBtn.addEventListener("click", toggleMute);
applyVolume();

// Full screen. The button stays hidden where the browser can't do it (most iPhones).
// Older Safari only has the webkit-prefixed names.
const root = document.documentElement;
const fullscreenBtn = $("fullscreen");
const enterFullscreen = root.requestFullscreen || root.webkitRequestFullscreen;
const exitFullscreen = document.exitFullscreen || document.webkitExitFullscreen;
const canFullscreen = Boolean(enterFullscreen && (document.fullscreenEnabled || document.webkitFullscreenEnabled));
const isFullscreen = () => Boolean(document.fullscreenElement || document.webkitFullscreenElement);
async function toggleFullscreen() {
  if (!canFullscreen) return;
  try {
    await (isFullscreen() ? exitFullscreen.call(document) : enterFullscreen.call(root));
  } catch (err) { console.warn("full screen refused", err); }
}
function showFullscreen() {
  const on = isFullscreen();
  body.classList.toggle("fullscreen", on);
  fullscreenBtn.setAttribute("aria-label", on ? "Exit full screen" : "Full screen");
  fullscreenBtn.title = on ? "Exit full screen (F)" : "Full screen (F)";
}
fullscreenBtn.hidden = !canFullscreen;
fullscreenBtn.addEventListener("click", toggleFullscreen);
document.addEventListener("fullscreenchange", showFullscreen);
document.addEventListener("webkitfullscreenchange", showFullscreen);

// ---------------------------------------------------------------------------
// Visuals (Rust → WASM, software rendered into a small canvas)
// ---------------------------------------------------------------------------
const canvas = $("sky");
const g = canvas.getContext("2d", { alpha: false });
let vz, scene, image, vw = 0, vh = 0;
const beatInfo = { level: 0, pulse: 0, bar: -1 };
let kickPeak = 0; // the strongest kick since the last drawn frame

async function initVisuals() {
  const { instance } = await WebAssembly.instantiateStreaming(fetch(`visuals.wasm?v=${BUILD}`), {});
  vz = instance.exports;
  scene = vz.vz_new((Math.random() * 2 ** 32) >>> 0);
  applyVisualOptions();
  resize();
  addEventListener("resize", resize);
  requestAnimationFrame(draw);
}

function resize() {
  const aspect = innerWidth / innerHeight;
  if (aspect >= 1) { vh = VIS_MIN; vw = Math.round(VIS_MIN * aspect); }
  else { vw = VIS_MIN; vh = Math.round(VIS_MIN / aspect); }
  vw = Math.min(1024, vw); vh = Math.min(1024, vh);
  canvas.width = vw;
  canvas.height = vh;
  vz.vz_resize(scene, vw, vh);
  image = new ImageData(vw, vh);
}

const timeBuf = new Float32Array(2048);
function readLoop(an, ptr) {
  const wave = new Float32Array(vz.memory.buffer, ptr, 128);
  if (!an || !current) { wave.fill(0); return 0; }
  an.getFloatTimeDomainData(timeBuf);
  for (let i = 0; i < 128; i++) {
    let pk = 0; // peak of each slice keeps the line lively at low res
    for (let j = i * 16; j < i * 16 + 16; j++) if (Math.abs(timeBuf[j]) > Math.abs(pk)) pk = timeBuf[j];
    wave[i] = Math.max(-1, Math.min(1, pk * 5));
  }
  let sum = 0;
  for (let i = 0; i < timeBuf.length; i += 4) sum += timeBuf[i] * timeBuf[i];
  return Math.min(1, Math.sqrt(sum / (timeBuf.length / 4)) * 6);
}

let lastT = performance.now(), acc = 0;
function draw(now) {
  requestAnimationFrame(draw);
  const dt = Math.min(0.1, (now - lastT) / 1000);
  lastT = now;
  acc += dt;
  if (acc < 1 / 30) return; // 30 fps is plenty for this
  const step = acc;
  acc = 0;
  const playing = ctx && ctx.state === "running";
  const ta = readLoop(anA, vz.vz_wave(scene));
  const tb = readLoop(anB, vz.vz_wave2(scene));
  levels = [ta, tb];
  moveHand();
  // The lever and the volume knob wait for the fingers, though the sound has already changed.
  const waiting = (at) => hand.active && !hand.auto && hand.at === at && hand.progress < HAND_THERE;
  if (!waiting(LEVER)) hand.shownSel = sel;
  if (!waiting(VOLUME_KNOB) || turning) hand.shownVolume = options.muted ? 0 : options.volume;
  vz.vz_volume(scene, hand.shownVolume);
  vz.vz_reach(scene, hand.at);
  vz.vz_state(scene, ta, tb, hand.shownSel, hand.active ? hand.progress : -1);
  if (vz.vz_music) vz.vz_music(scene, playing ? beatInfo.bar : -1);
  readSong(playing);
  vz.vz_radio(scene, station, stations.length, playing ? 1 : 0, now < tuningUntil ? 1 : 0);
  vz.vz_frame(scene, now / 1000, step, playing ? beatInfo.level * 3 : 0, playing ? Math.max(kickPeak, beatInfo.pulse) : 0);
  kickPeak = 0;
  if (vz.vz_alarm(scene) > 0.5) {
    if (playing && options.alarm && now - lastKlaxon > 700) { lastKlaxon = now; klaxon(); }
  }
  image.data.set(new Uint8Array(vz.memory.buffer, vz.vz_pixels(scene), vw * vh * 4));
  g.putImageData(image, 0, 0);
}

// ---------------------------------------------------------------------------
// Audio
// ---------------------------------------------------------------------------
let ctx, master, chatterIn, chatterSrc, gainA, gainB, anA, anB;
let chunks = [], queue = [], current = null, nextAt = 0, lastFile = null;
let levels = [0, 0];
let sel = 0; // 0 both loops open, 1 loop A only, 2 loop B only
let outEl = null; // iOS: the element that carries the mix
let keysEl = null; // elsewhere: a silent element, so the media keys reach the page
let route = null; // which file channel feeds which loop
let manual = false; // true while the listener has picked a loop themselves
// The right glove. `at` is what it reaches for: the lever, a knob on the wireless or the volume knob.
const LEVER = 0, TUNING_KNOB = 1, RADIO_SWITCH = 2, VOLUME_KNOB = 3;
const HAND_THERE = 0.35, HAND_LEAVES = 0.6; // parts of the reach, as in render_glove
const hand = { active: false, progress: 0, at: LEVER, auto: false, target: 0, applied: false, shownSel: 0, shownVolume: 0, last: 0 };
const talkStart = [null, null]; // when each loop's current spell of talking began
const lastHeard = [0, 0];
let overlapSince = null, nextSighAt = 0;
// Crosstalk: now and then a second loop keys up while the first is talking.
let cross = null, crossAt = null, curOnB = false;
const engineBytes = fetch(`engine.wasm?v=${BUILD}`).then((r) => r.arrayBuffer());
const manifest = fetch("assets/apollo/loops.json").then((r) => r.json());

// Ten seconds of silence as a WAV file (shorter sounds don't count as media).
function silentTrack() {
  const rate = 8000, n = rate * 10;
  const v = new DataView(new ArrayBuffer(44 + n));
  const text = (at, s) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  text(0, "RIFF"); v.setUint32(4, 36 + n, true); text(8, "WAVEfmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  text(36, "data"); v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);
  return URL.createObjectURL(new Blob([v], { type: "audio/wav" }));
}

async function startAudio() {
  // Let iOS play through the silent switch, like a music app.
  if (navigator.audioSession) navigator.audioSession.type = "playback";
  ctx = new AudioContext({ latencyHint: "playback" });
  master = ctx.createGain();
  // Everything is mixed into master, lifted, then caught by a gentle limiter.
  const boost = ctx.createGain();
  boost.gain.value = MASTER_GAIN;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -9;
  limiter.knee.value = 6;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.25;
  volumeGain = ctx.createGain();
  volumeGain.gain.value = 0; // applyVolume() fades it up
  master.connect(boost).connect(limiter).connect(volumeGain);
  applyVolume();
  // On iPhone and iPad, play the whole mix through an ordinary audio element:
  // iOS treats that like a music track and keeps it going with the screen locked.
  const iOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (iOS && ctx.createMediaStreamDestination) {
    const dest = ctx.createMediaStreamDestination();
    volumeGain.connect(dest);
    outEl = new Audio();
    outEl.playsInline = true;
    outEl.srcObject = dest.stream;
    const fallBack = () => {
      if (!outEl) return;
      volumeGain.disconnect();
      volumeGain.connect(ctx.destination);
      outEl.pause();
      outEl = null;
    };
    outEl.play().catch(fallBack);
    // If iOS stops the element while we are meant to be playing, go straight to the speakers.
    outEl.addEventListener("pause", () => { if (body.classList.contains("playing")) fallBack(); });
  } else {
    volumeGain.connect(ctx.destination);
    // Browsers hand the media keys only to pages with a playing media element, so keep a silent one going.
    keysEl = new Audio(silentTrack());
    keysEl.loop = true;
    keysEl.play().catch(() => {});
  }

  await customReady;

  // Beat: the Rust engine inside an AudioWorklet, seeded fresh every session.
  await ctx.audioWorklet.addModule(`beat-worklet.js?v=${BUILD}`);
  beatNode = new AudioWorkletNode(ctx, "odd-tune", {
    numberOfInputs: 0,
    outputChannelCount: [2],
    processorOptions: { wasm: await engineBytes, seed: (Math.random() * 2 ** 32) >>> 0, station: stations[station].style ?? 0 },
  });
  beatNode.port.onmessage = (e) => {
    // The engine reports a beat as it renders it; it is heard a little later.
    const delay = Math.min(0.5, (ctx.baseLatency || 0) + (ctx.outputLatency || 0));
    setTimeout(() => {
      if (stations[station].file) return; // the song has its own meter
      beatInfo.level = e.data.level;
      beatInfo.pulse = e.data.pulse;
      beatInfo.bar = e.data.bar;
      kickPeak = Math.max(kickPeak, e.data.pulse);
      // A track ended and the engine picked the next one itself.
      const now = stations[station];
      if (now.style === undefined || e.data.station === now.style || performance.now() < tuningUntil) return;
      // Recorded beats take their turn too, instead of the engine's own pick.
      if (stations.some((s) => s.file) && Math.random() < stations.filter((s) => s.file).length / stations.length) return playAnother();
      station = stations.findIndex((s) => s.style === e.data.station);
      showStation();
      showNow();
    }, delay * 1000);
  };
  beatGain = ctx.createGain();
  beatGain.gain.value = BEAT_GAIN;
  // Recorded beats share the beat's volume; a low-passed tap finds their kicks.
  engineGain = ctx.createGain();
  songGain = ctx.createGain();
  songMeter = ctx.createAnalyser();
  songMeter.fftSize = 2048;
  const lows = ctx.createBiquadFilter();
  lows.type = "lowpass";
  lows.frequency.value = 120;
  songGain.connect(lows).connect(songMeter);
  songGain.connect(beatGain);
  beatNode.connect(engineGain).connect(beatGain).connect(master);
  if (stations[station].file) {
    engineGain.gain.value = 0;
    beatNode.port.postMessage({ hold: true });
    playSong(stations[station], 0);
  }

  // Chatter: a two-loop file carries loop A on the left and loop B on the right.
  // Most tapes hold a single loop; each of those transmissions comes in on A or B.
  // Each transmission is decoded and played as a buffer inside the audio graph,
  // so there is no second media player for iOS to pause.
  const split = ctx.createChannelSplitter(2);
  chatterIn = split;
  radio = ctx.createGain();
  radio.gain.value = CHATTER_GAIN;
  radio.connect(master);
  gainA = ctx.createGain();
  gainB = ctx.createGain();
  anA = ctx.createAnalyser();
  anB = ctx.createAnalyser();
  anA.fftSize = anB.fftSize = 2048;
  route = { lToA: ctx.createGain(), lToB: ctx.createGain(), rToB: ctx.createGain() };
  split.connect(route.lToA, 0).connect(anA);
  split.connect(route.lToB, 0).connect(anB);
  split.connect(route.rToB, 1).connect(anB);
  anA.connect(gainA).connect(radio);
  anB.connect(gainB).connect(radio);

  applyBalance();
  chunks = customConfig.builtInRadio === false && customRadio.length ? customRadio : [...(await manifest).chunks, ...customRadio];
  nextAt = ctx.currentTime + 4; // a few bars of beat before the first voice
  nextSighAt = ctx.currentTime + 60 + Math.random() * 90; // the first one comes fairly soon
  setInterval(tick, 100);
  showNow();
}

// The radio dial: which beat is playing. Works before play too, and then sets where it starts.
// Each station is one of the engine's styles, or a recording from custom/beats/.
let beatNode, engineGain, songGain, songMeter;
let stations = STYLES.map((title, style) => ({ title, style }));
let station = Math.floor(Math.random() * stations.length);
let stationPicked = false; // true once the listener has turned the dial
let tuningUntil = 0, holdTimer = null, song = null, songRequest = 0;
function changeBeat(step) {
  stationPicked = true;
  goToStation((station + step + stations.length) % stations.length);
  reachFor(TUNING_KNOB);
  wake();
}
function goToStation(i) {
  station = i;
  tuningUntil = performance.now() + 900; // the static, plus the trip to the speakers
  if (beatNode) tuneIn(stations[station]);
  showStation();
  showNow();
}
function tuneIn(to) {
  stopSong();
  clearTimeout(holdTimer);
  const t = ctx.currentTime;
  engineGain.gain.cancelScheduledValues(t);
  engineGain.gain.setValueAtTime(engineGain.gain.value, t);
  engineGain.gain.linearRampToValueAtTime(1, t + 0.08);
  // The engine makes the static either way. For a recording it then goes quiet.
  beatNode.port.postMessage({ hold: false, tune: to.style ?? 0 });
  if (to.file) {
    engineGain.gain.setValueAtTime(1, t + TUNE_SECONDS - 0.08);
    engineGain.gain.linearRampToValueAtTime(0, t + TUNE_SECONDS - 0.02);
    holdTimer = setTimeout(() => beatNode.port.postMessage({ hold: true }), 1500);
    playSong(to, t + TUNE_SECONDS);
  }
}
async function playSong(to, at) {
  const request = ++songRequest;
  Object.assign(beatInfo, { level: 0, pulse: 0, bar: -1 });
  try {
    const r = await fetch(to.file);
    if (!r.ok) throw new Error(`${r.status} ${to.file}`);
    const buf = await ctx.decodeAudioData(await r.arrayBuffer());
    if (request !== songRequest) return; // the dial has moved on
    song = ctx.createBufferSource();
    song.buffer = buf;
    song.connect(songGain);
    song.onended = playAnother;
    song.start(Math.max(at, ctx.currentTime));
  } catch (err) {
    console.warn("can't play this beat", err);
    if (request !== songRequest) return;
    // Take it off the dial; if nothing is left, bring the built-in beats back.
    stations = stations.filter((s) => s !== to);
    if (!stations.length) stations = STYLES.map((title, style) => ({ title, style }));
    goToStation(station % stations.length);
  }
}
function stopSong() {
  songRequest++;
  if (!song) return;
  song.onended = null;
  song.stop();
  song.disconnect();
  song = null;
}
function playAnother() {
  if (stations.length < 2) return goToStation(0);
  goToStation((station + 1 + Math.floor(Math.random() * (stations.length - 1))) % stations.length);
}
// Follow a recording's level and kicks: a jump in the low end over its recent average.
const lowBuf = new Float32Array(2048);
let lowAvg = 0;
function readSong(playing) {
  if (!song || !playing) return;
  songMeter.getFloatTimeDomainData(lowBuf);
  let sum = 0;
  for (let i = 1024; i < 2048; i++) sum += lowBuf[i] * lowBuf[i]; // the newest 20 ms or so
  const low = Math.sqrt(sum / 1024);
  beatInfo.pulse = low > 0.01 ? Math.max(0, Math.min(1, (low / Math.max(lowAvg, 0.005) - 1) * 0.9)) : 0;
  beatInfo.level = Math.min(0.3, low);
  lowAvg += (low - lowAvg) * 0.04;
}
function showStation() {
  $("station").textContent = stations[station].title;
}

// ---------------------------------------------------------------------------
// Your own beats and radio: files in custom/ (see custom/README.md)
// ---------------------------------------------------------------------------
const AUDIO_FILE = /\.(mp3|m4a|aac|ogg|opus|wav|flac)$/i;
let customConfig = {}, customRadio = [], customBeats = [];
const customReady = Promise.race([loadCustom(), new Promise((r) => setTimeout(r, 4000))]);
async function loadCustom() {
  try {
    const r = await fetch("custom/playlist.json", { cache: "no-cache" });
    if (r.ok) customConfig = await r.json();
  } catch (err) { console.warn("custom/playlist.json could not be read", err); }
  const [beats, radioFiles] = await Promise.all(["beats", "radio"].map(async (kind) => {
    const listed = customConfig[kind];
    const items = Array.isArray(listed) && listed.length ? listed : await listOnGitHub(kind);
    return items
      .map((it) => (typeof it === "string" ? { file: it } : it))
      .filter((it) => it && AUDIO_FILE.test(it.file))
      .map((it) => ({
        file: `custom/${kind}/${it.file.split("/").map(encodeURIComponent).join("/")}`,
        title: it.title || it.file.replace(AUDIO_FILE, "").replace(/.*\//, "").replace(/[-_]+/g, " "),
        by: it.by,
      }));
  }));
  customBeats = beats;
  customRadio = radioFiles.map((f) => ({ ...f, mission: f.by || "Radio", loops: 1 }));
  if (beatNode || !beats.length) return; // too late to change the dial, or nothing to add
  const before = stations[station];
  stations = [...(customConfig.builtInBeats === false ? [] : stations), ...beats];
  station = stationPicked ? Math.max(0, stations.indexOf(before)) : Math.floor(Math.random() * stations.length);
  showStation();
}
// GitHub Pages can't list a folder, but GitHub's API can. Forks on github.io use it so that
// dropping files in is enough; the original site doesn't, and lists its files in playlist.json.
async function listOnGitHub(kind) {
  const owner = /^([^.]+)\.github\.io$/.exec(location.hostname)?.[1];
  if (!owner || owner === "tunnuz") return [];
  const repo = location.pathname.split("/")[1] || `${owner}.github.io`;
  try {
    const r = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/custom/${kind}`);
    if (!r.ok) return [];
    return (await r.json()).filter((f) => f.type === "file").map((f) => f.name);
  } catch { return []; }
}

$("prev").addEventListener("click", () => changeBeat(-1));
$("next").addEventListener("click", () => changeBeat(1));
showStation();

function shuffled(xs) {
  const a = xs.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Quindar tones: the short beeps that keyed Apollo's transmitters.
function quindar(freq) {
  const o = ctx.createOscillator();
  const gn = ctx.createGain();
  o.frequency.value = freq;
  const t = ctx.currentTime;
  gn.gain.setValueAtTime(0, t);
  gn.gain.linearRampToValueAtTime(0.035, t + 0.01);
  gn.gain.setValueAtTime(0.035, t + 0.24);
  gn.gain.linearRampToValueAtTime(0, t + 0.25);
  o.connect(gn).connect(master);
  o.start(t);
  o.stop(t + 0.26);
}

// The click of the loop selector.
function click() {
  const buf = ctx.createBuffer(1, 800, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / 60);
  const s = ctx.createBufferSource();
  const gn = ctx.createGain();
  gn.gain.value = 0.25;
  s.buffer = buf;
  s.connect(gn).connect(master);
  s.start();
}

// Proximity alarm: a two-tone beep, repeated while a big planet is close.
let lastKlaxon = 0;
function klaxon() {
  const t0 = ctx.currentTime + 0.01;
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 2600;
  const gn = ctx.createGain();
  gn.gain.value = 0;
  lp.connect(gn).connect(master);
  const o = ctx.createOscillator();
  o.type = "square";
  o.frequency.setValueAtTime(880, t0);
  o.frequency.setValueAtTime(660, t0 + 0.22);
  gn.gain.setValueAtTime(0, t0);
  gn.gain.linearRampToValueAtTime(0.16, t0 + 0.01);
  gn.gain.setValueAtTime(0.16, t0 + 0.42);
  gn.gain.linearRampToValueAtTime(0, t0 + 0.46);
  o.connect(lp);
  o.start(t0);
  o.stop(t0 + 0.5);
}

// A weary sigh from you, the astronaut: dry and close, in the cabin, not over the radio.
function sigh() {
  const t = ctx.currentTime + 0.05;
  const len = 2.4;
  const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * len), ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const noise = ctx.createBufferSource();
  noise.buffer = buf;
  const f1 = ctx.createBiquadFilter();
  f1.type = "bandpass";
  f1.Q.value = 1.4;
  f1.frequency.setValueAtTime(1100, t);
  f1.frequency.linearRampToValueAtTime(700, t + 0.5);
  f1.frequency.exponentialRampToValueAtTime(380, t + len);
  const breath = ctx.createGain();
  breath.gain.setValueAtTime(0, t);
  breath.gain.linearRampToValueAtTime(0.18, t + 0.3); // inhale
  breath.gain.linearRampToValueAtTime(0.03, t + 0.5);
  breath.gain.linearRampToValueAtTime(0.5, t + 0.65); // the long exhale
  breath.gain.exponentialRampToValueAtTime(0.001, t + len);
  // A little voiced "hmm" under the exhale.
  const voice = ctx.createOscillator();
  voice.type = "sawtooth";
  voice.frequency.setValueAtTime(150, t + 0.55);
  voice.frequency.exponentialRampToValueAtTime(95, t + 1.9);
  const vf = ctx.createBiquadFilter();
  vf.type = "lowpass";
  vf.frequency.value = 600;
  const vg = ctx.createGain();
  vg.gain.setValueAtTime(0, t);
  vg.gain.setValueAtTime(0, t + 0.55);
  vg.gain.linearRampToValueAtTime(0.06, t + 0.75);
  vg.gain.exponentialRampToValueAtTime(0.001, t + 2.0);
  // Full-range and dry: just trim the rumble and the fizz.
  const band = ctx.createBiquadFilter();
  band.type = "highpass";
  band.frequency.value = 90;
  const soft = ctx.createBiquadFilter();
  soft.type = "lowpass";
  soft.frequency.value = 5000;
  band.connect(soft);
  const out = ctx.createGain();
  out.gain.value = 0.9;
  noise.connect(f1).connect(breath).connect(band);
  voice.connect(vf).connect(vg).connect(band);
  soft.connect(out).connect(master);
  noise.start(t);
  noise.stop(t + len);
  voice.start(t + 0.5);
  voice.stop(t + 2.1);
}

function maybeSigh(chance) {
  if (options.sighs && Math.random() < chance) {
    setTimeout(() => { if (ctx.state === "running") sigh(); }, 900 + Math.random() * 1500);
  }
}

// Another flight loop keys up over the current one for a little while.
function startCross(dest) {
  const pool = chunks.filter((c) => c.loops === 1 && c !== current);
  if (!pool.length) return;
  const pick = pool[Math.floor(Math.random() * pool.length)];
  const owner = current;
  cross = { pending: true };
  fetch(pick.file)
    .then((r) => r.arrayBuffer())
    .then((bytes) => ctx.decodeAudioData(bytes))
    .then((buf) => {
      if (current !== owner || !cross || !cross.pending) { cross = null; return; }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain();
      const t = ctx.currentTime + 0.3;
      const len = Math.min(buf.duration - 1, 12 + Math.random() * 16);
      const off = Math.random() * Math.max(0, buf.duration - len - 1);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(1, t + 0.15);
      g.gain.setValueAtTime(1, t + len - 0.5);
      g.gain.linearRampToValueAtTime(0, t + len);
      src.connect(g).connect(dest);
      src.start(t, off, len);
      quindar(2525);
      src.onended = () => { if (cross && cross.src === src) { cross = null; if (current) quindar(2475); } };
      cross = { src, g };
    })
    .catch(() => { cross = null; });
}

function stopCross() {
  if (!cross) return;
  if (cross.src) {
    const t = ctx.currentTime;
    cross.g.gain.cancelScheduledValues(t);
    cross.g.gain.setTargetAtTime(0, t, 0.1);
    cross.src.stop(t + 0.5);
  }
  cross = null;
}

function requestSwitch(target) {
  if (hand.active || target === sel) return;
  Object.assign(hand, { active: true, progress: 0, at: LEVER, auto: true, target, applied: false, last: performance.now() });
}

// The hand goes to whatever control was just used. The control itself works at once.
function reachFor(at) {
  let p = 0;
  if (hand.active) {
    // Already out: stay there, or turn back from the same distance.
    p = hand.progress <= HAND_THERE ? hand.progress
      : hand.progress < HAND_LEAVES ? HAND_THERE
      : HAND_THERE * (1 - (hand.progress - HAND_LEAVES) / (1 - HAND_LEAVES));
  }
  Object.assign(hand, { active: true, progress: p, at, auto: false, last: performance.now() });
}

// Runs on every drawn frame, and from tick() so a background tab still switches.
function moveHand() {
  if (!hand.active) return;
  const now = performance.now();
  const dt = (now - hand.last) / 1000;
  hand.last = now;
  if (hand.auto && ctx.state !== "running") return; // paused mid-reach
  hand.progress += dt / (hand.auto ? HAND_SECONDS : REACH_SECONDS);
  // The astronaut's own switch flips partway through the reach.
  if (hand.auto && !hand.applied && hand.progress >= 0.45) {
    hand.applied = true;
    sel = hand.target;
    applySelection();
    click();
    if (sel !== 0) maybeSigh(0.35);
  }
  if (hand.progress >= 1) hand.active = false;
}

// The listener's own hand on the selector: instant, and it sticks until they go back to both.
function chooseLoop(target) {
  if (!ctx) return;
  if (hand.auto) hand.active = false;
  manual = target !== 0;
  if (target === sel) return;
  reachFor(LEVER);
  sel = target;
  applySelection();
  click();
}

// Left and right, in the order the lever sits: A, both, B, and round again.
function stepLoop(step) {
  const order = [1, 0, 2];
  chooseLoop(order[(order.indexOf(sel) + step + 3) % 3]);
}

canvas.addEventListener("click", (e) => {
  if (!vz) return;
  const r = canvas.getBoundingClientRect();
  const hit = vz.vz_hit(scene, (e.clientX - r.left) / r.width * vw, (e.clientY - r.top) / r.height * vh);
  if (hit === 1 || hit === 2) chooseLoop(sel === hit ? 0 : hit);
  else if (hit === 3) chooseLoop((sel + 1) % 3);
  else if (hit === 4) changeBeat(1);
});
// Drag the volume knob round, or tap where its pointer should go.
let turning = false;
function turnKnob(e) {
  const r = inCabin(5)();
  const a = Math.atan2(e.clientX - (r.left + r.right) / 2, (r.top + r.bottom) / 2 - e.clientY); // 0 is straight up
  const v = Math.max(0, Math.min(1, (a / 2.3 + 1) / 2)); // KNOB_SWEEP in visuals/src/lib.rs
  // The gap at the bottom isn't a way round from silent to full.
  if (turning && Math.abs(v - options.volume) > 0.6) return;
  setVolume(v);
}
canvas.addEventListener("pointerdown", (e) => {
  if (!vz) return;
  const r = canvas.getBoundingClientRect();
  if (vz.vz_hit(scene, (e.clientX - r.left) / r.width * vw, (e.clientY - r.top) / r.height * vh) !== 5) return;
  canvas.setPointerCapture(e.pointerId);
  turnKnob(e);
  turning = true;
});
for (const ev of ["pointerup", "pointercancel"]) canvas.addEventListener(ev, () => { turning = false; });
canvas.addEventListener("pointermove", (e) => {
  if (!vz) return;
  if (turning) { turnKnob(e); wake(); return; }
  const r = canvas.getBoundingClientRect();
  const hit = vz.vz_hit(scene, (e.clientX - r.left) / r.width * vw, (e.clientY - r.top) / r.height * vh);
  canvas.style.cursor = hit >= 4 || (hit && ctx) ? "pointer" : "";
});

function applySelection() {
  const t = ctx.currentTime;
  gainA.gain.setTargetAtTime(sel === 2 ? 0 : 1, t, 0.04);
  gainB.gain.setTargetAtTime(sel === 1 ? 0 : 1, t, 0.04);
}

function tick() {
  if (!ctx || ctx.state !== "running") return;
  const now = ctx.currentTime;

  moveHand();

  if (current) {
    if (crossAt !== null && now > crossAt && !cross) {
      crossAt = null;
      startCross(curOnB ? anA : anB);
    }
    // Track who is talking.
    for (let i = 0; i < 2; i++) {
      if (levels[i] > TALK_THRESHOLD) {
        lastHeard[i] = now;
        if (talkStart[i] === null) talkStart[i] = now;
      } else if (now - lastHeard[i] > 1.2) {
        talkStart[i] = null;
      }
    }
    const bothTalking = talkStart[0] !== null && talkStart[1] !== null && now - lastHeard[0] < 0.6 && now - lastHeard[1] < 0.6;
    if (manual) return;
    if (options.autoSwitch && sel === 0 && bothTalking) {
      if (overlapSince === null) overlapSince = now;
      if (now - overlapSince > OVERLAP_SECONDS) {
        requestSwitch(talkStart[0] <= talkStart[1] ? 1 : 2); // keep whoever was talking first
        overlapSince = null;
      }
    } else {
      overlapSince = null;
    }
    // Reopen both loops once the chosen one has gone quiet and the other has something to say.
    if (sel !== 0 && !hand.active) {
      const kept = sel - 1, held = 2 - sel;
      if (now - lastHeard[kept] > 2.5 && now - lastHeard[held] < 0.5) requestSwitch(0);
    }
    return;
  }

  // Between transmissions: reset the selector, sigh now and then, then start the next one.
  if (sel !== 0 && !manual) requestSwitch(0);
  if (now > nextSighAt) {
    if (options.sighs) sigh();
    nextSighAt = now + 150 + Math.random() * 270;
  }
  if (now < nextAt || hand.active || !chunks.length) return;
  if (!queue.length) {
    // Play every transmission once before reshuffling, never the same one twice in a row.
    queue = shuffled(chunks);
    const last = queue.length - 1;
    if (last > 0 && queue[last].file === lastFile) [queue[0], queue[last]] = [queue[last], queue[0]];
  }
  current = queue.pop();
  lastFile = current.file;
  talkStart[0] = talkStart[1] = null;
  const onB = current.loops === 1 && Math.random() < 0.5;
  curOnB = onB;
  crossAt = current.loops === 1 && Math.random() < 0.75 ? ctx.currentTime + 5 + Math.random() * 15 : null;
  const t = ctx.currentTime;
  route.lToA.gain.setValueAtTime(onB ? 0 : 1, t);
  route.lToB.gain.setValueAtTime(onB ? 1 : 0, t);
  route.rToB.gain.setValueAtTime(current.loops === 1 ? 0 : 1, t);
  quindar(2525);
  const playing = current;
  fetch(current.file)
    .then((r) => { if (!r.ok) throw new Error(`${r.status} ${current.file}`); return r.arrayBuffer(); })
    .then((bytes) => ctx.decodeAudioData(bytes))
    .then((buf) => {
      if (current !== playing) return;
      chatterSrc = ctx.createBufferSource();
      chatterSrc.buffer = buf;
      chatterSrc.connect(chatterIn);
      chatterSrc.onended = () => { if (current === playing) endTransmission(); };
      chatterSrc.start(ctx.currentTime + 0.3);
      showNow();
    })
    .catch(() => { if (current === playing) endTransmission(); });
}

function endTransmission() {
  if (!current) return;
  quindar(2475);
  current = null;
  crossAt = null;
  stopCross();
  nextAt = ctx.currentTime + GAP_MIN + Math.random() * (GAP_MAX - GAP_MIN);
  showNow();
}

function showNow() {
  if (!ctx) { nowEl.textContent = ""; return; }
  if (current) {
    nowEl.textContent = "";
    const dot = document.createElement("span");
    dot.className = "live";
    dot.textContent = "● ";
    nowEl.append(dot, `${current.mission} · ${current.title}`);
  } else {
    nowEl.textContent = "standing by";
  }
  if ("mediaSession" in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: current ? `${current.mission}: ${current.title}` : "Standing by",
      artist: `Apoll-hop · ${stations[station].title}`,
      artwork: [
        { src: "icons/icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" },
      ],
    });
  }
}

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------
async function toggle() {
  if (starting) return;
  reachFor(RADIO_SWITCH); // old sets switch on and off with it
  if (!ctx) {
    starting = true;
    body.classList.add("playing", "loading");
    nowEl.textContent = "tuning in…";
    try {
      await startAudio();
    } catch (err) {
      console.error(err);
      body.classList.remove("playing");
      nowEl.textContent = "sorry, this browser can't play the beat (it needs Web Audio worklets)";
      if (ctx) ctx.close().catch(() => {});
      if (keysEl) keysEl.pause();
      ctx = null;
      return;
    } finally {
      starting = false;
      body.classList.remove("loading");
    }
  } else if (ctx.state === "running") {
    await ctx.suspend();
    if (outEl) outEl.pause();
    if (keysEl) keysEl.pause();
    body.classList.remove("playing");
  } else {
    await ctx.resume();
    if (outEl) outEl.play().catch(() => {});
    if (keysEl) keysEl.play().catch(() => {});
    body.classList.add("playing");
  }
  const playing = body.classList.contains("playing");
  playBtn.setAttribute("aria-label", playing ? "Pause" : "Play");
  if ("mediaSession" in navigator) navigator.mediaSession.playbackState = playing ? "playing" : "paused";
}

let starting = false;
playBtn.addEventListener("click", toggle);
addEventListener("keydown", (e) => {
  if (document.querySelector("dialog[open]")) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return; // leave browser shortcuts such as Cmd+F alone
  if (e.code === "Space") {
    e.preventDefault();
    toggle();
  } else if (e.key === "1") chooseLoop(sel === 1 ? 0 : 1);
  else if (e.key === "2") chooseLoop(sel === 2 ? 0 : 2);
  else if (e.key === "0") chooseLoop(0);
  else if (e.target === volumeEl && e.key.startsWith("Arrow")) return; // the slider handles its own arrows
  else if (["ArrowLeft", "a", "A", "j", "J"].includes(e.key)) stepLoop(-1);
  else if (["ArrowRight", "d", "D", "k", "K"].includes(e.key)) stepLoop(1);
  else if ((e.key === "f" || e.key === "F") && !e.repeat) toggleFullscreen();
  else if ((e.key === "m" || e.key === "M") && !e.repeat) toggleMute();
  else if ((e.key === "ArrowUp" || e.key === "ArrowDown")) {
    e.preventDefault();
    setVolume((options.muted ? 0 : options.volume) + (e.key === "ArrowUp" ? 0.05 : -0.05));
  }
});
if ("mediaSession" in navigator) {
  navigator.mediaSession.setActionHandler("play", () => { if (!ctx || ctx.state !== "running") toggle(); });
  navigator.mediaSession.setActionHandler("previoustrack", () => changeBeat(-1));
  navigator.mediaSession.setActionHandler("nexttrack", () => changeBeat(1));
  navigator.mediaSession.setActionHandler("pause", () => { if (ctx && ctx.state === "running") toggle(); });
}

// Fade the controls when nobody is touching anything.
let idleTimer;
function wake() {
  body.classList.remove("idle");
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { if (!$("tour").open) body.classList.add("idle"); }, 3000);
}
["mousemove", "touchstart", "keydown"].forEach((ev) => addEventListener(ev, wake, { passive: true }));
wake();

// Credits and options dialogs.
$("credits-toggle").addEventListener("click", async () => {
  const list = $("credit-list");
  if (!list.childElementCount) {
    const { sources, chunks: all } = await manifest;
    const hours = all.reduce((a, c) => a + c.duration, 0) / 3600;
    $("credit-total").textContent = `${all.length} transmissions, about ${hours.toFixed(1)} hours, cut from these NASA tapes:`;
    for (const s of sources) {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = s.source;
      a.textContent = `${s.mission}: ${s.title}`;
      a.target = "_blank";
      a.rel = "noopener";
      li.append(a);
      list.append(li);
    }
  }
  const added = [...customBeats, ...customRadio];
  $("custom-credits").hidden = !added.length;
  $("custom-list").replaceChildren(...added.map((a) => {
    const li = document.createElement("li");
    li.textContent = a.by ? `${a.title}: ${a.by}` : a.title;
    return li;
  }));
  $("credits").showModal();
});
$("options-toggle").addEventListener("click", () => $("options").showModal());

// First visit, and first visit after each release: a short note on what this is. "Start listening" counts as the
// tap that browsers need before they allow sound.
const welcome = $("welcome");
$("version").textContent = `Version ${new Date(BUILD * 1000).toISOString().slice(0, 16).replace("T", " ").replaceAll("-", ".")}`;
let seenWelcome = false;
try { seenWelcome = localStorage.getItem("apollhop.welcomed") === BUILD; } catch {}
function openWelcome() {
  welcome.showModal();
  welcome.scrollTop = 0; // focusing the button can scroll a small screen past the text
}
if (!seenWelcome) {
  openWelcome();
}
welcome.addEventListener("close", () => {
  try { localStorage.setItem("apollhop.welcomed", BUILD); } catch {}
  if (welcome.returnValue === "play" && !ctx) toggle();
  if (welcome.returnValue === "tour") startTour();
  welcome.returnValue = "";
});
// The tour: each control circled in highlighter pen in turn, with a card beside it.
const tour = $("tour");
const onPage = (...ids) => () => bounds(ids.map((id) => $(id).getBoundingClientRect()));
const inCabin = (...ids) => () => {
  if (!vz) return null;
  const r = canvas.getBoundingClientRect();
  const at = (id, edge) => vz.vz_spot(scene, id, edge) * (edge % 2 ? r.height / vh : r.width / vw);
  return bounds(ids.map((id) => ({ left: at(id, 0), top: at(id, 1), right: at(id, 2), bottom: at(id, 3) })));
};
function bounds(rs) {
  return {
    left: Math.min(...rs.map((r) => r.left)), top: Math.min(...rs.map((r) => r.top)),
    right: Math.max(...rs.map((r) => r.right)), bottom: Math.max(...rs.map((r) => r.bottom)),
  };
}
const TOUR = [
  { title: "Play and pause", text: "This starts and stops everything. Space does the same.", where: onPage("play") },
  { title: "Change the beat", text: "Skip to the previous or next beat. The media keys do it too, in browsers that pass them on.", where: onPage("prev", "next") },
  { title: "The old radio", text: "Tap it to tune to the next beat. Its needle shows where you are on the dial, and its sound waves follow the rhythm.", where: inCabin(4) },
  { title: "Two radio loops", text: "Mission control talked on several loops at once. Tap a screen to hear only that loop, and tap it again for both.", where: inCabin(1, 2) },
  { title: "The loop lever", text: "It shows which loop you hear: A, both or B. Tap it, or use the left and right arrows, A and D, or J and K. When both loops talk at once, your own gloved hand may flip it for you.", where: inCabin(3) },
  { title: "Volume", text: "The overall volume. You can also turn the VOL knob on the console, or press the up and down arrows. M mutes.", where: onPage("volume-control") },
  { title: "Full screen", text: "Just you and the cabin: the controls disappear until you move. F does the same.", where: onPage("fullscreen"), when: () => canFullscreen },
  { title: "Options", text: "Balance the voices against the beat, and switch off the helping hand, the sighs or the proximity alarm. You can take this tour again from About.", where: onPage("options-toggle") },
];
let tourSteps = [], tourAt = 0;
function startTour() {
  tourSteps = TOUR.filter((s) => !s.when || s.when());
  tour.showModal();
  wake();
  showTourStep(0);
}
function showTourStep(i) {
  tourAt = i;
  const step = tourSteps[i];
  const last = i === tourSteps.length - 1;
  $("tour-title").textContent = step.title;
  $("tour-text").textContent = step.text;
  $("tour-count").textContent = `${i + 1} of ${tourSteps.length}`;
  $("tour-next").textContent = !last ? "Next" : ctx ? "Done" : "Start listening";
  $("tour-back").hidden = i === 0;
  $("tour-skip").hidden = last && Boolean(ctx);
  $("tour-skip").textContent = last ? "Close" : "Skip";
  $("tour-next").focus();
  placeTour();
  // Draw the circle afresh, as a pen would.
  const pen = $("tour-mark").querySelector(".pen");
  pen.style.animation = "none";
  pen.getBoundingClientRect();
  pen.style.animation = "";
}
// A rounded loop just inside `box`, from one angle to another in degrees. With some
// `wobble` it wanders like a hand-drawn one, and its ends overlap without meeting.
function penLoop(box, from, to, wobble) {
  const cx = (box.left + box.right) / 2, cy = (box.top + box.bottom) / 2;
  const rx = (box.right - box.left) / 2, ry = (box.bottom - box.top) / 2;
  const points = [];
  for (let deg = from; deg <= to; deg += 4) {
    const a = deg * Math.PI / 180, u = (deg - from) / (to - from);
    const squarish = (v) => Math.sign(v) * Math.abs(v) ** 0.6; // between an ellipse and a box
    const off = wobble * (Math.sin(a * 1.7 + 1) - 2.2 * (1 - u) + 0.4);
    points.push(`${(cx + squarish(Math.cos(a)) * (rx + off)).toFixed(1)} ${(cy + squarish(Math.sin(a)) * (ry + off)).toFixed(1)}`);
  }
  return `M${points.join("L")}`;
}
function placeTour() {
  if (!tour.open) return;
  const card = $("tour-card");
  const pad = 14, gap = 16, edge = 12;
  const r = tourSteps[tourAt].where() ?? { left: innerWidth / 2, right: innerWidth / 2, top: innerHeight / 2, bottom: innerHeight / 2 };
  const box = { left: Math.max(6, r.left - pad), top: Math.max(6, r.top - pad), right: Math.min(innerWidth - 6, r.right + pad), bottom: Math.min(innerHeight - 6, r.bottom + pad) };
  const mark = $("tour-mark");
  mark.querySelector(".dim").setAttribute("d", `M0 0H${innerWidth}V${innerHeight}H0Z${penLoop(box, 0, 360, 0)}Z`);
  mark.querySelector(".pen").setAttribute("d", penLoop(box, -130, 262, 3));
  // The card goes above or below, on whichever side has more room.
  const above = box.top > innerHeight - box.bottom;
  const y = above ? box.top - gap - card.offsetHeight : box.bottom + gap;
  const x = (box.left + box.right - card.offsetWidth) / 2;
  card.style.left = `${Math.max(edge, Math.min(innerWidth - edge - card.offsetWidth, x))}px`;
  card.style.top = `${Math.max(edge, Math.min(innerHeight - edge - card.offsetHeight, y))}px`;
}
$("tour-next").addEventListener("click", () => {
  if (tourAt < tourSteps.length - 1) return showTourStep(tourAt + 1);
  tour.close();
  if (!ctx) toggle();
});
$("tour-back").addEventListener("click", () => showTourStep(tourAt - 1));
$("tour-skip").addEventListener("click", () => tour.close());
tour.addEventListener("keydown", (e) => {
  if (e.key === "ArrowRight" && tourAt < tourSteps.length - 1) showTourStep(tourAt + 1);
  if (e.key === "ArrowLeft" && tourAt > 0) showTourStep(tourAt - 1);
});
tour.addEventListener("close", wake);
addEventListener("resize", () => requestAnimationFrame(placeTour)); // once the cabin has its new size
$("about-toggle").addEventListener("click", openWelcome);

initVisuals();

// Handy for debugging from the console.
window.apollhop = {
  hit: (x, y) => vz.vz_hit(scene, x, y),
  get ctx() { return ctx; },
  get master() { return master; },
  get volumeGain() { return volumeGain; },
  get levels() { return levels; },
  get sel() { return sel; },
  get manual() { return manual; },
  chooseLoop,
  changeBeat,
  get station() { return stations[station].title; },
  get stations() { return stations; },
  get chunks() { return chunks; },
  get song() { return song; },
  get current() { return current; },
  sigh: () => sigh(),
  klaxon: () => klaxon(),
  options,
  get beat() { return beatInfo; },
  get cross() { return cross; },
  get hand() { return hand; },
  crossNow: () => { crossAt = 0; },
};
