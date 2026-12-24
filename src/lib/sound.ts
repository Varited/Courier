/*
 * Every sound Courier makes, played on oscillators and filtered noise, so
 * there are no recordings to ship or license.
 *
 * They share one key (D) and one room (the reverb), so any two that overlap
 * still agree with each other.
 */

export type SoundName = 'welcome' | 'unseal' | 'step' | 'send' | 'incoming' | 'success' | 'failure';

/** Seconds from the start of `welcome` to its chord. The envelope lands on it. */
export const WELCOME_CHORD_AT = 1.8;

const D2 = 73.42;
const A2 = 110;
const D3 = 146.83;
const A3 = 220;
const CS4 = 277.18;
const D4 = 293.66;
const E4 = 329.63;
const F4 = 349.23;
const FS4 = 369.99;
const A4 = 440;
const E5 = 659.25;
const FS5 = 739.99;
const A5 = 880;
const D6 = 1174.66;
const E6 = 1318.51;

interface Room {
  ctx: BaseAudioContext;
  dry: GainNode;
  wet: GainNode;
}

const rooms = new WeakMap<BaseAudioContext, Room>();

function noise(ctx: BaseAudioContext, seconds: number, shape: (t: number) => number, channels = 1): AudioBuffer {
  const buffer = ctx.createBuffer(channels, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
  for (let channel = 0; channel < channels; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < data.length; i += 1) data[i] = (Math.random() * 2 - 1) * shape(i / data.length);
  }
  return buffer;
}

function roomFor(ctx: BaseAudioContext): Room {
  const known = rooms.get(ctx);
  if (known) return known;
  const out = ctx.createGain();
  out.gain.value = 1.15;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -9;
  limiter.ratio.value = 8;
  out.connect(limiter).connect(ctx.destination);

  const dry = ctx.createGain();
  dry.connect(out);
  const wet = ctx.createGain();
  const hall = ctx.createConvolver();
  hall.buffer = noise(ctx, 2.8, (t) => (1 - t) ** 3.2, 2);
  const softer = ctx.createBiquadFilter();
  softer.type = 'lowpass';
  softer.frequency.value = 4200;
  wet.gain.value = 2.2;
  wet.connect(hall).connect(softer).connect(out);

  const room = { ctx, dry, wet };
  rooms.set(ctx, room);
  return room;
}

function place(room: Room, node: AudioNode, reverb: number, pan = 0): void {
  const panner = room.ctx.createStereoPanner();
  panner.pan.value = pan;
  node.connect(panner);
  panner.connect(room.dry);
  if (reverb > 0) {
    const send = room.ctx.createGain();
    send.gain.value = reverb;
    panner.connect(send).connect(room.wet);
  }
}

interface Note {
  at: number;
  level: number;
  attack?: number;
  release: number;
  reverb?: number;
  pan?: number;
}

function envelope(room: Room, { at, level, attack = 0.004, release }: Note): GainNode {
  const gain = room.ctx.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(level, at + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + attack + release);
  return gain;
}

/** A struck bar: the note, plus a bright partial that dies away first. */
function bell(room: Room, frequency: number, note: Note): void {
  for (const [ratio, share, length] of [
    [1, 1, 1],
    [2.76, 0.28, 0.35],
    [5.4, 0.1, 0.14],
  ]) {
    const osc = room.ctx.createOscillator();
    osc.frequency.value = frequency * ratio;
    const gain = envelope(room, { ...note, level: note.level * share, release: note.release * length });
    osc.connect(gain);
    place(room, gain, note.reverb ?? 0.4, note.pan);
    osc.start(note.at);
    osc.stop(note.at + (note.attack ?? 0) + note.release * length + 0.1);
  }
}

/** Two slightly mistuned saws behind a filter that opens, then settles. */
function pad(room: Room, frequency: number, note: Note, brightness: number): void {
  const filter = room.ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(260, note.at);
  filter.frequency.exponentialRampToValueAtTime(brightness, note.at + 0.35);
  filter.frequency.exponentialRampToValueAtTime(420, note.at + note.release);
  const gain = envelope(room, note);
  filter.connect(gain);
  place(room, gain, note.reverb ?? 0.5, note.pan);
  for (const cents of [-6, 5]) {
    const osc = room.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = frequency;
    osc.detune.value = cents;
    osc.connect(filter);
    osc.start(note.at);
    osc.stop(note.at + (note.attack ?? 0) + note.release + 0.1);
  }
}

/** Something rushing past, from one side of the room to the other. */
function rush(room: Room, at: number, seconds: number, level: number, hz: [number, number, number], pan: [number, number]): void {
  const { ctx } = room;
  const source = ctx.createBufferSource();
  source.buffer = noise(ctx, seconds, () => 1);
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = 1.1;
  filter.frequency.setValueAtTime(hz[0], at);
  filter.frequency.exponentialRampToValueAtTime(hz[1], at + seconds * 0.7);
  filter.frequency.exponentialRampToValueAtTime(hz[2], at + seconds);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.setTargetAtTime(level, at + seconds * 0.25, seconds * 0.22);
  gain.gain.setTargetAtTime(0, at + seconds * 0.82, seconds * 0.05);
  const panner = ctx.createStereoPanner();
  panner.pan.setValueAtTime(pan[0], at);
  panner.pan.linearRampToValueAtTime(pan[1], at + seconds);
  source.connect(filter).connect(gain).connect(panner).connect(room.dry);
  const send = ctx.createGain();
  send.gain.value = 0.35;
  panner.connect(send).connect(room.wet);
  source.start(at);
}

