import { useEffect, useMemo, useRef, useState } from 'react';
import type { Track } from '../../../shared/types';
import { upscaleThumb } from '../../../shared/thumbs';
import { useStore } from '../store';

/**
 * The cover burning off between two tracks.
 *
 * A plain dissolve reads as a cross-fade; fire needs three things a mask
 * cannot give: a front that climbs instead of fading evenly, paper that chars
 * a beat before it disappears, and a hot edge that throws sparks. All three
 * live in the fragment shader, so the whole transition is one draw call a
 * frame and nothing is layered over the record's own rotation.
 */

const BURN_MS = 1150;

const VERTEX_SHADER = [
  'attribute vec2 aPos;',
  'varying vec2 vUv;',
  'void main() {',
  '  vUv = aPos * 0.5 + 0.5;',
  '  gl_Position = vec4(aPos, 0.0, 1.0);',
  '}'
].join('\n');

const FRAGMENT_SHADER = [
  'precision highp float;',
  'varying vec2 vUv;',
  'uniform sampler2D uOld;',
  'uniform sampler2D uNew;',
  'uniform float uT;',
  'uniform float uSeed;',
  '',
  'float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }',
  'float vnoise(vec2 p) {',
  '  vec2 i = floor(p);',
  '  vec2 f = fract(p);',
  '  f = f * f * (3.0 - 2.0 * f);',
  '  float a = hash(i);',
  '  float b = hash(i + vec2(1.0, 0.0));',
  '  float c = hash(i + vec2(0.0, 1.0));',
  '  float d = hash(i + vec2(1.0, 1.0));',
  '  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);',
  '}',
  'float fbm(vec2 p) {',
  '  float v = 0.0;',
  '  float a = 0.5;',
  '  for (int i = 0; i < 5; i++) { v += a * vnoise(p); p *= 2.03; a *= 0.5; }',
  '  return v;',
  '}',
  '',
  'void main() {',
  '  // a tall, ragged front: low-frequency noise biased toward the bottom edge',
  '  float n = fbm(vUv * 4.6 + uSeed);',
  '  n = n * 0.58 + (1.0 - vUv.y) * 0.5;',
  '  float front = mix(-0.06, 1.2, uT);',
  '  float d = n - front;',
  '  float oldness = smoothstep(-0.028, 0.028, d);',
  '  float charM = smoothstep(0.11, 0.0, abs(d));',
  '',
  '  // the sheet lifts and warps as it goes',
  '  vec2 warp = vUv + vec2(0.006 * charM * (n - 0.5), 0.02 * charM * (1.0 - uT));',
  '  vec3 oldC = texture2D(uOld, clamp(warp, 0.001, 0.999)).rgb;',
  '  vec3 newC = texture2D(uNew, vUv).rgb;',
  '  oldC *= 1.0 - charM * 0.94;',
  '',
  '  vec3 ember = mix(vec3(1.0, 0.16, 0.02), vec3(1.0, 0.83, 0.45), pow(charM, 2.0));',
  '  float glow = pow(charM, 2.0) * 1.55;',
  '',
  '  // sparks: fine noise dragged upward, only lit along the front',
  '  float sp = vnoise(vUv * vec2(90.0, 170.0) + vec2(uSeed * 13.0, -uT * 5.0));',
  '  sp = pow(smoothstep(0.86, 1.0, sp), 3.0);',
  '',
  '  vec3 col = mix(newC, oldC, oldness);',
  '  col += ember * glow;',
  '  col += vec3(1.0, 0.66, 0.28) * sp * charM * 1.3;',
  '  gl_FragColor = vec4(min(col, vec3(1.0)), 1.0);',
  '}'
].join('\n');

type Burn = {
  gl: WebGLRenderingContext;
  program: WebGLProgram;
  buffer: WebGLBuffer | null;
  uT: WebGLUniformLocation | null;
  uSeed: WebGLUniformLocation | null;
  seed: number;
  textures: WebGLTexture[];
};

