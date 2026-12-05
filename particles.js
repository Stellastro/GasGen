export const WIDTH = 900;
export const HEIGHT = 520;
export const SIM_FPS = 60;
const LIMIT = 500;
const TAU = 2 * Math.PI;
const STRIDE = 8;
const random = (min, max) => min + Math.random() * (max - min);

export class Particles {
  constructor() {
    this.live = [];
    this.free = [];
    this.data = new Float32Array(LIMIT * STRIDE);
    this.turn = 0;
  }

  clear() {
    for (const particle of this.live) this.free.push(particle);
    this.live.length = 0;
  }

  deletePoint(point) {
    this.compact(particle => particle.point !== point);
  }

  compact(keep) {
    let next = 0;
    for (const particle of this.live) {
      if (keep(particle)) this.live[next++] = particle;
      else this.free.push(particle);
    }
    this.live.length = next;
  }

  spawn(point, settings, origin) {
    const p = this.free.pop() || {};
    const center = origin.mode === "drag" ? (origin.angle - 90) * Math.PI / 180 : origin.aim;
    const angle = origin.mode === "radial"
      ? random(0, TAU)
      : center + random(-settings.spreadRadians / 2, settings.spreadRadians / 2);
    const speed = settings.speed * random(1 - settings.speedVar, 1 + settings.speedVar);
    p.point = point;
    p.x = origin.x;
    p.y = origin.y;
    p.vx = Math.cos(angle) * speed;
    p.vy = Math.sin(angle) * speed;
    p.life = settings.life * random(1 - settings.lifeVar, 1 + settings.lifeVar) * SIM_FPS;
    p.maxLife = p.life;
    p.size = settings.size * random(settings.sizeVar - .2, settings.sizeVar + .2);
    p.growth = settings.growth + random(-.0075, .0075);
    p.buoyancy = settings.buoyancy + random(-.01, .01);
    p.angle = random(0, TAU);
    p.spin = random(-settings.spin, settings.spin) * Math.PI / 180;
    p.randomness = settings.randomness;
    this.live.push(p);
  }

  step(jobs) {
    if (jobs.length) this.spawnJobs(jobs);
    this.compact(p => {
      if (p.randomness > 0) {
        const jitter = .05 * p.randomness;
        p.vx += random(-jitter, jitter);
        p.vy += random(-jitter, jitter);
      }
      p.vy += p.buoyancy;
      p.x += p.vx;
      p.y += p.vy;
      p.size += p.growth;
      p.angle = (p.angle + p.spin) % TAU;
      p.life--;
      return p.life > 0 && p.x >= -40 && p.x <= WIDTH + 40 && p.y >= -40 && p.y <= HEIGHT + 40;
    });
  }

  spawnJobs(jobs) {
    // Keep the existing particle cap, but guarantee a first particle for new bursts.
    const fresh = jobs.filter(job => job.first);
    const needed = Math.min(LIMIT, fresh.length);
    const discard = needed + this.live.length - LIMIT;
    if (discard > 0) this.free.push(...this.live.splice(0, discard));
    for (let i = 0; i < needed; i++) this.spawn(fresh[i].point, fresh[i].settings, fresh[i].origin);

    const start = this.turn % jobs.length;
    let room = LIMIT - this.live.length;
    for (let round = 0; room > 0 && round < 40; round++) {
      let spawned = false;
      for (let offset = 0; room > 0 && offset < jobs.length; offset++) {
        const i = (start + offset) % jobs.length;
        const job = jobs[i];
        const count = Math.floor(job.settings.count) - Number(job.first);
        if (count <= round) continue;
        this.spawn(job.point, job.settings, job.origin);
        room--;
        spawned = true;
        this.turn = i + 1;
      }
      if (!spawned) break;
    }
    for (const job of fresh) job.first = false;
  }

  pack(layer) {
    let i = 0;
    for (const p of this.live) {
      if (p.point.layer !== layer) continue;
      const alpha = p.life * p.point.values.opacity / p.maxLife;
      if (alpha < .015 || p.size <= 0) continue;
      this.data[i++] = p.x;
      this.data[i++] = p.y;
      this.data[i++] = 60 * p.size;
      this.data[i++] = p.angle;
      this.data[i++] = p.point.color[0] / 255;
      this.data[i++] = p.point.color[1] / 255;
      this.data[i++] = p.point.color[2] / 255;
      this.data[i++] = alpha;
    }
    return i / STRIDE;
  }
}

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
  return shader;
}

const vertexSource = `#version 300 es
layout(location=0) in vec2 corner;
layout(location=1) in vec4 particle;
layout(location=2) in vec4 color;
uniform vec2 spriteAspect;
uniform vec2 view;
out vec2 uv;
out vec4 tint;
void main() {
    vec2 center = particle.xy / vec2(900.0, 520.0) * view;
    float scale = min(view.x / 900.0, view.y / 520.0);
    vec2 local = corner * spriteAspect * particle.z * scale;
    float s = sin(particle.w), c = cos(particle.w);
    vec2 pixel = center + mat2(c, s, -s, c) * local;
    gl_Position = vec4(pixel.x/view.x*2.0-1.0, 1.0-pixel.y/view.y*2.0, 0.0, 1.0);
    uv = corner + 0.5;
    tint = color;
}`;

const fragmentSource = `#version 300 es
precision mediump float;
uniform sampler2D sprite;
in vec2 uv;
in vec4 tint;
out vec4 pixel;
void main() {
    float a = texture(sprite, uv).a * tint.a;
    pixel = vec4(tint.rgb * a, a);
}`;

