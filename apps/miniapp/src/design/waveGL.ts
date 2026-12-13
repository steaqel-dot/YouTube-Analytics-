// GPU renderer for the hero wave: a soft, smooth body of flowing colour (white core, pink, blue
// with drifting pink/blue islands) whose edge is shaped by slow noise in polar coordinates and whose colour bands
// curl along a domain-warped flow field. One full-screen quad, one fragment shader.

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

// One colour mass: a soft-edged shape around centre c whose outline is low-frequency noise on the
// unit circle (seamless). Returns coverage 0..1; soft controls how feathered the edge is.
float mass(vec2 uv, vec2 c, float R, float amp, float seed, float soft){
  vec2 v = uv - c;
  float r = length(v);
  vec2 d = v / max(r, 1e-4);
  float n = 0.65 * snoise(d * 0.9 + vec2(t * 0.22 + seed, seed * 1.7))
          + 0.35 * snoise(d * 1.9 + vec2(seed * 2.3, -t * 0.28));
  float k = r / (R * (1.0 + amp * n));
  return 1.0 - smoothstep(1.0 - soft, 1.0 + soft, k);
}

void main(){
  vec2 uv = 1.1 * (gl_FragCoord.xy - 0.5 * res) / (0.5 * min(res.x, res.y));
  float r = length(uv);
  vec2 dir = uv / max(r, 1e-4);
  float cold = clamp(-mood, 0.0, 1.0), warm = clamp(mood, 0.0, 1.0);

  vec3 cPink = vec3(1.0, 0.17, 0.56);
  vec3 cHot = vec3(1.0, 0.36, 0.72);
  vec3 cBlue = vec3(0.52, 0.84, 1.0);
  vec3 cIce = vec3(0.80, 0.93, 1.0);
  vec3 cWhite = vec3(1.0, 0.98, 1.0);
  float sw = 1.0 + 0.08 * kick;

  vec3 col = vec3(0.0);
  float a = 0.0;

  // 1) Outer halo with soft radial rays (feathered, like motion blur outwards).
  float rays = 0.55 * snoise(dir * 6.5 + vec2(0.0, t * 0.12)) + 0.45 * snoise(dir * 13.0 - vec2(t * 0.15, 0.0));
  float halo = mass(uv, vec2(0.0), 0.80 * sw, 0.12 + 0.06 * rays, 11.0, 0.55);
  float hueH = 0.5 + 0.5 * snoise(dir * 1.2 + vec2(t * 0.1, 3.0));
  vec3 haloCol = mix(cBlue, cPink, smoothstep(0.25, 0.75, hueH));
  float ha = halo * 0.8;
  col = mix(col, haloCol, ha); a = a + ha * (1.0 - a);

  // 2) Large masses orbiting the centre and sliding over each other.
  float o1 = t * 0.23, o2 = -t * 0.19 + 2.2, o3 = t * 0.31 + 4.1;
  float mB = mass(uv, 0.24 * vec2(cos(o1), sin(o1)), (0.56 + 0.06 * cold) * sw, 0.22, 1.0, 0.34);
  col = mix(col, cBlue, mB * 0.95); a = a + mB * 0.95 * (1.0 - a);
  float mP = mass(uv, 0.26 * vec2(cos(o2), sin(o2)), (0.54 + 0.06 * warm) * sw, 0.24, 5.0, 0.32);
  col = mix(col, cPink, mP * 0.95); a = a + mP * 0.95 * (1.0 - a);
  float mI = mass(uv, 0.36 * vec2(cos(o3), sin(o3 * 1.2)), 0.30 * sw, 0.3, 9.0, 0.4);
  col = mix(col, mix(cIce, cHot, 0.5 + 0.5 * sin(t * 0.4)), mI * 0.8); a = a + mI * 0.8 * (1.0 - a);

  // 3) Bright core: the most solid layer, slightly off-centre, irregular but smooth.
  vec2 cc = 0.07 * vec2(cos(t * 0.37), sin(t * 0.29));
  float core = mass(uv, cc, 0.42 * sw, 0.2, 17.0, 0.2);
  vec3 coreCol = mix(cWhite, vec3(1.0, 0.86, 0.94), 0.5 + 0.5 * snoise(uv * 1.4 + vec2(t * 0.2, 0.0)));
  // Thin light folds inside the core.
  float fold = 1.0 - smoothstep(0.0, 0.09, abs(snoise(uv * 1.6 + vec2(t * 0.14, -t * 0.1))));
  coreCol = mix(coreCol, vec3(1.0), fold * 0.35);
  col = mix(col, coreCol, core); a = a + core * (1.0 - a);

  // 4) Occasional light flash drifting through the core.
  float fl = smoothstep(0.55, 0.95, 0.5 + 0.5 * sin(t * 0.33) * cos(t * 0.21));
  vec2 fc = 0.12 * vec2(cos(t * 0.5 + 1.0), sin(t * 0.43));
  float flash = mass(uv, fc, 0.16, 0.35, 23.0, 0.35) * fl;
  col = mix(col, vec3(1.0), flash * 0.85);

  a *= 1.0 - smoothstep(0.7, 1.15, r);
  gl_FragColor = vec4(col * a, a);
}`;

function compile(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { console.warn("wave shader:", gl.getShaderInfoLog(sh)); gl.deleteShader(sh); return null; }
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
