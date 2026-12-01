/* Captures the master bus into transferable buffers for WAV export. */
class RecorderProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (!input || !input.length) return true;
    const l = input[0];
    if (!l || !l.length) return true;
    const r = input[1] || input[0];
    const outL = new Float32Array(l.length);
    outL.set(l);
    const outR = new Float32Array(r.length);
    outR.set(r);
    this.port.postMessage({ l: outL, r: outR }, [outL.buffer, outR.buffer]);
    return true;
  }
}

registerProcessor('recorder', RecorderProcessor);
