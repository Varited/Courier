export type SoundName = 'click' | 'open' | 'close' | 'drop' | 'send' | 'accept' | 'decline' | 'done';

type Tone = {
  freq: number;
  endFreq: number;
  duration: number;
  type: OscillatorType;
  gain: number;
  delay?: number;
};

const TONES: Record<SoundName, Tone[]> = {
  click: [
    { freq: 920, endFreq: 640, duration: 0.045, type: 'triangle', gain: 0.04 },
    { freq: 1480, endFreq: 980, duration: 0.03, type: 'sine', gain: 0.018, delay: 0.012 },
  ],
  open: [
    { freq: 420, endFreq: 640, duration: 0.12, type: 'sine', gain: 0.04 },
    { freq: 640, endFreq: 860, duration: 0.1, type: 'sine', gain: 0.022, delay: 0.04 },
  ],
  close: [
    { freq: 620, endFreq: 340, duration: 0.11, type: 'sine', gain: 0.034 },
  ],
  drop: [
    { freq: 280, endFreq: 180, duration: 0.08, type: 'triangle', gain: 0.04 },
    { freq: 520, endFreq: 360, duration: 0.07, type: 'sine', gain: 0.024, delay: 0.03 },
  ],
  send: [
    { freq: 520, endFreq: 780, duration: 0.12, type: 'sine', gain: 0.042 },
    { freq: 780, endFreq: 1040, duration: 0.1, type: 'triangle', gain: 0.02, delay: 0.05 },
  ],
  accept: [
    { freq: 540, endFreq: 720, duration: 0.1, type: 'sine', gain: 0.04 },
    { freq: 720, endFreq: 960, duration: 0.12, type: 'sine', gain: 0.028, delay: 0.06 },
  ],
  decline: [
    { freq: 320, endFreq: 180, duration: 0.12, type: 'triangle', gain: 0.036 },
  ],
  done: [
    { freq: 660, endFreq: 660, duration: 0.09, type: 'sine', gain: 0.036 },
    { freq: 880, endFreq: 880, duration: 0.1, type: 'sine', gain: 0.032, delay: 0.08 },
    { freq: 1174, endFreq: 1174, duration: 0.14, type: 'sine', gain: 0.026, delay: 0.16 },
  ],
};

let enabled = true;
let context: AudioContext | null = null;

export function setSoundEnabled(next: boolean) {
  enabled = next;
}

export function isSoundEnabled() {
  return enabled;
}

function audioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!context) context = new Ctor();
  return context;
}

function playTone(ctx: AudioContext, tone: Tone, startAt: number) {
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.type = tone.type;
  oscillator.frequency.setValueAtTime(tone.freq, startAt);
  if (tone.endFreq !== tone.freq) {
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(80, tone.endFreq), startAt + tone.duration);
  }
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(tone.gain, startAt + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + tone.duration);
  oscillator.connect(gain);
  gain.connect(ctx.destination);
  oscillator.start(startAt);
  oscillator.stop(startAt + tone.duration + 0.02);
}

export function playSound(name: SoundName) {
  if (!enabled) return;
  const ctx = audioContext();
  if (!ctx) return;
  const tones = TONES[name];
  const start = () => {
    const now = ctx.currentTime;
    for (const tone of tones) {
      playTone(ctx, tone, now + (tone.delay ?? 0));
    }
  };
  if (ctx.state === 'suspended') {
    void ctx.resume().then(start).catch(() => undefined);
    return;
  }
  start();
}
