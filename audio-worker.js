const FFT_SIZE = 512;
const FRAME_RATE = 50;
const hann = Float32Array.from({length: FFT_SIZE}, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / FFT_SIZE));
const flipped = Uint16Array.from({length: FFT_SIZE}, (_, i) => {
  let result = 0;
  for (let bit = 0; bit < 9; bit++) result = (result << 1) | ((i >> bit) & 1);
  return result;
});
const cosine = Float32Array.from({length: FFT_SIZE / 2}, (_, i) => Math.cos(-2 * Math.PI * i / FFT_SIZE));
const sine = Float32Array.from({length: FFT_SIZE / 2}, (_, i) => Math.sin(-2 * Math.PI * i / FFT_SIZE));
const re = new Float32Array(FFT_SIZE);
const im = new Float32Array(FFT_SIZE);
const powers = new Float32Array(FFT_SIZE / 2 + 1);

function fftPitch(samples, start, rate) {
  for (let i = 0; i < FFT_SIZE; i++) re[i] = (samples[start + flipped[i]] || 0) * hann[flipped[i]];
  im.fill(0);
  for (let half = 1; half < FFT_SIZE; half *= 2) {
    const width = 2 * half, step = FFT_SIZE / width;
    for (let group = 0; group < FFT_SIZE; group += width) {
      for (let j = 0; j < half; j++) {
        const i = group + j, k = i + half, w = j * step;
        const a = re[k] * cosine[w] - im[k] * sine[w];
        const b = re[k] * sine[w] + im[k] * cosine[w];
        re[k] = re[i] - a;
        im[k] = im[i] - b;
        re[i] += a;
        im[i] += b;
      }
    }
  }
  const binHz = rate / FFT_SIZE;
  const low = Math.max(1, Math.ceil(150 / binHz));
  const high = Math.min(FFT_SIZE / 2 - 1, Math.floor(4000 / binHz));
  if (high < low) return 0;
  let peak = low;
  for (let i = low - 1; i <= high + 1; i++) {
    powers[i] = re[i] * re[i] + im[i] * im[i];
    if (i >= low && i <= high && powers[i] > powers[peak]) peak = i;
  }
  const a = Math.sqrt(powers[peak - 1]), b = Math.sqrt(powers[peak]), c = Math.sqrt(powers[peak + 1]);
  if (!b || a > b || c > b) return 0;
  const denominator = a - 2 * b + c;
  return (peak + (denominator ? .5 * (a - c) / denominator : 0)) * binHz;
}

function analyze(channels, sampleRate) {
  const stride = Math.max(1, Math.round(sampleRate / 11025));
  const rate = sampleRate / stride;
  const count = Math.floor(channels[0].length / stride);
  if (!count) return new Float32Array(0);
  const mono = new Float32Array(count + FFT_SIZE);
  const middle = FFT_SIZE / 2;
  for (let i = 0; i < count; i++) {
    let sum = 0;
    for (const channel of channels) for (let k = 0; k < stride; k++) sum += channel[i * stride + k];
    mono[i + middle] = sum / (channels.length * stride);
  }

  const frames = 1 + Math.floor(count * FRAME_RATE / rate);
  const profile = new Float32Array(frames * 3);
  let maximum = 0, lowest = Infinity, highest = 0;
  for (let i = 0; i < frames; i++) {
    const start = Math.round(i * rate / FRAME_RATE);
    let sum = 0;
    for (let k = start; k < start + FFT_SIZE; k++) sum += mono[k] * mono[k];
    const level = Math.sqrt(sum / FFT_SIZE);
    const pitch = level > 2 / 32768 ? fftPitch(mono, start, rate) : 0;
    profile[i * 3] = level;
    profile[i * 3 + 1] = pitch;
    if (pitch > 0) {
      lowest = Math.min(lowest, pitch);
      highest = Math.max(highest, pitch);
    }
    maximum = Math.max(maximum, level);
  }
  const span = highest - lowest;
  const changes = new Float32Array(frames);
  let highestChange = 0;
  for (let i = 0; i < frames; i++) {
    const j = i * 3;
    profile[j] /= maximum || 1;
    profile[j + 1] = profile[j + 1] > 0 && span >= rate / FFT_SIZE / 2
      ? (profile[j + 1] - lowest) / span : 0;
    if (!i) continue;
    changes[i] = (Math.abs(profile[j] - profile[j - 3]) + Math.abs(profile[j + 1] - profile[j - 2])) / 2;
    const first = Math.max(0, i - 4);
    let total = 0, squares = 0;
    for (let k = first; k <= i; k++) {
      total += changes[k];
      squares += changes[k] * changes[k];
    }
    const n = i - first + 1;
    profile[j + 2] = Math.max(0, squares / n - (total / n) ** 2);
    highestChange = Math.max(highestChange, profile[j + 2]);
  }
  for (let i = 2; i < profile.length; i += 3) profile[i] /= highestChange || 1;
  return profile;
}

if (typeof self !== "undefined") self.onmessage = ({data}) => {
  try {
    const profile = analyze(data.channels, data.sampleRate);
    self.postMessage({id: data.id, profile}, [profile.buffer]);
  } catch (error) {
    self.postMessage({id: data.id, profile: null});
  }
};