/** A soft low thud whose pitch drops as it lands. */
function thud(room: Room, from: number, to: number, note: Note): void {
  const osc = room.ctx.createOscillator();
  osc.frequency.setValueAtTime(from, note.at);
  osc.frequency.exponentialRampToValueAtTime(to, note.at + 0.09);
  const gain = envelope(room, note);
  osc.connect(gain);
  place(room, gain, note.reverb ?? 0.1, note.pan);
  osc.start(note.at);
  osc.stop(note.at + note.release + 0.1);
}

/** The start-up chord, D with an open ninth, then three bells climbing out of it. */
function chord(room: Room, at: number): void {
  thud(room, 150, D2, { at, level: 0.55, release: 3.2, reverb: 0.15 });
  const voices: [number, number, number][] = [
    [D3, 0.13, 0],
    [A3, 0.11, -0.35],
    [D4, 0.08, 0.3],
    [FS4, 0.075, -0.15],
    [A4, 0.045, 0.45],
  ];
  for (const [frequency, level, pan] of voices) {
    pad(room, frequency, { at, level, attack: 0.05, release: 6.5, pan, reverb: 0.9 }, 2600);
  }
  bell(room, A4, { at: at + 0.02, level: 0.13, release: 2.4, pan: -0.3 });
  bell(room, E5, { at: at + 0.24, level: 0.12, release: 2.6, pan: 0.1 });
  bell(room, D6, { at: at + 0.5, level: 0.085, release: 3, pan: 0.4, reverb: 0.8 });
}

const SCORES: Record<SoundName, (room: Room, at: number, step: number) => void> = {
  welcome: (room, at) => {
    rush(room, at, WELCOME_CHORD_AT, 0.4, [240, 1900, 420], [-0.9, 0]);
    chord(room, at + WELCOME_CHORD_AT);
  },
  unseal: (room, at) => {
    thud(room, 900, 260, { at, level: 0.2, release: 0.09 });
    rush(room, at + 0.03, 0.3, 0.3, [900, 3200, 1600], [-0.2, 0.2]);
    chord(room, at + 0.34);
  },
  // Climbs the scale with each step, so moving on feels like getting somewhere.
  step: (room, at, step) => {
    const scale = [D4, FS4, A4, E5, FS5, A5];
    bell(room, scale[Math.min(Math.max(step, 0), scale.length - 1)], { at, level: 0.2, release: 0.6, reverb: 0.25 });
  },
  send: (room, at) => {
    rush(room, at, 0.42, 0.55, [380, 2600, 3400], [-0.5, 0.6]);
    bell(room, A4, { at: at + 0.02, level: 0.14, release: 0.4 });
  },
  // A knock at the door, twice, and someone's name being called.
  incoming: (room, at) => {
    for (const knock of [0, 0.15]) {
      thud(room, 420, 190, { at: at + knock, level: 0.42, release: 0.11, reverb: 0.25, pan: -0.1 });
    }
    bell(room, FS5, { at: at + 0.36, level: 0.22, release: 1.1 });
    bell(room, A5, { at: at + 0.36, level: 0.1, release: 1.1 });
  },
  // Up a fourth, bright.
  success: (room, at) => {
    bell(room, A5, { at, level: 0.24, release: 0.8, pan: -0.15 });
    bell(room, D6, { at: at + 0.1, level: 0.27, release: 1.5, pan: 0.15 });
    bell(room, E6, { at: at + 0.22, level: 0.1, release: 1.4, pan: 0.3, reverb: 0.8 });
    pad(room, D4, { at, level: 0.12, attack: 0.03, release: 1 }, 1800);
  },
  // Down a third into the minor, dull and short. Bad news, not an alarm.
  failure: (room, at) => {
    pad(room, F4, { at, level: 0.13, attack: 0.01, release: 0.22, reverb: 0.15 }, 1300);
    pad(room, CS4, { at: at + 0.17, level: 0.15, attack: 0.01, release: 0.5, reverb: 0.2 }, 900);
    thud(room, 170, A2 * 0.7, { at: at + 0.17, level: 0.4, release: 0.3 });
    bell(room, E4, { at, level: 0.03, release: 0.2 });
  },
};

/** Writes a sound into any audio context, live or offline. */
export function perform(ctx: BaseAudioContext, name: SoundName, at = ctx.currentTime, step = 0): void {
  SCORES[name](roomFor(ctx), at, step);
}

let live: AudioContext | null = null;
let enabled = true;

function context(): AudioContext | null {
  if (typeof AudioContext === 'undefined') return null;
  live ??= new AudioContext();
  return live;
}

export function setSoundEnabled(on: boolean): void {
  enabled = on;
}

/**
 * Asks to make sound. Browsers refuse until the visitor has clicked or typed;
 * the desktop app is allowed straight away. Resolves to whether it may.
 */
export async function wakeSound(): Promise<boolean> {
  const ctx = context();
  if (!ctx) return false;
  if (ctx.state !== 'running') {
    // A refused resume() never settles, so do not wait on it for long.
    await Promise.race([ctx.resume().catch(() => undefined), new Promise((done) => setTimeout(done, 200))]);
  }
  return (ctx.state as AudioContextState) === 'running';
}

/** Plays a sound now, or not at all. Late feedback is worse than none. */
export function play(name: SoundName, step = 0): void {
  if (!enabled) return;
  const ctx = context();
  if (!ctx) return;
  if (ctx.state === 'running') {
    perform(ctx, name, ctx.currentTime + 0.01, step);
    return;
  }
  const asked = performance.now();
  void ctx
    .resume()
    .then(() => {
      if (performance.now() - asked < 250) perform(ctx, name, ctx.currentTime + 0.01, step);
    })
    .catch(() => undefined);
}
