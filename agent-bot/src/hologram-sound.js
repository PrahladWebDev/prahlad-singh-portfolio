/**
 * Sounds of the hologram show, all made in the browser with the Web Audio
 * API: no audio files to download. hologram.js calls these as things happen.
 */
const SCALE = [523.25, 587.33, 783.99, 880, 1046.5, 1174.66, 1567.98, 1760]; // C D G A, two octaves
const VOLUME = 1.4;
const CHORDS = {
  face: [130.81, 196, 293.66, 392],
  number: [146.83, 220, 329.63, 440],
  globe: [130.81, 196, 329.63, 493.88],
};

export function createSound(ctx) {
  const now = () => ctx.currentTime;

  // Everything goes through `show`, which closing fades out, except the
  // power-down itself. A limiter keeps the loudest moments soft.
  const limiter = new DynamicsCompressorNode(ctx, { threshold: -14, ratio: 6, attack: 0.004, release: 0.2 });
  const out = new GainNode(ctx, { gain: VOLUME });
  const show = new GainNode(ctx, { gain: 1 });
  show.connect(out).connect(limiter).connect(ctx.destination);

  const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const grains = noise.getChannelData(0);
  for (let i = 0; i < grains.length; i++) grains[i] = Math.random() * 2 - 1;

  // A made-up room, so the short notes ring like glass.
  const tail = ctx.createBuffer(2, ctx.sampleRate * 1.8, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = tail.getChannelData(c);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
  }
  const room = new ConvolverNode(ctx, { buffer: tail });
  const wet = new GainNode(ctx, { gain: 0.35 });
  room.connect(wet).connect(show);

  /** One note. `to` slides the pitch, `pan` is -1 left to 1 right. */
  function note(freq, { at = 0, long = 0.3, vol = 0.1, type = 'sine', to = 0, attack = 0.005, pan = 0, bus = show, echo = true } = {}) {
    const t = now() + at;
    const osc = new OscillatorNode(ctx, { type, frequency: freq });
    const env = new GainNode(ctx, { gain: 0 });
    const side = new StereoPannerNode(ctx, { pan });
    if (to) {
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(to, t + long);
    }
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(vol, t + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(long, attack + 0.02));
    osc.connect(env).connect(side).connect(bus);
    if (echo && bus === show) side.connect(room);
    osc.start(t);
    osc.stop(t + long + 0.05);
  }
  /** Air rushing past: noise through a filter that sweeps from one pitch to another. */
  function whoosh(from, to, { at = 0, long = 1.4, vol = 0.16, bus = show } = {}) {
    const t = now() + at;
    const src = new AudioBufferSourceNode(ctx, { buffer: noise, loop: true });
    const band = new BiquadFilterNode(ctx, { type: 'bandpass', Q: 1.3, frequency: from });
    const env = new GainNode(ctx, { gain: 0 });
    band.frequency.setValueAtTime(from, t);
    band.frequency.exponentialRampToValueAtTime(to, t + long);
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(vol, t + long * 0.45);
    env.gain.linearRampToValueAtTime(0, t + long);
    src.connect(band).connect(env).connect(bus);
    src.start(t, Math.random());
    src.stop(t + long + 0.05);
  }
  /** Particles settling: many tiny notes, thinning out. */
  function sparkle(at, long, count, vol = 0.03) {
    for (let i = 0; i < count; i++) {
      note(SCALE[(Math.random() * SCALE.length) | 0] * (Math.random() < 0.4 ? 2 : 1), {
        at: at + Math.pow(Math.random(), 0.8) * long, long: 0.12 + Math.random() * 0.25, vol: vol * (0.4 + Math.random() * 0.6), pan: Math.random() * 1.6 - 0.8,
      });
    }
  }
  function chord(name, at) {
    CHORDS[name].forEach((f, i) => {
      note(f, { at: at + i * 0.05, long: 3.4, vol: 0.055, type: 'triangle', attack: 0.5, pan: i % 2 ? 0.4 : -0.4 });
      note(f * 2.003, { at: at + i * 0.05, long: 2.6, vol: 0.02, attack: 0.6, pan: i % 2 ? -0.5 : 0.5 });
    });
  }

  /** The projector's hum, as long as the beam is on. */
  function hum() {
    const t = now();
    const level = new GainNode(ctx, { gain: 0 });
    const low = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 180, Q: 2 });
    low.frequency.setValueAtTime(180, t);
    low.frequency.linearRampToValueAtTime(620, t + 1.6);
    level.gain.setValueAtTime(0, t);
    level.gain.linearRampToValueAtTime(0.02, t + 1.2);
    level.gain.setValueAtTime(0.02, t + 14);
    level.gain.linearRampToValueAtTime(0.011, t + 20); // quieter while visitors look around
    // 110 Hz and up, since phone speakers can't play anything much lower.
    for (const [freq, type] of [[55, 'sawtooth'], [110.4, 'sawtooth'], [164.8, 'triangle'], [220.9, 'triangle']]) {
      const osc = new OscillatorNode(ctx, { type, frequency: freq });
      osc.connect(low);
      osc.start(t);
    }
    const breathe = new OscillatorNode(ctx, { frequency: 0.35 });
    const depth = new GainNode(ctx, { gain: 0.004 });
    breathe.connect(depth).connect(level.gain);
    breathe.start(t + 1.2);
    low.connect(level).connect(show);
  }

  let lastGlitch = -9;
  return {
    start() {
      hum();
      note(70, { long: 1.1, vol: 0.2, to: 330, type: 'triangle', attack: 0.3 }); // the beam switches on
      whoosh(250, 3200, { long: 1.2, vol: 0.13 });
      sparkle(0.8, 2, 34); // light pours out of the lens
      chord('face', 2.2);
    },
    /** The cloud flies into its next shape; it lands about 1.6 seconds later. */
    scene(name) {
      whoosh(400, 2600, { long: 1.5 });
      sparkle(0.3, 1.4, 22);
      if (name === 'number') for (let i = 0; i < 20; i++) note(500 + i * 45, { at: 0.35 + i * 0.062, long: 0.05, vol: 0.035, type: 'square', echo: false }); // counts to 20
      chord(name, 1.5);
    },
    /** Project panels unfold around the globe. */
    panels(count) {
      for (let i = 0; i < count; i++) note(SCALE[i % SCALE.length], { at: i * 0.13, long: 0.55, vol: 0.06, type: 'triangle', pan: Math.cos((i / count) * Math.PI * 2) * 0.7 });
    },
    glitch() {
      if (now() - lastGlitch < 1.2) return;
      lastGlitch = now();
      for (let i = 0; i < 3; i++) whoosh(1800 + Math.random() * 2500, 900, { at: i * 0.045, long: 0.03, vol: 0.09 });
    },
    hover() { note(1174.66, { long: 0.09, vol: 0.05, to: 1567.98 }); },
    pick() {
      note(783.99, { long: 0.14, vol: 0.08, type: 'triangle' });
      note(1567.98, { at: 0.08, long: 0.35, vol: 0.08, type: 'triangle' });
    },
    /** The beam switches off. */
    stop() {
      const t = now();
      show.gain.cancelScheduledValues(t);
      show.gain.setValueAtTime(1, t);
      show.gain.linearRampToValueAtTime(0, t + 0.45);
      note(520, { long: 0.85, vol: 0.18, to: 55, type: 'triangle', bus: out });
      whoosh(2600, 200, { long: 0.8, vol: 0.12, bus: out });
    },
    mute(quiet) { out.gain.setTargetAtTime(quiet ? 0 : VOLUME, now(), 0.04); },
  };
}
