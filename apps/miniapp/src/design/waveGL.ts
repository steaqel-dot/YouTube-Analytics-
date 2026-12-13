// GPU renderer for the hero wave: a glossy "liquid marble" surface in hot pink, baby blue and
// pearl white. Three layers of domain-warped noise drive each other (slow large flow -> medium
// flow -> surface relief), so colour masses stretch, curl and flow into one another instead of
// spreading from the centre. The relief is lit from the side for depth and pearly highlights.
// The surface edge is shaped by the same flow, so it slowly changes too. One quad, one shader.

export interface WaveState { t: number; kick: number; mood: number; energy: number }

const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`;

const fragSrc = (deriv: boolean) => `${deriv ? "#extension GL_OES_standard_derivatives : enable\n" : ""}
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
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

float fbm(vec2 p){
  float s = 0.0, a = 0.5;
  mat2 R = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 3; i++) { s += a * snoise(p); p = R * p * 1.9; a *= 0.45; }
  return s;
}

void main(){
  vec2 uv = (gl_FragCoord.xy - 0.5 * res) / res.y;
  vec2 p = uv * 0.75;
  float tt = mod(t, 1000.0);

  // Layer 1: slow, large-scale flow.
  vec2 q = vec2(fbm(p + vec2(0.0, tt * 0.07)), fbm(p + vec2(5.2, 1.3) - vec2(tt * 0.05, 0.0)));
  // Layer 2: medium flow, carried by layer 1 (this is what makes colours curl and stretch).
  vec2 r = vec2(fbm(p + 1.3 * q + vec2(1.7, 9.2) + tt * 0.09), fbm(p + 1.3 * q + vec2(8.3, 2.8) - tt * 0.07));
  // Layer 3: surface relief.
  vec2 hp = p + 1.1 * r + tt * 0.03;
  float h = fbm(hp);

  vec3 pink = vec3(1.0, 0.16, 0.55);
  vec3 blue = vec3(0.45, 0.80, 1.0);
  vec3 pearl = vec3(1.0, 0.97, 1.0);

  // Colour masses come from the flow field. Mood tilts the balance: rising = pinker, falling = bluer.
  float wp = smoothstep(-0.25, 0.35, r.x + 0.4 * q.y + 0.18 * mood);
  vec3 col = mix(blue, pink, wp);
  col = mix(col, pearl, smoothstep(0.05, 0.45, h + 0.3 * q.x));

  // Depth: light the relief from the side; folds catch light, valleys go deeper.
${deriv
  ? "  vec2 g = vec2(dFdx(h), dFdy(h)) * (res.y / 0.75) * 0.02;"
  : "  float e = 0.02; vec2 g = vec2(fbm(hp + vec2(e, 0.0)) - h, fbm(hp + vec2(0.0, e)) - h);"}
  vec3 n = normalize(vec3(-g / 0.02 * 0.35, 1.0));
  float lit = dot(n, normalize(vec3(-0.4, 0.6, 0.7)));
  col *= 0.8 + 0.25 * lit;
  col += pow(max(lit, 0.0), 40.0) * (0.25 + 0.2 * kick);

  // Organic edge driven by the same flow (not a circle, not a halo).
  float body = 0.47 + 0.12 * q.x + 0.08 * r.y + 0.02 * kick - length(uv * vec2(1.0, 1.1));
  float a = smoothstep(0.0, 0.06, body);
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
  const deriv = !!gl.getExtension("OES_standard_derivatives");
  const vs = compile(gl, gl.VERTEX_SHADER, VERT);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragSrc(deriv)) ?? (deriv ? compile(gl, gl.FRAGMENT_SHADER, fragSrc(false)) : null);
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
