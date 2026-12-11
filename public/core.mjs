// Input is one 20 ms normalized PCM frame. Two voiced frames gate onset.
export class Vad {
  active = false;
  noise = 0.002;
  voiced = 0;
  quiet = 0;
  step(rms, awaitingReply = false) {
    const confirming = awaitingReply && !this.active;
    const hot = rms > Math.max(confirming ? 0.014 : 0.007, this.noise * (this.active ? 2 : confirming ? 4 : 3));
    if (hot) {
      this.voiced++;
      this.quiet = 0;
    } else {
      this.voiced = 0;
      this.quiet++;
      if (!this.active) this.noise += 0.03 * (rms - this.noise);
    }
    if (!this.active && this.voiced >= (confirming ? 4 : 2)) { this.active = true; return 'start'; }
    if (this.active && this.quiet >= 9) { this.active = false; return 'end'; }
  }
}

// Compare each tile against the last transmitted frame to catch gradual changes.
export class FrameFilter {
  seen = 0;
  sent = 0;
  last = null;
  lastTime = -Infinity;
  accept(rgb, now) {
    this.seen++;
    if (now - this.lastTime < 400) return false;
    let different = 0;
    if (this.last) for (let i=0; i<rgb.length; i+=4) {
      const distance = Math.abs(rgb[i]-this.last[i])+Math.abs(rgb[i+1]-this.last[i+1])+Math.abs(rgb[i+2]-this.last[i+2]);
      if (distance > 58) different++;
    }
    if (this.last && different < rgb.length/4*0.025 && now-this.lastTime < 5000) return false;
    this.last = rgb.slice();
    this.lastTime = now;
    this.sent++;
    return true;
  }
}

// Give a newly started or starved stream a short lead over packet arrival.
export function nextPlaybackTime(now, queuedUntil) {
  return queuedUntil > now ? queuedUntil : now + 0.06;
}