class GLParticles {
  constructor(gl) {
    this.gl = gl;
    const vertex = compile(gl, gl.VERTEX_SHADER, vertexSource);
    const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
    const program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    gl.useProgram(program);
    this.view = gl.getUniformLocation(program, "view");
    this.spriteAspect = gl.getUniformLocation(program, "spriteAspect");
    gl.uniform1i(gl.getUniformLocation(program, "sprite"), 0);

    const vertices = gl.createBuffer();
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-.5,-.5,.5,-.5,-.5,.5,.5,.5]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.instances = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    gl.bufferData(gl.ARRAY_BUFFER, LIMIT * STRIDE * 4, gl.DYNAMIC_DRAW);
    for (let location = 1; location <= 2; location++) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, 4, gl.FLOAT, false, STRIDE * 4, (location - 1) * 16);
      gl.vertexAttribDivisor(location, 1);
    }
    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    this.resetSize();
  }

  resetSize() {
    const {gl} = this;
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.uniform2f(this.view, gl.drawingBufferWidth, gl.drawingBufferHeight);
  }

  setSprite(image) {
    const {gl} = this;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    const max = Math.max(image.width, image.height);
    gl.uniform2f(this.spriteAspect, image.width / max, image.height / max);
  }

  draw(data, count) {
    const {gl} = this;
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!count) return;
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, count * STRIDE);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
  }
}

class CanvasParticles {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", {alpha: true});
    if (!this.ctx) throw new Error("Canvas를 열 수 없습니다.");
    this.cache = new Map();
  }

  resetSize() {}

  setSprite(image) {
    this.sprite = image;
    this.cache.clear();
  }

  colored(color) {
    let texture = this.cache.get(color);
    if (texture) return texture;
    texture = document.createElement("canvas");
    texture.width = this.sprite.width;
    texture.height = this.sprite.height;
    const ctx = texture.getContext("2d");
    ctx.drawImage(this.sprite, 0, 0);
    ctx.globalCompositeOperation = "source-in";
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, texture.width, texture.height);
    if (this.cache.size >= 24) this.cache.delete(this.cache.keys().next().value);
    this.cache.set(color, texture);
    return texture;
  }

  draw(values, count) {
    const {ctx, canvas} = this;
    const {width, height} = canvas;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const xScale = width / WIDTH, yScale = height / HEIGHT;
    const scale = Math.min(xScale, yScale) / Math.max(this.sprite.width, this.sprite.height);
    for (let i = 0; i < count * STRIDE; i += STRIDE) {
      const color = "rgb(" + Math.round(values[i + 4] * 255) + "," +
        Math.round(values[i + 5] * 255) + "," + Math.round(values[i + 6] * 255) + ")";
      const size = values[i + 2] * scale;
      const w = size * this.sprite.width, h = size * this.sprite.height;
      const c = Math.cos(values[i + 3]), s = Math.sin(values[i + 3]);
      ctx.setTransform(c, s, -s, c, values[i] * xScale, values[i + 1] * yScale);
      ctx.globalAlpha = values[i + 7];
      ctx.drawImage(this.colored(color), -w / 2, -h / 2, w, h);
    }
    ctx.globalAlpha = 1;
  }
}

export function createRenderer(canvas, sprite, onStatus) {
  let view = canvas;
  let backend;
  let gl;
  let activeSprite = sprite;
  try {
    gl = view.getContext("webgl2", {alpha: true, antialias: false, premultipliedAlpha: true});
    if (gl) backend = new GLParticles(gl);
  } catch (error) {
    console.warn("WebGL 초기화", error);
  }
  if (!backend) {
    if (gl) {
      view = canvas.cloneNode(false);
      canvas.replaceWith(view);
      gl = null;
    }
    backend = new CanvasParticles(view);
  }
  backend.setSprite(activeSprite);
  onStatus(gl ? "WebGL 2" : "Canvas 2D");
  let lost = false;
  let previousCount = 0;
  view.addEventListener("webglcontextlost", event => {
    event.preventDefault();
    lost = true;
    onStatus("그래픽 복구 중");
  });
  view.addEventListener("webglcontextrestored", () => {
    backend = new GLParticles(gl);
    backend.setSprite(activeSprite);
    lost = false;
    onStatus("WebGL 2");
  });
  return {
    resize(width, height) {
      const areaLimit = gl ? 2200000 : 750000;
      const ratio = Math.min(window.devicePixelRatio || 1, gl ? 2 : 1, Math.sqrt(areaLimit / (width * height)));
      const w = Math.max(1, Math.round(width * ratio));
      const h = Math.max(1, Math.round(height * ratio));
      if (view.width !== w || view.height !== h) {
        view.width = w;
        view.height = h;
        if (!lost) backend.resetSize();
      }
    },
    setSprite(image) {
      activeSprite = image;
      if (!lost) backend.setSprite(image);
    },
    draw(particles, layer) {
      if (lost) return;
      const count = particles.pack(layer);
      if (count || previousCount) backend.draw(particles.data, count);
      previousCount = count;
    },
  };
}

export function prepareSprite(image) {
  const scale = Math.min(1, 512 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const ctx = canvas.getContext("2d", {willReadFrequently: true});
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = pixels.data;
  const whiteBackground = data[0] > 200 && data[3] === 255;
  for (let i = 0; i < data.length; i += 4) {
    if (whiteBackground) data[i + 3] = 255 - Math.round((data[i] + data[i + 1] + data[i + 2]) / 3);
    data[i] = data[i + 1] = data[i + 2] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}

export function fallbackSprite() {
  const image = document.createElement("canvas");
  image.width = image.height = 64;
  const ctx = image.getContext("2d");
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, "rgba(255,255,255,.65)");
  gradient.addColorStop(.55, "rgba(255,255,255,.2)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  return image;
}
