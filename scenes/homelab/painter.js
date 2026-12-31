const PAD = 160;
const BLOOM = [
  { sigma: 8, weight: 0.55, level: 2 },
  { sigma: 24, weight: 0.62, level: 3 },
  { sigma: 64, weight: 0.42, level: 4 },
  { sigma: 190, weight: 0.13, level: 5 },
];
const STRIDE = 6;

const POINT_VERTEX = `#version 300 es
layout(location = 0) in vec2 position;
layout(location = 1) in float sigma;
layout(location = 2) in vec3 color;
uniform vec2 size;
out vec3 tint;
out float spread;
out float extent;
void main() {
  spread = sigma;
  extent = ceil(sigma * 7.0) + 2.0;
  gl_PointSize = extent;
  gl_Position = vec4(position / size * 2.0 - 1.0, 0.0, 1.0);
  tint = color / (6.2831853 * sigma * sigma);
}`;

const POINT_FRAGMENT = `#version 300 es
precision highp float;
in vec3 tint;
in float spread;
in float extent;
out vec4 result;
void main() {
  vec2 d = (gl_PointCoord - 0.5) * extent;
  result = vec4(tint * exp(-dot(d, d) / (2.0 * spread * spread)), 1.0);
}`;

const FULL_VERTEX = `#version 300 es
out vec2 uv;
void main() {
  uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}`;

const COPY = `#version 300 es
precision highp float;
uniform sampler2D source;
in vec2 uv;
out vec4 result;
void main() { result = texture(source, uv); }`;

const BLUR = `#version 300 es
precision highp float;
uniform sampler2D source;
uniform vec2 direction;
uniform float sigma;
in vec2 uv;
out vec4 result;
void main() {
  int reach = int(ceil(sigma * 3.0));
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int i = -reach; i <= reach; i++) {
    float w = exp(-float(i * i) / (2.0 * sigma * sigma));
    sum += texture(source, uv + direction * float(i)).rgb * w;
    total += w;
  }
  result = vec4(sum / total, 1.0);
}`;

const COMPOSE = `#version 300 es
precision highp float;
uniform sampler2D light;
uniform sampler2D bloom[4];
uniform float weights[4];
uniform vec2 screen;
uniform vec2 full;
uniform float pad;
uniform float gain;
in vec2 uv;
out vec4 result;
float noise(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float value(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(noise(i), noise(i + vec2(1.0, 0.0)), f.x), mix(noise(i + vec2(0.0, 1.0)), noise(i + 1.0), f.x), f.y);
}
float cloud(vec2 p) {
  float sum = 0.0;
  float share = 0.5;
  for (int i = 0; i < 6; i++) {
    sum += value(p) * share;
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.3;
    share *= 0.5;
  }
  return sum;
}
void main() {
  vec2 pixel = vec2(uv.x, 1.0 - uv.y) * screen;
  vec2 at = (pixel + pad) / full;
  vec3 c = texture(light, at).rgb;
  c += texture(bloom[0], at).rgb * weights[0];
  c += texture(bloom[1], at).rgb * weights[1];
  c += texture(bloom[2], at).rgb * weights[2];
  c += texture(bloom[3], at).rgb * weights[3];
  float x = uv.x * 2.0 - 1.0;
  float y = 1.0 - uv.y;
  float base = exp(-pow((y - 0.635) / 0.33, 2.0)) * (1.0 - 0.25 * x * x);
  c = c * gain + base * vec3(0.0022, 0.0105, 0.0215) + vec3(0.0006, 0.0014, 0.0030);
  vec2 q = vec2(uv.x, y * screen.y / screen.x);
  float warp = cloud(q * 2.1 + 4.0);
  float band = exp(-pow((q.y - 0.62 + (q.x - 0.5) * 0.55 + (warp - 0.5) * 0.35) / 0.3, 2.0));
  float veil = smoothstep(0.34, 0.86, cloud(q * 3.4 + warp * 1.6));
  c += gain * band * veil * mix(vec3(0.004, 0.013, 0.030), vec3(0.010, 0.012, 0.034), smoothstep(0.35, 0.7, warp));
  float lum = max(c.r, max(c.g, c.b));
  float mapped = 1.0 - exp(-lum * 1.55);
  float gray = (c.r + c.g + c.b) / 3.0;
  c = max(gray + (c - gray) * 1.22, 0.0);
  c = c / (max(c.r, max(c.g, c.b)) + 1e-6) * mapped;
  c += (1.0 - c) * pow(clamp((lum - 0.9) / 3.2, 0.0, 1.0), 0.8) * 0.97;
  c *= 1.0 - 0.28 * clamp(length(vec2(x * 0.75, (y - 0.6) * 1.5)) - 0.35, 0.0, 1.0);
  c = clamp(c, 0.0, 1.0);
  c = mix(c * 12.92, 1.055 * pow(max(c, 1e-9), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  c += (noise(pixel) - noise(pixel + 71.7)) / 255.0;
  result = vec4(c, 1.0);
}`;

export class Lights {
  #values = new Float32Array(1 << 20);
  #length = 0;

