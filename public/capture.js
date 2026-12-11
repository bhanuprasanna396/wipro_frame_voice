class Capture extends AudioWorkletProcessor {
  constructor() { super(); this.pcm = new Int16Array(480); this.i = 0; this.energy = 0; }
  process(inputs) {
    const input = inputs[0]?.[0];
    if (input) for (let j=0;j<input.length;j++) {
      const value = Math.max(-1,Math.min(1,input[j]));
      this.pcm[this.i++] = Math.round(value * 32767);
      this.energy += value*value;
      if (this.i === 480) {
        this.port.postMessage({pcm:this.pcm,rms:Math.sqrt(this.energy/480),end:(currentFrame+j+1)/sampleRate},[this.pcm.buffer]);
        this.pcm = new Int16Array(480); this.i = 0; this.energy = 0;
      }
    }
    return true;
  }
}
registerProcessor('pcm-capture',Capture);
