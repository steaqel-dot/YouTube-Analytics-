// GPU renderer for the hero wave: a soft "sun" of flowing colour (yellow core, orange/pink/magenta
// body, violet and cyan petals) whose edge is shaped by animated noise in polar coordinates, so it
// breathes, grows lobes and throws soft rays. One full-screen quad, one fragment shader.

export interface WaveState { t: number; kick: number; mood: number; energy: number }

const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `
precision mediump float;
uniform vec2 res;
uniform float t;
uniform float kick;
uniform float mood;

vec3 mod289(vec3 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec2 mod289(vec2 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 permute(vec3 x){ return mod289(((x * 34.0) + 1.0) * x); }
float snoise(vec2 v){
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod289(i);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m; m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

void main(){
  vec2 uv = 1.18 * (gl_FragCoord.xy - 0.5 * res) / (0.5 * min(res.x, res.y));
  float r = length(uv);
  vec2 dir = uv / max(r, 1e-4);

  // Smooth body warp + large lobes + finer rays (sampled on the unit circle, so seamless around).
  float w1 = snoise(uv * 1.1 + vec2(t * 0.11, -t * 0.09));
  float w2 = snoise(uv * 2.2 - vec2(t * 0.16, t * 0.13) + w1 * 0.6);
  float lobes = snoise(dir * 1.2 + vec2(t * 0.10, t * 0.07)) + 0.45 * snoise(dir * 2.1 - vec2(t * 0.14, 0.0));
  float rays = snoise(dir * 5.0 + vec2(0.0, t * 0.18)) * 0.7 + snoise(dir * 9.0 - vec2(t * 0.2, 0.0)) * 0.3;
  float outer = smoothstep(0.25, 0.95, r);
  float rr = r * (1.0 - 0.10 * kick) - 0.09 * w1 - 0.03 * w2 - 0.12 * lobes * outer - 0.012 * rays * outer;

  // Palette from the core outwards. mood > 0 warmer, mood < 0 cooler.
  float warm = clamp(mood, 0.0, 1.0), cold = clamp(-mood, 0.0, 1.0);
  vec3 cCore = mix(vec3(1.0, 0.90, 0.16), vec3(0.85, 0.93, 1.0), cold);
  vec3 cOrange = mix(vec3(1.0, 0.62, 0.12), vec3(0.62, 0.55, 1.0), cold);
  vec3 cPink = mix(vec3(1.0, 0.24, 0.72), vec3(1.0, 0.18, 0.45), warm * 0.5);
  vec3 cViolet = mix(vec3(0.58, 0.36, 1.0), vec3(0.32, 0.42, 1.0), cold);
  vec3 cCyan = mix(vec3(0.20, 0.95, 0.95), vec3(0.25, 0.6, 1.0), cold);

  vec3 col = cCore;
  col = mix(col, cOrange, smoothstep(0.26, 0.50, rr + 0.04 * w2));
  col = mix(col, cPink, smoothstep(0.42, 0.64, rr));
  col = mix(col, cViolet, smoothstep(0.60, 0.82, rr) * 0.7);
  // Cyan petals drifting through the outer band.
  float petals = smoothstep(0.05, 0.8, snoise(uv * 0.95 + vec2(-t * 0.1, t * 0.08) + 3.7));
  col = mix(col, cCyan, petals * smoothstep(0.46, 0.74, rr));
  // Gentle highlight streaks inside the core.
  col += 0.08 * snoise(uv * 3.0 + vec2(t * 0.2, 0.0)) * (1.0 - outer);

  float alpha = 1.0 - smoothstep(0.56, 1.02, rr);
  alpha = alpha * alpha * (3.0 - 2.0 * alpha);
  alpha *= 1.0 - smoothstep(0.85, 1.2, r);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0) * alpha, alpha);
}`;

function compile(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { gl.deleteShader(sh); return null; }
  return sh;
}

/** Sets up WebGL on the canvas; returns a draw function, or null when WebGL is unavailable. */
export function createWaveGL(canvas: HTMLCanvasElement, pixels: number): ((s: WaveState) => void) | null {
  const gl = canvas.getContext("webgl", { premultipliedAlpha: true, alpha: true, antialias: false })
    ?? (canvas.getContext("experimental-webgl") as WebGLRenderingContext | null);
  if (!gl) return null;
  const vs = compile(gl, gl.VERTEX_SHADER, VERT), fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, "p");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  canvas.width = pixels;
  canvas.height = pixels;
  gl.viewport(0, 0, pixels, pixels);
  const uRes = gl.getUniformLocation(prog, "res"), uT = gl.getUniformLocation(prog, "t");
  const uKick = gl.getUniformLocation(prog, "kick"), uMood = gl.getUniformLocation(prog, "mood");
  gl.uniform2f(uRes, pixels, pixels);
  gl.clearColor(0, 0, 0, 0);
  return (s) => {
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(uT, s.t);
    gl.uniform1f(uKick, s.kick);
    gl.uniform1f(uMood, s.mood);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
}
