// All sound is synthesized in the browser: no audio files, no network.
// Short WebAudio blips — a chop, a pickup, a growl — kept quiet and warm.
export function createAudio() {
  let ctx = null;
  let master = null;
  const audio = {
    ensure() {
      if (ctx) {
        if (ctx.state === 'suspended') ctx.resume();
        return;
      }
      try {
        ctx = new (window.AudioContext || window.webkitAudioContext)();
        master = ctx.createGain();
        master.gain.value = 0.12;
        master.connect(ctx.destination);
      } catch {
        ctx = null;
      }
    },
    blip(freq, dur, type, slide) {
      if (!ctx) return;
      const t = ctx.currentTime;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, t);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, slide), t + dur);
      g.gain.setValueAtTime(0.6, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g);
      g.connect(master);
      o.start(t);
      o.stop(t + dur + 0.02);
    },
    noise(dur, cutoff) {
      if (!ctx) return;
      const t = ctx.currentTime;
      const len = Math.floor(ctx.sampleRate * dur);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = cutoff || 800;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.5, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      src.connect(f);
      f.connect(g);
      g.connect(master);
      src.start(t);
    },
    chop() { audio.blip(140, 0.08, 'triangle', 70); audio.noise(0.05, 1200); },
    pickup() { audio.blip(660, 0.09, 'sine', 990); },
    eat() { audio.blip(300, 0.07, 'sine', 180); audio.blip(240, 0.08, 'sine', 150); },
    craft() { audio.blip(440, 0.1, 'triangle', 660); audio.blip(660, 0.12, 'triangle', 880); },
    hurt() { audio.blip(110, 0.18, 'sawtooth', 60); },
    growl() { audio.blip(70, 0.5, 'sawtooth', 45); audio.noise(0.4, 300); },
    dawn() { audio.blip(523, 0.25, 'sine'); audio.blip(784, 0.3, 'sine'); },
  };
  return audio;
}
