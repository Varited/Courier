/**
 * Everything loose in the air during the welcome: ribbons behind whatever is
 * flying, rings where it lands, and paper thrown out of the envelope. Drawn on
 * one canvas over the whole window, which on the desktop is over everything.
 */

const RED = '#e8483d';
const BLUE = '#3b74f0';
const PAPER = '#fdfcf8';
const RIBBON_LIFE = 0.5;

interface Knot {
  x: number;
  y: number;
  angle: number;
  born: number;
}

interface Ring {
  x: number;
  y: number;
  born: number;
  life: number;
  reach: number;
  color: string;
}

interface Scrap {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  spin: number;
  turn: number;
  tumble: number;
  color: string;
  letter: boolean;
  born: number;
  life: number;
}

export class Sky {
  private knots: Knot[] = [];
  private rings: Ring[] = [];
  private scraps: Scrap[] = [];
  private frame = 0;
  private last = 0;
  private readonly pen: CanvasRenderingContext2D | null;

  constructor(private readonly canvas: HTMLCanvasElement) {
    // jsdom has the element but not the drawing.
    this.pen = typeof Path2D === 'undefined' ? null : canvas.getContext('2d');
  }

  /** Marks a point the ribbons pass through. Heading in degrees. */
  trail(x: number, y: number, angle: number): void {
    this.knots.push({ x, y, angle: (angle * Math.PI) / 180, born: performance.now() / 1000 });
    this.wake();
  }

  ring(x: number, y: number, reach: number, color = '#ffffff', delay = 0): void {
    this.rings.push({ x, y, reach, color, born: performance.now() / 1000 + delay, life: 0.8 });
    this.wake();
  }

  burst(x: number, y: number, count: number, force: number): void {
    const born = performance.now() / 1000;
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = force * (0.35 + Math.random() * 0.85);
      const letter = i % 7 === 0;
      this.scraps.push({
        x,
        y,
        vx: Math.cos(angle) * speed * 1.25,
        vy: Math.sin(angle) * speed - force * 0.42,
        size: letter ? 24 + Math.random() * 12 : 7 + Math.random() * 8,
        spin: (Math.random() - 0.5) * 9,
        turn: Math.random() * 6,
        tumble: 4 + Math.random() * 9,
        color: [RED, BLUE, PAPER][i % 3],
        letter,
        born,
        life: 1.9 + Math.random() * 1.2,
      });
    }
    this.wake();
  }

  stop(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.knots = [];
    this.rings = [];
    this.scraps = [];
  }

  private wake(): void {
    if (this.frame || !this.pen) return;
    this.last = performance.now() / 1000;
    this.frame = requestAnimationFrame(this.paint);
  }

  private readonly paint = (): void => {
    const pen = this.pen!;
    const now = performance.now() / 1000;
    const dt = Math.min(0.05, now - this.last);
    this.last = now;
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const [w, h] = [this.canvas.clientWidth, this.canvas.clientHeight];
    if (this.canvas.width !== Math.round(w * scale) || this.canvas.height !== Math.round(h * scale)) {
      this.canvas.width = Math.round(w * scale);
      this.canvas.height = Math.round(h * scale);
    }
    pen.setTransform(scale, 0, 0, scale, 0, 0);
    pen.clearRect(0, 0, w, h);

    this.knots = this.knots.filter((knot) => now - knot.born < RIBBON_LIFE);
    this.rings = this.rings.filter((ring) => now - ring.born < ring.life);
    this.scraps = this.scraps.filter((scrap) => now - scrap.born < scrap.life && scrap.y < h + 60);
    this.drawRibbon(pen, now, RED, -1);
    this.drawRibbon(pen, now, BLUE, 1);
    for (const ring of this.rings) this.drawRing(pen, now, ring);
    for (const scrap of this.scraps) this.drawScrap(pen, now, dt, scrap);
    pen.globalAlpha = 1;

    const alive = this.knots.length + this.rings.length + this.scraps.length > 0;
    this.frame = alive ? requestAnimationFrame(this.paint) : 0;
  };

  /** A strip that starts at full width behind the flyer and flutters to nothing. */
  private drawRibbon(pen: CanvasRenderingContext2D, now: number, color: string, side: number): void {
    if (this.knots.length < 3) return;
    const edge = (sign: number) =>
      this.knots.map((knot) => {
        const age = (now - knot.born) / RIBBON_LIFE;
        const flutter = Math.sin(knot.born * 26 + side) * 13 * age;
        const across = side * (6 + 5 * age) + flutter + sign * 4.6 * (1 - age);
        return [knot.x - Math.sin(knot.angle) * across, knot.y + Math.cos(knot.angle) * across] as const;
      });
    pen.beginPath();
    for (const [x, y] of edge(-1)) pen.lineTo(x, y);
    for (const [x, y] of edge(1).reverse()) pen.lineTo(x, y);
    pen.closePath();
    pen.globalAlpha = 0.95;
    pen.fillStyle = color;
    pen.fill();
  }

  private drawRing(pen: CanvasRenderingContext2D, now: number, ring: Ring): void {
    const age = (now - ring.born) / ring.life;
    if (age < 0) return;
    const out = 1 - (1 - age) ** 3;
    pen.globalAlpha = (1 - age) ** 1.5 * 0.9;
    pen.strokeStyle = ring.color;
    pen.lineWidth = 1 + 15 * (1 - age) ** 2;
    pen.beginPath();
    pen.arc(ring.x, ring.y, Math.max(1, ring.reach * out), 0, Math.PI * 2);
    pen.stroke();
  }

  private drawScrap(pen: CanvasRenderingContext2D, now: number, dt: number, scrap: Scrap): void {
    // Paper: thrown hard, stopped fast by the air, then drifting down.
    const drag = Math.exp(-2.6 * dt);
    scrap.vx = scrap.vx * drag + Math.sin(now * 3 + scrap.tumble) * 26 * dt;
    scrap.vy = scrap.vy * drag + 620 * dt;
    scrap.x += scrap.vx * dt;
    scrap.y += scrap.vy * dt;
    scrap.turn += scrap.spin * dt;
    const age = (now - scrap.born) / scrap.life;
    const facing = Math.cos(now * scrap.tumble + scrap.size);
    pen.save();
    pen.globalAlpha = Math.min(1, (1 - age) * 3.5);
    pen.translate(scrap.x, scrap.y);
    pen.rotate(scrap.turn);
    pen.scale(1, Math.max(0.08, Math.abs(facing)));
    const { size } = scrap;
    if (scrap.letter) {
      const tall = size * 0.68;
      pen.fillStyle = scrap.color === PAPER ? BLUE : scrap.color;
      pen.fillRect(-size / 2, -tall / 2, size, tall);
      pen.fillStyle = PAPER;
      pen.fillRect(-size / 2 + 2, -tall / 2 + 2, size - 4, tall - 4);
      pen.strokeStyle = '#8c9ab0';
      pen.lineWidth = 1.2;
      pen.beginPath();
      pen.moveTo(-size / 2 + 2, -tall / 2 + 2);
      pen.lineTo(0, tall * 0.08);
      pen.lineTo(size / 2 - 2, -tall / 2 + 2);
      pen.stroke();
    } else {
      pen.fillStyle = scrap.color;
      pen.fillRect(-size / 2, -size * 0.3, size, size * 0.6);
    }
    pen.restore();
  }
}
