const random = (min, max) => min + Math.random() * (max - min);

// Concrete walls: distinct first returns, then a diffuse field that loses
// treble faster than bass. Offset the reflections slightly at each ear.
function hall(ctx) {
  const rate = ctx.sampleRate;
  const impulse = ctx.createBuffer(2, rate * 2.4, rate);
  for (let ear = 0; ear < 2; ear++) {
    const data = impulse.getChannelData(ear);
    let low = 0;
    for (let i = Math.floor(rate * 0.036); i < data.length; i++) {
      const t = i / rate - 0.036;
      const air = random(-1, 1);
      low += 0.22 * (air - low);
      data[i] = Math.min(1, t * 25) * Math.sqrt(42 / rate) *
        (low * Math.exp(-2.7 * t) + 0.32 * air * Math.exp(-6 * t));
    }
    [0.022, 0.047, 0.081, 0.137, 0.212].forEach((delay, i) => {
      const sign = i % 2 ? -1 : 1;
      const sample = Math.round((delay + ear * sign * 0.0006) * rate);
      data[sample] += sign * 0.38 * 0.76 ** i;
    });
  }
  const room = ctx.createConvolver();
  room.normalize = false;
  room.buffer = impulse;
  return room;
}

export class Sound {
  start() {
    try {
      const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Audio) return;
      if (!this.ctx || this.ctx.state === "closed") {
        const ctx = this.ctx = new Audio();
        this.output = ctx.createGain();
        this.output.gain.value = 0;
        this.output.connect(ctx.destination);

        // Soft ceiling for simultaneous gunfire and overlapping room tails.
        this.mix = ctx.createWaveShaper();
        this.mix.curve = Float32Array.from({ length: 2049 }, (_, i) =>
          0.9 * Math.tanh((i / 1024 - 1) * 1.4));
        this.mix.connect(this.output);
        this.room = hall(ctx);
        this.room.connect(this.mix);
        this.noise = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = random(-1, 1);
        this.ambience();
        this.volume();
      }
      if (this.ctx.state !== "running") this.ctx.resume()?.catch(() => {});
    } catch {
      // Missing or restricted audio hardware must not prevent gameplay.
      const ctx = this.ctx;
      this.ctx = null;
      Promise.resolve().then(() => ctx?.close?.()).catch(() => {});
    }
  }

  mute(value) { this.muted = value; this.volume(); }
  pause(value) { this.paused = value; this.volume(); }

  volume() {
    if (!this.ctx) return;
    const level = this.paused || this.muted ? 0 : 0.85;
    this.output.gain.setTargetAtTime(level, this.ctx.currentTime, 0.012);
  }

  get silent() {
    return !this.ctx || this.ctx.state === "closed" || this.paused || this.muted;
  }

  bus(level, wet, pan = 0) {
    const input = this.ctx.createGain();
    input.gain.value = level;
    const stereo = this.ctx.createStereoPanner();
    stereo.pan.value = pan;
    input.connect(stereo).connect(this.mix);
    const send = this.ctx.createGain();
    send.gain.value = wet;
    input.connect(send).connect(this.room);
    return input;
  }

  envelope(bus, t, duration, peak, attack) {
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(peak, t + attack);
    gain.gain.exponentialRampToValueAtTime(0.00001, t + duration);
    gain.connect(bus);
    return gain;
  }

  burst(bus, t, hz, duration, peak, attack = 0.001, type = "bandpass") {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = hz;
    src.connect(filter).connect(this.envelope(bus, t, duration, peak, attack));
    src.start(t, random(0, this.noise.duration - duration), duration);
  }

  tone(bus, t, from, to, duration, peak, attack = 0.002) {
    const osc = this.ctx.createOscillator();
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + duration * 0.36);
    osc.connect(this.envelope(bus, t, duration, peak, attack));
    osc.start(t);
    osc.stop(t + duration);
  }

  ambience() {
    const ctx = this.ctx;
    for (const side of [-1, 1]) {
      const wind = ctx.createBufferSource();
      wind.buffer = this.noise;
      wind.loop = true;
      wind.playbackRate.value = 0.83 + side * 0.09;
      const vent = ctx.createBiquadFilter();
      vent.type = "bandpass";
      vent.frequency.value = 410;
      wind.connect(vent).connect(this.bus(0.085, 0.35, side * 0.72));
      wind.start(0, random(0, 3));
      const gust = ctx.createOscillator();
      gust.frequency.value = 0.065 + side * 0.018;
      const depth = ctx.createGain();
      depth.gain.value = 255;
      gust.connect(depth).connect(vent.frequency);
      gust.start();

      // Two distant calls drift in and out of sync without game-loop timers.
      const bird = ctx.createBufferSource();
      bird.buffer = ctx.createBuffer(1, 12000 * (21 + side * 4), 12000);
      const samples = bird.buffer.getChannelData(0);
      for (let n = 0; n < 3 + side; n++) {
        const offset = Math.floor((8 + side * 3 + n * 0.22) * 12000);
        const base = random(1650, 2240) + side * 320;
        let phase = 0;
        for (let i = 0; i < 1600; i++) {
          const arc = Math.sin(Math.PI * i / 1600);
          phase += 2 * Math.PI * (base + 620 * arc - i * 0.18) / 12000;
          samples[offset + i] = Math.sin(phase) * arc ** 3;
        }
      }
      bird.loop = true;
      bird.connect(this.bus(0.006, 1.1, side * 0.55));
      bird.start();
    }
    for (const hz of [49, 97.7, 98.2, 147]) {
      const motor = ctx.createOscillator();
      motor.frequency.value = hz;
      motor.connect(this.bus(hz === 49 ? 0.013 : 0.005, 0.25));
      motor.start();
    }
  }

  shot(distance = 0) {
    if (this.silent) return;
    const t = this.ctx.currentTime;
    const far = distance / (distance + 14);
    const level = distance ? 0.68 - 0.5 * far : 1;
    const gun = this.bus(level, 0.55 + far * 0.8);
    const pitch = random(0.91, 1.08) * (1 - 0.32 * far);
    // Supersonic snap, muzzle pressure, then the action cycling close to the ear.
    this.burst(gun, t, 5100 * pitch, 0.058, 0.88 - far * 0.6, 0.0004);
    this.burst(gun, t, 1350 * pitch, 0.22, 0.94);
    this.burst(gun, t + 0.003, 530 * pitch, 0.45, 1.2, 0.004, "lowpass");
    this.tone(gun, t, 186 * pitch, 48, 0.32, 0.48);
    if (!distance) {
      this.burst(gun, t + 0.033, 2800, 0.063, 0.25);
      this.burst(gun, t + 0.072, 3900, 0.046, 0.19);
      this.tone(gun, t + 0.072, 1570, 1490, 0.074, 0.034);
    }
  }

  step(sprint) {
    if (this.silent) return;
    this.left = !this.left;
    const foot = this.bus(sprint ? 0.9 : 0.6, 0.31, this.left ? -0.19 : 0.19);
    const t = this.ctx.currentTime;
    this.tone(foot, t, random(99, 125), 47, 0.19, 0.145, 0.006);
    this.burst(foot, t, random(340, 520), 0.18, 0.57, 0.004, "lowpass");
    this.burst(foot, t + 0.028, random(900, 1500), 0.21, 0.18, 0.018);
    this.burst(foot, t + 0.057, 3100, 0.23, 0.063, 0.044);
    this.tone(foot, t + random(0.08, 0.12), 1820, 1650, 0.051, 0.011);
  }

  hit(kill) {
    if (this.silent) return;
    const t = this.ctx.currentTime;
    const impact = this.bus(0.8, 0.24);
    this.burst(impact, t, 2300, 0.11, 0.35);
    this.tone(impact, t, 360, 87, 0.14, 0.19);
    if (kill) {
      this.burst(impact, t + 0.056, 4200, 0.12, 0.28);
      this.tone(impact, t + 0.056, 1270, 1200, 0.29, 0.071);
    }
  }

  hurt() {
    if (this.silent) return;
    const t = this.ctx.currentTime;
    const body = this.bus(1, 0.12);
    this.burst(body, t, 720, 0.42, 0.83, 0.003, "lowpass");
    this.tone(body, t, 119, 38, 0.61, 0.37);
    this.tone(body, t + 0.18, 82, 45, 0.27, 0.14, 0.018);
  }

  reload() {
    if (this.silent) return;
    const t = this.ctx.currentTime;
    const gun = this.bus(0.75, 0.29, 0.17);
    this.burst(gun, t + 0.08, 1120, 0.55, 0.14, 0.08);
    this.burst(gun, t + 0.5, 1700, 0.34, 0.2, 0.13);
    for (const [delay, hz] of [[0, 3100], [0.11, 1240], [0.64, 780], [0.69, 2300], [0.96, 1700], [1.05, 3500]]) {
      this.burst(gun, t + delay, hz, 0.098, 0.42);
      this.tone(gun, t + delay, hz * 0.53, hz * 0.48, 0.132, 0.047);
    }
  }

  end(win) {
    if (this.silent) return;
    const t = this.ctx.currentTime;
    const cue = this.bus(0.8, 1);
    this.tone(cue, t, 98, win ? 98 : 34, 2.2, 0.25, 0.04);
    this.tone(cue, t + 0.15, 196, win ? 196 : 62, 1.9, 0.1, 0.09);
    if (win) this.tone(cue, t + 0.34, 294, 294, 2.1, 0.08, 0.1);
  }
}
