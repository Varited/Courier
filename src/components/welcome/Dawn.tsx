import { useReducedMotion, type MotionValue } from 'motion/react';
import { useEffect, useRef, useState } from 'react';

const VERTEX = `attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

/*
 * First light over the airfield. Noise bent by noise makes slow folds of
 * colour; `bloom` is how far the light has spread from the horizon, `paper`
 * how far the sheet has opened in the middle, and `flash` the age of a green
 * or red wave travelling out from the centre.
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
void main() {
  // CSS pixels from the middle, y up.
  vec2 px = (gl_FragCoord.xy - size * 0.5) / unit;
  vec2 view = size / unit;
  vec2 p = px / 420.0;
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

  // The light comes up from below the window, with a hot leading edge.
  float far = length(vec2(px.x * 0.75, px.y + view.y * 0.62)) / view.y + (f - 0.5) * 0.5;
  float front = bloom * 2.6 - 0.35;
  float lit = smoothstep(front, front - 0.55, far);
  float edge = smoothstep(0.34, 0.0, abs(far - front + 0.16)) * (1.0 - smoothstep(0.7, 1.0, bloom));
  c = mix(ink, c, lit) + mix(coral, peach, 0.55) * edge * 0.75;

  float d = length(px * vec2(1.0, 0.88));
  float hole = paper * (view.x < 600.0 ? 590.0 : 680.0);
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
  gl_FragColor = vec4(c, 1.0);
}`;

const TONES = { good: [0.05, 0.62, 0.4], bad: [0.86, 0.17, 0.14] } as const;

function toRgb(hex: string): [number, number, number] {
  const value = parseInt(hex.trim().replace('#', ''), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

/** Soft shapes survive a small canvas, and a small canvas spares the GPU. */
const SCALE = 0.7;

export interface Flash {
  id: number;
  tone: 'good' | 'bad';
}

/** The welcome's backdrop. Falls back to a still gradient without WebGL. */
export function Dawn({
  bloom,
  paper,
  flash,
  open,
}: {
  bloom: MotionValue<number>;
  paper: MotionValue<number>;
  flash: Flash | null;
  /** The sheet is meant to be open. Only the fallback needs telling. */
  open: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reduceMotion = useReducedMotion();
  const [flat, setFlat] = useState(false);
  const wave = useRef<{ tone: 'good' | 'bad'; at: number } | null>(null);

  useEffect(() => {
    wave.current = flash && !reduceMotion ? { tone: flash.tone, at: performance.now() } : null;
  }, [flash, reduceMotion]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const gl =
      canvas && typeof WebGLRenderingContext !== 'undefined'
        ? canvas.getContext('webgl', { antialias: false, alpha: false })
        : null;
    if (!canvas || !gl) {
      setFlat(true);
      return undefined;
    }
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
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      setFlat(true);
      return undefined;
    }
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, 'p');
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    const at = (name: string) => gl.getUniformLocation(program, name);
    const u = {
      size: at('size'),
      unit: at('unit'),
      time: at('time'),
      bloom: at('bloom'),
      paper: at('paper'),
      flash: at('flash'),
      tone: at('tone'),
      sheet: at('sheet'),
    };

    // The sheet's colour glides between day and night instead of snapping.
    let wanted = [1, 1, 1];
    let sheet: number[] | null = null;
    const readTheme = () => {
      wanted = toRgb(getComputedStyle(document.documentElement).getPropertyValue('--sheet'));
      sheet ??= wanted;
    };
    const fit = () => {
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * SCALE));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * SCALE));
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    let frame = 0;
    const paint = (now: number) => {
      frame = requestAnimationFrame(paint);
      sheet = (sheet ?? wanted).map((value, i) => value + (wanted[i] - value) * 0.14);
      const age = wave.current ? (now - wave.current.at) / 1500 : 1;
      if (age >= 1) wave.current = null;
      gl.uniform2f(u.size, canvas.width, canvas.height);
      gl.uniform1f(u.unit, SCALE);
      gl.uniform1f(u.time, reduceMotion ? 12 : 12 + now / 1000);
      gl.uniform1f(u.bloom, bloom.get());
      gl.uniform1f(u.paper, paper.get());
      gl.uniform1f(u.flash, Math.min(1, Math.max(0, age)));
      gl.uniform3f(u.tone, ...(TONES[wave.current?.tone ?? 'good'] as readonly [number, number, number]));
      gl.uniform3f(u.sheet, sheet[0], sheet[1], sheet[2]);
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
      resize.disconnect();
      theme.disconnect();
    };
  }, [bloom, paper, reduceMotion]);

  return (
    <div aria-hidden="true" className="absolute inset-0 bg-[#060c1b]">
      {flat ? (
        <div className="dawn-flat h-full w-full" data-open={open} />
      ) : (
        <canvas ref={canvasRef} className="h-full w-full" />
      )}
    </div>
  );
}