  add(x, y, sigma, color, amount = 1) {
    if (this.#length + STRIDE > this.#values.length) {
      const larger = new Float32Array(this.#values.length * 2);
      larger.set(this.#values);
      this.#values = larger;
    }
    this.#values.set([x, y, sigma, color[0] * amount, color[1] * amount, color[2] * amount], this.#length);
    this.#length += STRIDE;
  }

  disc(x, y, radius, sigma, color, count = Math.floor(60 + radius * radius * 5)) {
    const amount = (Math.PI * radius * radius) / count;
    for (let index = 0; index < count; index++) {
      const r = radius * Math.sqrt((index + 0.5) / count);
      const angle = (index + 0.5) * Math.PI * (3 - Math.sqrt(5));
      this.add(x + r * Math.cos(angle), y + r * Math.sin(angle), sigma, color, amount);
    }
  }

  get values() {
    return this.#values.subarray(0, this.#length);
  }

  get count() {
    return this.#length / STRIDE;
  }
}

export function createPainter(canvas, unit) {
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, preserveDrawingBuffer: true });
  if (!gl) throw new Error("WebGL 2 is not available");
  if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("this browser cannot draw to float textures");
  const precise = Boolean(gl.getExtension("EXT_float_blend") && gl.getExtension("OES_texture_float_linear"));

  const compile = (vertex, fragment) => {
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`shader: ${gl.getProgramInfoLog(program)}`);
    return { program, at: (name) => gl.getUniformLocation(program, name) };
  };

  const target = (width, height) => {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, precise ? gl.RGBA32F : gl.RGBA16F, width, height);
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) {
      gl.texParameteri(gl.TEXTURE_2D, name, value);
    }
    const buffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("float textures are not supported");
    return { texture, buffer, width, height };
  };

  const pad = Math.ceil((PAD * unit) / 32) * 32;
  const round = (value) => Math.ceil(value / 32) * 32;
  const width = round(canvas.width + 2 * pad);
  const height = round(canvas.height + 2 * pad);
  const points = compile(POINT_VERTEX, POINT_FRAGMENT);
  const copy = compile(FULL_VERTEX, COPY);
  const blur = compile(FULL_VERTEX, BLUR);
  const compose = compile(FULL_VERTEX, COMPOSE);
  const light = target(width, height);
  const levels = Array.from({ length: 5 }, (_, index) => target(width >> (index + 1), height >> (index + 1)));
  const blooms = BLOOM.map(({ level }) => [target(width >> level, height >> level), target(width >> level, height >> level)]);

  const quad = gl.createVertexArray();
  const cloud = gl.createVertexArray();
  const buffer = gl.createBuffer();
  gl.bindVertexArray(cloud);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  for (const [index, size, offset] of [[0, 2, 0], [1, 1, 8], [2, 3, 12]]) {
    gl.enableVertexAttribArray(index);
    gl.vertexAttribPointer(index, size, gl.FLOAT, false, STRIDE * 4, offset);
  }

  const bind = (slot, texture) => {
    gl.activeTexture(gl.TEXTURE0 + slot);
    gl.bindTexture(gl.TEXTURE_2D, texture);
  };
  const cover = (output, pass, source) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, output?.buffer ?? null);
    gl.viewport(0, 0, output?.width ?? canvas.width, output?.height ?? canvas.height);
    gl.useProgram(pass.program);
    if (source) bind(0, source.texture);
    return () => gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  return function paint(lights, gain) {
    gl.bindVertexArray(cloud);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, lights.values.map((value, index) => (index % STRIDE < 2 ? value * unit + pad : index % STRIDE === 2 ? value * unit : value * unit * unit)), gl.STREAM_DRAW);
    gl.bindFramebuffer(gl.FRAMEBUFFER, light.buffer);
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(points.program);
    gl.uniform2f(points.at("size"), width, height);
    gl.drawArrays(gl.POINTS, 0, lights.count);
    gl.disable(gl.BLEND);

    gl.bindVertexArray(quad);
    levels.forEach((level, index) => cover(level, copy, index ? levels[index - 1] : light)());
    BLOOM.forEach(({ sigma, level }, index) => {
      const [first, second] = blooms[index];
      for (const [output, source, direction] of [[first, levels[level - 1], [1 / first.width, 0]], [second, first, [0, 1 / first.height]]]) {
        const draw = cover(output, blur, source);
        gl.uniform2f(blur.at("direction"), ...direction);
        gl.uniform1f(blur.at("sigma"), (sigma * unit) / 2 ** level);
        draw();
      }
    });
    const draw = cover(null, compose, light);
    blooms.forEach(([, bloom], index) => bind(index + 1, bloom.texture));
    gl.uniform1iv(compose.at("bloom"), [1, 2, 3, 4]);
    gl.uniform1fv(compose.at("weights"), BLOOM.map(({ weight }) => weight));
    gl.uniform2f(compose.at("screen"), canvas.width, canvas.height);
    gl.uniform2f(compose.at("full"), width, height);
    gl.uniform1f(compose.at("pad"), pad);
    gl.uniform1f(compose.at("gain"), gain);
    draw();
    const problem = gl.getError();
    if (problem) throw new Error(`WebGL error ${problem}`);
  };
}
