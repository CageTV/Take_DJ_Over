/* Taps the cue bus (PFL) as interleaved stereo float32 blocks for the cue
   bridge. Blocks go straight to a worker through a MessagePort, so the main
   thread (UI) never sits in the audio path. */
const FRAMES = 256;
class CueTapProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.out = null;
    this.block = new Float32Array(FRAMES * 2);
    this.n = 0;
    this.port.onmessage = (e) => {
      const d = e.data || {};
      if (d.port) this.out = d.port;
      if (d.stop) this.out = null;
    };
  }
  process(inputs) {
    const input = inputs[0];
    if (!this.out || !input || !input.length) return true;
    const l = input[0];
    const r = input[1] || input[0];
    for (let i = 0; i < l.length; i++) {
      this.block[this.n++] = l[i];
      this.block[this.n++] = r[i];
      if (this.n === this.block.length) {
        this.out.postMessage(this.block, [this.block.buffer]);
        this.block = new Float32Array(FRAMES * 2);
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('cue-tap', CueTapProcessor);
