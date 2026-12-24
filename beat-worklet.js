// AudioWorklet processor that runs the Rust jazz-hop engine (engine.wasm).
// The wasm bytes are handed over by the main thread in processorOptions,
// so there is no fetch or JS glue inside the audio thread.
class OddTuneProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const { wasm, seed, station } = options.processorOptions;
    const module = new WebAssembly.Module(wasm);
    this.x = new WebAssembly.Instance(module, {}).exports;
    this.engine = this.x.ot_new(sampleRate, seed >>> 0);
    this.x.ot_tune(this.engine, station);
    this.hold = false;
    this.frames = 0;
    this.peak = 0;
    this.port.onmessage = (ev) => {
      const { param, value, tune, hold } = ev.data;
      if (typeof hold === "boolean") this.hold = hold; // silent while a recorded beat plays
      if (typeof tune === "number") this.x.ot_tune(this.engine, tune);
      if (typeof param === "number") this.x.ot_set(this.engine, param, value);
    };
  }

  process(_inputs, outputs) {
    if (this.hold) return true;
    const out = outputs[0];
    const n = out[0].length;
    const x = this.x;
    x.ot_render(this.engine, n);
    const mem = x.memory.buffer; // re-read: memory can grow
    out[0].set(new Float32Array(mem, x.ot_left(this.engine), n));
    if (out[1]) out[1].set(new Float32Array(mem, x.ot_right(this.engine), n));
    this.frames += n;
    this.peak = Math.max(this.peak, x.ot_pulse(this.engine)); // so no kick is missed between messages
    if (this.frames >= 1024) {
      this.frames = 0;
      this.port.postMessage({ level: x.ot_level(this.engine), pulse: this.peak, bar: x.ot_bar(this.engine), station: x.ot_station(this.engine) });
      this.peak = 0;
    }
    return true;
  }
}

registerProcessor("odd-tune", OddTuneProcessor);
