import { useReducedMotionConfig, type MotionValue } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import type { Jelly } from '../../lib/jelly';

const VERTEX = `attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

/*
 * First light over the airfield. Noise bent by noise makes slow folds of
 * colour; `bloom` is how far the light has spread from the middle, `paper` how
 * far the sheet has opened, and `flash` the age of a green or red wave. All of
 * it is cut to the shape of the jelly, whose edge catches the light while wet.
 */
const FRAGMENT = `
precision highp float;
uniform vec2 size;
uniform float unit;
uniform float time;
uniform float bloom;
uniform float paper;
uniform float flash;
uniform vec3 tone;
uniform vec3 sheet;
uniform vec2 half_size;
uniform vec2 offset;
uniform float corner;
uniform vec2 waves[5];
uniform float wet;
uniform float pill;
uniform float shade;
uniform vec3 pointer;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
// Signed distance to the edge, in CSS pixels. Negative inside.
float edge_at(vec2 q) {
  vec2 n = q / half_size;
  float angle = atan(n.y, n.x);
  float bulge = 0.0;
  for (int i = 0; i < 5; i++) {
    float k = float(i) + 2.0;
    bulge += dot(waves[i], vec2(cos(k * angle), sin(k * angle)));
  }
  vec2 w = abs(q) - half_size + corner;
  float box = length(max(w, 0.0)) + min(max(w.x, w.y), 0.0) - corner;
  // The waves belong to the edge. In the middle their angle means nothing.
  return box - bulge * smoothstep(0.15, 0.8, length(n));
}
void main() {
  // CSS pixels from the middle, y up.
  vec2 px = (gl_FragCoord.xy - size * 0.5) / unit - offset;
  float rim = edge_at(px);
  float inside = smoothstep(0.75, -0.75, rim * unit);
  float under = shade * 0.62 / (1.0 + exp((edge_at(px + vec2(0.0, 14.0)) + 4.0) / 15.0));
  if (inside <= 0.0) {
    gl_FragColor = vec4(vec3(0.01, 0.02, 0.05) * under, under);
    return;
  }
  vec2 view = half_size * 2.0;
  vec2 p = px / 420.0;
  // The colour follows the pointer round, like a finger through oil.
  vec2 m = (px - pointer.xy) / 230.0;
  float near = exp(-dot(m, m)) * pointer.z;
  p += near * 0.42 * vec2(-m.y, m.x) - near * 0.16 * m;
  float t = time * 0.09;

  vec2 q = vec2(noise(p * 0.9 + vec2(t, -t * 0.6)), noise(p * 0.9 + vec2(5.2, 1.3 - t)));
  vec2 r = vec2(noise(p * 0.7 + 2.4 * q + vec2(1.7, t * 0.8)), noise(p * 0.7 + 2.4 * q + vec2(8.3 - t * 0.7, 2.8)));
  float f = noise(p * 0.6 + 2.2 * r);

  vec3 ink = vec3(0.022, 0.045, 0.105);
  vec3 navy = vec3(0.035, 0.105, 0.33);
  vec3 cobalt = vec3(0.10, 0.31, 0.86);
  vec3 sky = vec3(0.47, 0.69, 1.0);
  vec3 coral = vec3(0.94, 0.30, 0.24);
  vec3 peach = vec3(1.0, 0.71, 0.56);

  vec3 c = mix(navy, cobalt, smoothstep(0.18, 0.5, f));
  c = mix(c, sky, smoothstep(0.5, 0.82, f));
  float warm = smoothstep(0.52, 0.8, r.x) * smoothstep(0.75, 0.35, q.y);
  c = mix(c, coral, warm * 0.92);
  c = mix(c, peach, smoothstep(0.66, 0.92, r.x) * warm);
  // White words sit in the middle, so keep that part deep.
  vec2 words = (px + vec2(0.0, 40.0)) / vec2(400.0, 230.0);
  c = mix(c, navy, 0.86 * smoothstep(1.35, 0.35, length(words)));

  c += sky * near * 0.10;

  // The light comes out of the envelope in the middle, with a hot leading edge.
  float far = length(px * vec2(0.8, 1.0)) / 520.0 + (f - 0.5) * 0.5;
  float front = bloom * 2.6 - 0.35;
  float lit = smoothstep(front, front - 0.55, far);
  float edge = smoothstep(0.34, 0.0, abs(far - front + 0.16)) * (1.0 - smoothstep(0.7, 1.0, bloom));
  c = mix(ink, c, lit) + mix(coral, peach, 0.55) * edge * 0.75;

  float d = length(px * vec2(1.0, 0.88));
  float hole = paper * (view.x < 600.0 ? 590.0 : view.x < 1200.0 ? 860.0 : 680.0);
  float ragged = d + (f - 0.5) * 170.0 + (r.y - 0.5) * 90.0;
  float open = smoothstep(hole, hole - 170.0, ragged) * step(0.001, paper);
  c = mix(c, sheet, open);
  if (flash < 1.0) {
    // A bright front runs outwards and leaves a tint that drains away.
    float reach = pow(flash, 0.8) * 1150.0;
    float inside = smoothstep(reach + 30.0, reach - 60.0, ragged);
    float front = inside * smoothstep(reach - 420.0, reach, ragged);
    float left = pow(1.0 - flash, 1.6);
    c = mix(c, tone, clamp(front * 0.95 * sqrt(1.0 - flash) + inside * left * 0.42, 0.0, 1.0));
  }
  // Enough dither to keep long, dark ramps from banding.
  c += (hash(gl_FragCoord.xy) - 0.5) / 160.0 * (1.0 - open);
  // Wet edge: a bright line, lit from the upper left, and a soft fall-off in.
  float lip = smoothstep(-16.0, -1.0, rim);
  vec2 way = normalize(px / half_size + 0.0001);
  float light = 0.35 + 0.65 * max(0.0, dot(way, normalize(vec2(-0.6, 0.8))));
  c += (lip * lip * 0.75 * light + smoothstep(-70.0, 0.0, rim) * 0.12) * wet * (1.0 - open);
  // On the way out it cools to the colour of the pill it becomes.
  c = mix(c, vec3(0.043, 0.071, 0.125) + lip * lip * 0.22 * light, pill);
  float alpha = inside + under * (1.0 - inside);
  gl_FragColor = vec4(c * inside + vec3(0.01, 0.02, 0.05) * under * (1.0 - inside), alpha);
}`;

const TONES = { good: [0.05, 0.62, 0.4], bad: [0.86, 0.17, 0.14] } as const;

function toRgb(hex: string): [number, number, number] {
  const value = parseInt(hex.trim().replace('#', ''), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

/** Soft shapes survive a small canvas, and a small canvas spares the GPU. */
const SOFT = 0.7;
/** Room round a free-standing window for its ripples and its shadow. */
const MARGIN = 150;

export interface Flash {
  id: number;
  tone: 'good' | 'bad';
}

/**
 * The welcome's window: a jelly full of moving light. It also runs the clock,
 * so `onStep` is where anything riding on the jelly gets moved along with it.
 * Falls back to a still gradient of the same shape without WebGL.
 */
export function Dawn({
  jelly,
  free,
  awake,
  width,
  height,
  bloom,
  paper,
  pill,
  flash,
  open,
  onStep,
}: {
  jelly: Jelly;
  /** Standing on the desktop with its edges showing, not filling a page. */
  free: boolean;
  /** False keeps it still and hidden, but ready: the first frame is a slow one. */
  awake: boolean;
  width: number;
  height: number;
  bloom: MotionValue<number>;
  paper: MotionValue<number>;
  pill: MotionValue<number>;
  flash: Flash | null;
  /** The sheet is meant to be open. Only the fallback needs telling. */
  open: boolean;
  onStep: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const flatRef = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotionConfig();
  const [flat, setFlat] = useState(false);
  const wave = useRef<{ tone: 'good' | 'bad'; at: number } | null>(null);
  const step = useRef(onStep);
  step.current = onStep;
  const running = useRef(awake);
  running.current = awake;

  useEffect(() => {
    wave.current = flash && !reduceMotion ? { tone: flash.tone, at: performance.now() } : null;
  }, [flash, reduceMotion]);

  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      if (!running.current) {
        last = now;
        return;
      }
      jelly.advance(Math.max(0, now - last) / 1000);
      last = now;
      step.current();
    };
    const canvas = canvasRef.current;
    const gl =
      canvas && typeof WebGLRenderingContext !== 'undefined'
        ? canvas.getContext('webgl', { antialias: false, alpha: true, premultipliedAlpha: true })
        : null;
    const program = gl && link(gl);
    if (!canvas || !gl || !program) {
      setFlat(true);
      const plain = (now: number) => {
        frame = requestAnimationFrame(plain);
        tick(now);
        const box = flatRef.current;
        if (!box) return;
        box.style.width = `${jelly.halfWidth.value * 2}px`;
        box.style.height = `${jelly.halfHeight.value * 2}px`;
        box.style.borderRadius = `${jelly.radius}px`;
      };
      frame = requestAnimationFrame(plain);
      return () => cancelAnimationFrame(frame);
    }
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const vertex = gl.getAttribLocation(program, 'p');
    gl.enableVertexAttribArray(vertex);
    gl.vertexAttribPointer(vertex, 2, gl.FLOAT, false, 0, 0);
    const u = Object.fromEntries(
      [
        'size', 'unit', 'time', 'bloom', 'paper', 'flash', 'tone', 'sheet', 'half_size',
        'offset', 'corner', 'waves', 'wet', 'pill', 'shade', 'pointer',
      ].map((name) => [name, gl.getUniformLocation(program, name)]),
    );

    // The sheet's colour glides between day and night instead of snapping.
    let wanted = [1, 1, 1];
    let sheet: number[] | null = null;
    const readTheme = () => {
      wanted = toRgb(getComputedStyle(document.documentElement).getPropertyValue('--sheet'));
      sheet ??= wanted;
    };
    // An edge that shows has to be sharp. One that is off the page does not.
    const scale = free ? Math.min(1.5, window.devicePixelRatio || 1) : SOFT;
    const fit = () => {
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * scale));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * scale));
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    const finger = { x: 0, y: 0, strength: 0, want: 0, tx: 0, ty: 0 };
    const onPointer = (event: PointerEvent) => {
      const box = canvas.getBoundingClientRect();
      finger.tx = event.clientX - box.left - box.width / 2;
      finger.ty = box.height / 2 - (event.clientY - box.top);
      if (finger.want === 0) [finger.x, finger.y] = [finger.tx, finger.ty];
      finger.want = 1;
    };
    window.addEventListener('pointermove', onPointer);
    let wet = 1;
    let warm = false;
    const paint = (now: number) => {
      frame = requestAnimationFrame(paint);
      tick(now);
      if (!running.current && warm) return;
      warm = true;
      sheet = (sheet ?? wanted).map((value, i) => value + (wanted[i] - value) * 0.14);
      finger.x += (finger.tx - finger.x) * 0.1;
      finger.y += (finger.ty - finger.y) * 0.1;
      finger.strength += (finger.want - finger.strength) * 0.05;
      wet += ((jelly.settled ? 0 : 1) - wet) * 0.06;
      const age = wave.current ? (now - wave.current.at) / 1500 : 1;
      if (age >= 1) wave.current = null;
      gl.uniform2f(u.size, canvas.width, canvas.height);
      gl.uniform1f(u.unit, scale);
      gl.uniform1f(u.time, reduceMotion ? 12 : 12 + now / 1000);
      gl.uniform1f(u.bloom, bloom.get());
      gl.uniform1f(u.paper, paper.get());
      gl.uniform1f(u.flash, Math.min(1, Math.max(0, age)));
      gl.uniform3f(u.tone, ...(TONES[wave.current?.tone ?? 'good'] as readonly [number, number, number]));
      gl.uniform3f(u.sheet, sheet[0], sheet[1], sheet[2]);
      gl.uniform2f(u.half_size, jelly.halfWidth.value, jelly.halfHeight.value);
      gl.uniform2f(u.offset, jelly.x.value, -jelly.y.value);
      gl.uniform1f(u.corner, jelly.radius);
      gl.uniform2fv(u.waves, jelly.bulges());
      gl.uniform1f(u.wet, wet);
      gl.uniform1f(u.pill, pill.get());
      gl.uniform1f(u.shade, free ? 1 : pill.get());
      gl.uniform3f(u.pointer, finger.x, finger.y, reduceMotion ? 0 : finger.strength);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const resize = new ResizeObserver(fit);
    resize.observe(canvas);
    const theme = new MutationObserver(readTheme);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    readTheme();
    fit();
    frame = requestAnimationFrame(paint);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onPointer);
      resize.disconnect();
      theme.disconnect();
    };
  }, [bloom, free, jelly, paper, pill, reduceMotion]);

  const room = free ? MARGIN * 2 : 0;
  return (
    <div
      aria-hidden="true"
      className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center"
      style={{ width: width + room, height: height + room, visibility: awake ? 'visible' : 'hidden' }}
    >
      {flat ? (
        <div ref={flatRef} className="dawn-flat shrink-0" data-open={open} />
      ) : (
        <canvas ref={canvasRef} className="h-full w-full" />
      )}
    </div>
  );
}

function link(gl: WebGLRenderingContext): WebGLProgram | null {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
  console.warn('[courier] the welcome backdrop did not compile', gl.getProgramInfoLog(program));
  return null;
}
