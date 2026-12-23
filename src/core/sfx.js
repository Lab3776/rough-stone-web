// ============================================================================
// Rough Stone - Lightweight Optional Web Audio SFX (muteable)
// ============================================================================

class SfxManager {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  _ensureCtx() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playTone({ freq = 440, endFreq = 220, duration = 0.1, type = 'triangle', gain = 0.08 }) {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
      g.gain.setValueAtTime(gain, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + duration);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration);
    } catch {
      // Ignore audio autoplay block silently
    }
  }

  click() { this.playTone({ freq: 520, endFreq: 380, duration: 0.05, type: 'sine', gain: 0.05 }); }
  hit() { this.playTone({ freq: 190, endFreq: 75, duration: 0.08, type: 'sawtooth', gain: 0.06 }); }
  skill() { this.playTone({ freq: 340, endFreq: 760, duration: 0.18, type: 'triangle', gain: 0.09 }); }
  capture() { this.playTone({ freq: 440, endFreq: 880, duration: 0.28, type: 'triangle', gain: 0.1 }); }
  defect() { this.playTone({ freq: 310, endFreq: 140, duration: 0.3, type: 'sawtooth', gain: 0.09 }); }
  levelup() {
    this.playTone({ freq: 523, endFreq: 784, duration: 0.14, type: 'triangle', gain: 0.09 });
    setTimeout(() => this.playTone({ freq: 784, endFreq: 1046, duration: 0.2, type: 'triangle', gain: 0.09 }), 110);
  }
}

export const sfx = new SfxManager();
