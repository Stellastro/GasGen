const EFFECT = /\.(mp3|wav)$/i;
const SILENT = new Float32Array(3);

function metadata(file) {
  return new Promise(resolve => {
    const element = new Audio();
    const url = URL.createObjectURL(file);
    const done = value => {
      clearTimeout(timer);
      element.onloadedmetadata = element.onerror = null;
      element.removeAttribute("src");
      element.load();
      URL.revokeObjectURL(url);
      resolve(value);
    };
    const timer = setTimeout(() => done(0), 7000);
    element.preload = "metadata";
    element.onloadedmetadata = () => done(element.duration);
    element.onerror = () => done(0);
    element.src = url;
  });
}

let worker;
let decoder;
let analyzeId = 0;
const pending = new Map();

function analysisWorker() {
  if (worker !== undefined) return worker;
  try {
    worker = new Worker(new URL("./audio-worker.js", import.meta.url));
    worker.onmessage = ({data}) => {
      pending.get(data.id)?.(data.profile);
      pending.delete(data.id);
    };
    worker.onerror = () => {
      for (const done of pending.values()) done(null);
      pending.clear();
      worker.terminate();
      worker = null;
    };
  } catch {
    worker = null;
  }
  return worker;
}

export class Effects {
  constructor(report) {
    this.report = report;
    this.tracks = [];
    this.ready = null;
    this.voices = new Set();
    this.importId = 0;
    this.level = new Float32Array(3);
  }

  async inspect(file) {
    const AudioContext = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (AudioContext && analysisWorker()) {
      try {
        decoder ||= new AudioContext(1, 1, 22050);
        const decoded = await decoder.decodeAudioData(await file.arrayBuffer());
        const channels = [];
        for (let i = 0; i < Math.min(decoded.numberOfChannels, 2); i++) {
          channels.push(decoded.getChannelData(i).slice());
        }
        const profile = await this.analyze(channels, decoded.sampleRate);
        return {duration: decoded.duration, profile};
      } catch (error) {
        console.warn("효과음 분석", file.name, error);
      }
    }
    return {duration: await metadata(file), profile: null};
  }

  analyze(channels, sampleRate) {
    if (!worker) return Promise.resolve(null);
    const id = ++analyzeId;
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve(null);
      }, 25000);
      pending.set(id, data => {
        clearTimeout(timer);
        resolve(data);
      });
      try {
        worker.postMessage({id, channels, sampleRate}, channels.map(channel => channel.buffer));
      } catch {
        pending.get(id)(null);
        pending.delete(id);
      }
    });
  }

  async load(entries, label) {
    const generation = ++this.importId;
    this.loading = true;
    this.clearReady();
    this.stop();
    const sources = entries.filter(entry => EFFECT.test(entry.name));
    const total = sources.length;
    const tracks = [];
    let skipped = 0;
    this.report({label, current: 0, total});
    for (let i = 0; i < total; i++) {
      if (generation !== this.importId) return;
      const entry = sources[i];
      try {
        const file = await entry.read();
        if (generation !== this.importId) return;
        const {duration, profile} = await this.inspect(file);
        if (Number.isFinite(duration) && duration > 0) tracks.push({name: entry.name, file, duration, profile});
        else skipped++;
      } catch {
        skipped++;
      }
      if (generation !== this.importId) return;
      this.report({label, current: i + 1, total});
      // Leave a turn for visual updates even for very short files.
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    if (generation !== this.importId) return;
    this.loading = false;
    this.tracks = tracks;
    this.label = label;
    this.skipped = skipped;
    this.report({});
  }

  candidates(settings) {
    if (this.loading) return [];
    return this.tracks.filter(track => (
      track.duration >= settings.minDuration && track.duration <= settings.maxDuration &&
      track.name.replace(EFFECT, "").toLowerCase().includes(settings.filter)
    ));
  }

  makeTrack(track) {
    const element = new Audio();
    const url = URL.createObjectURL(track.file);
    element.preload = "auto";
    element.src = url;
    return {element, url, track};
  }

  release(item) {
    if (!item) return;
    item.element.onended = item.element.onerror = null;
    item.element.pause();
    item.element.removeAttribute("src");
    item.element.load();
    URL.revokeObjectURL(item.url);
  }

  get playing() {
    let latest = null;
    for (const item of this.voices) latest = item;
    return latest;
  }

  stop() {
    if (!this.voices.size) return;
    for (const item of this.voices) this.release(item);
    this.voices.clear();
    this.report({});
  }

  dispose() {
    this.importId++;
    this.stop();
    this.clearReady();
    this.tracks = [];
  }

  clearReady() {
    this.release(this.ready);
    this.ready = null;
    this.readyKey = null;
  }

  prime(settings) {
    if (this.loading || !settings.sound) return;
    const key = [settings.filter, settings.minDuration, settings.maxDuration].join(":");
    if (key === this.readyKey) return;
    this.clearReady();
    this.readyKey = key;
    const candidates = this.candidates(settings);
    if (candidates.length) this.ready = this.makeTrack(candidates[Math.floor(Math.random() * candidates.length)]);
  }

  play(settings) {
    if (!settings.sound) return null;
    this.prime(settings);
    if (!this.ready) return null;
    const item = this.ready;
    this.ready = this.readyKey = null;
    this.voices.add(item);
    const finish = failed => {
      if (!this.voices.delete(item)) return;
      this.release(item);
      this.report(failed ? {error: "효과음을 재생하지 못했습니다."} : {});
    };
    item.element.onended = () => finish(false);
    item.element.onerror = () => finish(true);
    item.element.play().catch(() => finish(true));
    this.report({});
    return item;
  }

  levels(item) {
    if (!item || !this.voices.has(item)) return SILENT;
    const {element, track} = item;
    const i = Math.floor(element.currentTime * 50) * 3;
    if (!track.profile || i + 2 >= track.profile.length) return SILENT;
    this.level[0] = track.profile[i];
    this.level[1] = track.profile[i + 1];
    this.level[2] = track.profile[i + 2];
    return this.level;
  }
}
