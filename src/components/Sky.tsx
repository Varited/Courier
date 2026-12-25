import { useReducedMotionConfig } from 'motion/react';
import { useEffect, useRef } from 'react';

const VERTEX = `attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

/*
 * A stamp engraver's sky: clouds are bare paper, and the sky around them is
 * ruled with fine lines that thicken with depth.
 */
const FRAGMENT = `
precision highp float;
uniform vec2 size;
uniform float time;
uniform float ratio;
uniform vec3 ink;
uniform float strength;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
// Folding the noise turns soft hills into rounded, billowing tops.
float puff(vec2 p) {
  float v = 0.0, a = 0.5;
  v += 0.62 * noise(p * 0.8);
  p = p * 2.1 + 7.3;
  a = 0.24;
  for (int i = 0; i < 3; i++) {
    v += a * (1.0 - abs(2.0 * noise(p) - 1.0));
    p = p * 2.05 + 3.1;
    a *= 0.5;
  }
  return v;
}
void main() {
  vec2 px = gl_FragCoord.xy / ratio;
  vec2 view = size / ratio;
  float up = px.y / view.y;
  vec2 p = vec2(px.x / 300.0, px.y / 150.0);
  float drift = time * 0.03;
  float cloud = puff(p + vec2(drift, 0.0));
  float below = puff(p + vec2(drift, 0.16));
  float bare = smoothstep(0.60, 0.615, cloud);
  // The underside of a cloud gets its own short ruling, so it has weight.
  float under = bare * smoothstep(0.0, 0.10, below - cloud) * 0.20;
  float width = mix(mix(0.10, 0.30, up), under, bare);
  float edge = abs(fract(px.y / 5.0) - 0.5) * 2.0;
  float soft = 0.40 / ratio;
  float on = smoothstep(1.0 - width - soft, 1.0 - width + soft, edge) * step(0.03, width);
  float rim = (1.0 - smoothstep(0.0, 0.012, abs(cloud - 0.6075))) * 0.9;
  float fade = smoothstep(0.0, 0.4, up);
  // Quieter behind the headline.
  float words = 1.0 - 0.72 * smoothstep(1.0, 0.35, length(vec2(px.x / 560.0, (view.y - px.y) / 250.0)));
  float a = max(on, rim) * strength * fade * words;
  gl_FragColor = vec4(ink * a, a);
}`;

function toRgb(hex: string): [number, number, number] {
  const value = parseInt(hex.trim().replace('#', ''), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

/** Purely decorative. Draws at 30fps, stops when hidden, stays blank without WebGL. */
export function Sky({ hurried = false }: { hurried?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reduceMotion = useReducedMotionConfig();
  const pace = useRef(1);
  pace.current = hurried ? 7 : 1;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof WebGLRenderingContext === 'undefined') return undefined;
    const gl = canvas.getContext('webgl', { antialias: false, powerPreference: 'low-power' });
    if (!gl) return undefined;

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
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return undefined;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, 'p');
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    const at = (name: string) => gl.getUniformLocation(program, name);
    const uniforms = {
      size: at('size'),
      time: at('time'),
      ratio: at('ratio'),
      ink: at('ink'),
      strength: at('strength'),
    };

    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    let time = 40;
    let speed = 1;
    let last = 0;
    let frame = 0;

    const paint = () => {
      gl.uniform2f(uniforms.size, canvas.width, canvas.height);
      gl.uniform1f(uniforms.time, time);
      gl.uniform1f(uniforms.ratio, ratio);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const readTheme = () => {
      const style = getComputedStyle(document.documentElement);
      gl.uniform3f(uniforms.ink, ...toRgb(style.getPropertyValue('--sky-line')));
      gl.uniform1f(uniforms.strength, Number(style.getPropertyValue('--sky-alpha')));
      paint();
    };
    const fit = () => {
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * ratio));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * ratio));
      gl.viewport(0, 0, canvas.width, canvas.height);
      paint();
    };
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const gap = now - last;
      if (gap < 32) return;
      last = now;
      speed += (pace.current - speed) * 0.06;
      time += Math.min(gap, 100) * 0.001 * speed;
      paint();
    };
    const resume = () => {
      cancelAnimationFrame(frame);
      if (!reduceMotion && !document.hidden) frame = requestAnimationFrame(tick);
    };

    const resize = new ResizeObserver(fit);
    resize.observe(canvas);
    const theme = new MutationObserver(readTheme);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    document.addEventListener('visibilitychange', resume);
    fit();
    readTheme();
    resume();

    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      theme.disconnect();
      document.removeEventListener('visibilitychange', resume);
    };
  }, [reduceMotion]);

  return <canvas ref={canvasRef} aria-hidden="true" className="absolute inset-0 h-full w-full" />;
}