function compile(gl: WebGLRenderingContext, kind: number, source: string): WebGLShader | null {
  const shader = gl.createShader(kind);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.error('[burn] shader:', gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function linkProgram(gl: WebGLRenderingContext): WebGLProgram | null {
  const vs = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  if (!vs || !fs) return null;
  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error('[burn] link:', gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

function uploadArt(gl: WebGLRenderingContext, image: HTMLImageElement, unit: number): WebGLTexture | null {
  const texture = gl.createTexture();
  if (!texture) return null;
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

/** Decoded cover for the shader — a fresh request keeps the visible art CORS-free. */
function loadArt(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

export function BurnArt({
  track,
  className,
  onBurning
}: {
  track: Track;
  className: string;
  onBurning?: (burning: boolean) => void;
}) {
  const sources = useMemo(
    () =>
      [
        upscaleThumb(track.thumb),
        `https://i.ytimg.com/vi/${track.videoId}/maxresdefault.jpg`,
        `https://i.ytimg.com/vi/${track.videoId}/hqdefault.jpg`,
        `https://i.ytimg.com/vi/${track.videoId}/mqdefault.jpg`
      ].filter(Boolean) as string[],
    [track.videoId, track.thumb]
  );
  const [idx, setIdx] = useState(0);
  useEffect(() => setIdx(0), [sources]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const frameRef = useRef(0);
  const burnRef = useRef<Burn | null>(null);
  const shownRef = useRef<string | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      cancelAnimationFrame(frameRef.current);
      const canvas = canvasRef.current;
      const gl = canvas?.getContext('webgl');
      const burn = burnRef.current;
      if (gl && burn) {
        burn.textures.forEach((texture) => gl.deleteTexture(texture));
        gl.deleteProgram(burn.program);
      }
      burnRef.current = null;
    };
  }, []);

  const run = async (from: string, to: string) => {
    const canvas = canvasRef.current;
    if (!canvas || !alive.current) return;
    const [oldImage, newImage] = await Promise.all([loadArt(from), loadArt(to)]);
    if (!alive.current) return;
    if (!oldImage || !newImage) {
      // one side is not CORS-readable; the artwork still swaps, just without fire
      console.warn('[burn] skipped, cover not readable', from, '->', to);
      return;
    }

    // Compile/link the program ONCE and cache it on the canvas context --
    // recompiling shaders every track change cost a visible hitch. Later
    // burns only swap textures (and resize if the cover box moved).
    const cached = burnRef.current;
    const gl = cached?.gl ?? canvas.getContext('webgl', { alpha: false, antialias: false, depth: false });
    if (!gl) return;
    const program = cached?.program ?? (linkProgram(gl) as WebGLProgram | null);
    if (!program) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = Math.max(64, Math.round((canvas.clientWidth || 320) * dpr));
    if (canvas.width !== size || canvas.height !== size) {
      canvas.width = size;
      canvas.height = size;
      gl.viewport(0, 0, size, size);
    }

    let buffer = cached?.buffer ?? null;
    if (!buffer) {
      buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const aPos = gl.getAttribLocation(program, 'aPos');
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    } else {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    }

    const oldTexture = uploadArt(gl, oldImage, 0);
    const newTexture = uploadArt(gl, newImage, 1);
    if (!oldTexture || !newTexture) return;

    gl.useProgram(program);
    gl.uniform1i(gl.getUniformLocation(program, 'uOld'), 0);
    gl.uniform1i(gl.getUniformLocation(program, 'uNew'), 1);
    const uT = cached?.uT ?? gl.getUniformLocation(program, 'uT');
    const uSeed = cached?.uSeed ?? gl.getUniformLocation(program, 'uSeed');
    const seed = Math.random() * 12;
    gl.uniform1f(uSeed, seed);

    if (cached) cached.textures.forEach((texture) => gl.deleteTexture(texture));
    burnRef.current = { gl, program, buffer, uT, uSeed, seed, textures: [oldTexture, newTexture] };

    canvas.classList.add('is-burning');
    onBurning?.(true);
    const started = performance.now();

    const frame = (now: number) => {
      if (!alive.current) return;
      const p = Math.min(1, (now - started) / BURN_MS);
      const eased = p * p * (3 - 2 * p);
      gl.uniform1f(uT, eased);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (p < 1) {
        frameRef.current = requestAnimationFrame(frame);
      } else {
        canvas.classList.remove('is-burning');
        onBurning?.(false);
      }
    };
    frameRef.current = requestAnimationFrame(frame);
  };

  const handleLoad = (event: React.SyntheticEvent<HTMLImageElement>) => {
    const element = event.currentTarget;
    const next = element.currentSrc || element.src;
    const previous = shownRef.current;
    shownRef.current = next;
    if (!previous || previous === next) return;
    if (!useStore.getState().blurEffects) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    void run(previous, next);
  };

  return (
    <>
      <img
        className={className}
        src={sources[Math.min(idx, sources.length - 1)]}
        onLoad={handleLoad}
        onError={() => setIdx((value) => value + 1)}
        draggable={false}
        alt=""
      />
      <canvas ref={canvasRef} className="np-disc-burn" aria-hidden="true" />
    </>
  );
}