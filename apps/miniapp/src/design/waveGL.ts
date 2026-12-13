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

void main(){
  vec2 uv = 1.18 * (gl_FragCoord.xy - 0.5 * res) / (0.5 * min(res.x, res.y));
  float r = length(uv);
  vec2 dir = uv / max(r, 1e-4);

  // Domain-warped flow field: two layers of noise feeding each other give slow, liquid swirls.
  vec2 q = vec2(snoise(uv * 0.65 + vec2(t * 0.13, -t * 0.10)), snoise(uv * 0.65 + vec2(-t * 0.11, t * 0.12) + 5.2));
  float flow = snoise(uv * 0.9 + q * 0.7 + vec2(t * 0.07, 0.0));
  // Edge: only broad lobes (sampled on the unit circle, seamless), no spikes -> smooth silhouette.
  float lobes = snoise(dir * 0.9 + vec2(t * 0.16, t * 0.12)) + 0.35 * snoise(dir * 1.7 - vec2(t * 0.2, -t * 0.05));
  float breathe = 0.035 * sin(t * 1.4) + 0.02 * sin(t * 2.3 + 1.0);
  float outer = smoothstep(0.2, 0.95, r);
  float rr = r * (1.0 - 0.12 * kick - breathe) - 0.06 * q.x - 0.11 * lobes * outer;

  // Palette: white core, pink, blue — crisp transitions so each colour reads clearly. mood tints it.
  float warm = clamp(mood, 0.0, 1.0), cold = clamp(-mood, 0.0, 1.0);
  vec3 cWhite = vec3(1.0, 0.97, 0.99);
  vec3 cPink = mix(mix(vec3(1.0, 0.30, 0.62), vec3(1.0, 0.28, 0.50), warm), vec3(0.95, 0.42, 0.85), cold);
  vec3 cBlue = mix(vec3(0.16, 0.42, 1.0), vec3(0.10, 0.55, 1.0), cold);
  vec3 cDeep = vec3(0.12, 0.22, 0.95);

  // Colour regions follow the flow; narrow transitions keep the edges between colours visible.
  float band = rr + 0.10 * flow;
  vec3 col = cWhite;
  col = mix(col, cPink, smoothstep(0.31, 0.39, band));
  col = mix(col, cBlue, smoothstep(0.57, 0.65, band));
  col = mix(col, cDeep, smoothstep(0.80, 0.92, band) * 0.6);
  // Pink and blue islands swapping places inside the body.
  float isle = snoise(uv * 0.75 + q * 0.5 + vec2(-t * 0.09, t * 0.07) + 3.7);
  float inBody = smoothstep(0.38, 0.46, band) * (1.0 - smoothstep(0.86, 0.95, band));
  col = mix(col, cBlue, smoothstep(0.35, 0.45, isle) * inBody * (1.0 - smoothstep(0.57, 0.65, band)));
  col = mix(col, cPink, smoothstep(0.35, 0.45, -isle) * inBody * smoothstep(0.57, 0.65, band));
  // Subtle sheen.
  col += 0.06 * smoothstep(0.4, 1.0, flow) * (1.0 - outer);

  float alpha = 1.0 - smoothstep(0.58, 1.0, rr);
  alpha = alpha * alpha * (3.0 - 2.0 * alpha);
  alpha *= 1.0 - smoothstep(0.85, 1.2, r);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0) * alpha, alpha);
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
