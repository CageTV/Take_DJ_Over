/* Granular pitch shifter used for master-tempo (keylock). Bypass = clean passthrough. */
class PitchShiftProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'semitones', defaultValue: 0, minValue: -12, maxValue: 12, automationRate: 'k-rate' },
      { name: 'bypass', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    this.size = 4096;
    this.mask = this.size - 1;
    this.grain = 2048;
    this.bufL = new Float32Array(this.size);
    this.bufR = new Float32Array(this.size);
    this.w = 0;
    this.phase = 0;
  }

  process(inputs, outputs, params) {
    const output = outputs[0];
    if (!output || !output.length) return true;
    const outL = output[0];
    const outR = output[1] || output[0];
    const input = inputs[0];
    const inL = input && input[0];
    const inR = input ? input[1] || input[0] : null;
    const len = outL.length;

    const semis = params.semitones[0];
    const bypass = params.bypass[0] > 0.5 || Math.abs(semis) < 0.01;
    const speed = Math.pow(2, semis / 12);
    const inc = speed - 1;
    const grain = this.grain;
    const half = grain * 0.5;

    for (let i = 0; i < len; i++) {
      const l = inL ? inL[i] : 0;
      const r = inR ? inR[i] : l;
      this.bufL[this.w] = l;
      this.bufR[this.w] = r;

      if (bypass) {
        outL[i] = l;
        outR[i] = r;
        this.w = (this.w + 1) & this.mask;
        continue;
      }

      this.phase += inc;
      while (this.phase < 0) this.phase += grain;
      while (this.phase >= grain) this.phase -= grain;

      const p1 = this.phase;
      const p2 = p1 >= half ? p1 - half : p1 + half;
      const w1 = 1 - Math.abs((2 * p1) / grain - 1);
      const w2 = 1 - w1;

      // delay for each tap: (grain - phase) samples behind the write head
      const d1 = this.w - (grain - p1);
      const d2 = this.w - (grain - p2);
      const s1L = this.interp(this.bufL, d1);
      const s2L = this.interp(this.bufL, d2);
      const s1R = this.interp(this.bufR, d1);
      const s2R = this.interp(this.bufR, d2);

      outL[i] = s1L * w1 + s2L * w2;
      outR[i] = s1R * w1 + s2R * w2;

      this.w = (this.w + 1) & this.mask;
    }
    return true;
  }

  interp(buf, pos) {
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    const a = buf[i0 & this.mask];
    const b = buf[(i0 + 1) & this.mask];
    return a + (b - a) * frac;
  }
}

registerProcessor('pitch-shift', PitchShiftProcessor);
