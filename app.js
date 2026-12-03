import {createRenderer, fallbackSprite, prepareSprite, Particles, WIDTH, HEIGHT, SIM_FPS} from "./particles.js";
import {Effects} from "./audio.js";
import {effectFile, folderEntries, zipEntries} from "./zip.js";

const $ = id => document.getElementById(id);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const div = (className = "") => Object.assign(document.createElement("div"), {className});
const button = text => Object.assign(document.createElement("button"), {type: "button", textContent: text});
const rgb = color => "rgb(" + color.join(",") + ")";
const hex = color => "#" + color.map(value => value.toString(16).padStart(2, "0")).join("");
const defaultColor = [148, 135, 21];
const palette = [defaultColor, [64, 157, 220], [228, 111, 92], [164, 117, 211], [73, 186, 139]];
const EFFECT_SUFFIX = /\.(mp3|wav)$/i;

const controls = {
  basic: [
    ["speed", "속도", 3.5, .1, 10, .1],
    ["size", "입자 크기", .6, .2, 2.5, .01],
    ["life", "수명 (초)", 1.5, .5, 5, .1],
    ["opacity", "불투명도", .8, .05, 1, .01],
    ["count", "생성 개수", 5, 1, 40, 1],
    ["duration", "방출 시간 (초)", 1, .2, 3, .1],
    ["spread", "확산 각도 (°)", 35, 5, 120, 1],
    ["randomness", "무작위성", 1, 0, 5, .1],
  ],
  advanced: [
    ["growth", "크기 성장 속도", .0225, 0, .08, .0001],
    ["buoyancy", "부력", -.02, -.08, 0, .001],
    ["speedVar", "속도 편차", .2, 0, .6, .01],
    ["lifeVar", "수명 편차", .2, 0, .6, .01],
    ["sizeVar", "크기 편차", .9, .3, 1.5, .01],
    ["spin", "회전 속도", 1.5, 0, 6, .1],
    ["fadeIn", "틴트 페이드인", 80, 5, 300, 1],
    ["fadeOut", "틴트 페이드아웃", 40, 5, 300, 1],
  ],
  audio: [
    ["speedGain", "음량 → 속도", 1.2, 0, 3, .01],
    ["sizeGain", "음량 → 크기", .8, 0, 3, .01],
    ["countGain", "음량 → 개수", .3, 0, 1.5, .01],
    ["spreadGain", "음높이 → 확산", .5, 0, 1, .01],
    ["jitterGain", "변화율 → 떨림", 2.5, 0, 6, .01],
    ["shakeStrength", "흔들림 강도", 6, 0, 30, .1],
    ["minDuration", "최소 길이 (초)", 0, 0, 10, .1],
    ["maxDuration", "최대 길이 (초)", 100, .1, 100, .1],
  ],
  rgb: ["빨강", "초록", "파랑"].map((label, i) => ["rgb" + i, label, defaultColor[i], 0, 255, 1]),
};
const settings = {tint: true, sound: true, shake: false, filter: ""};
const inputValues = new Map();

function buildSlider(group, [key, text, initial, min, max, step]) {
  const box = div("slider");
  const input = Object.assign(document.createElement("input"), {
    id: "setting-" + key, type: "range", min, max, step, value: initial,
  });
  const label = Object.assign(document.createElement("label"), {htmlFor: input.id, textContent: text});
  const output = document.createElement("output");
  output.htmlFor = input.id;
  const precision = String(step).split(".")[1]?.length || 0;
  const update = (value, control) => {
    if (control) input.value = value;
    output.value = Number(input.value).toFixed(precision);
  };
  update(initial, false);
  label.append(output);
  box.append(label, input);
  $(group + "-sliders").append(box);
  inputValues.set(key, {input, update});
  if (group !== "rgb") settings[key] = initial;
  input.addEventListener("input", () => {
    const value = Number(input.value);
    update(value, false);
    if (group === "rgb") {
      const color = selected?.color.slice();
      if (!color) return;
      color[Number(key.at(-1))] = value;
      changeColor(color);
      return;
    }
    settings[key] = value;
    if (key === "minDuration" || key === "maxDuration") refreshAudioSelection();
    queueFrame();
  });
}
for (const [group, sliders] of Object.entries(controls)) for (const config of sliders) buildSlider(group, config);

const viewport = $("viewport");
const app = $("app");
const scene = $("scene");
const markers = $("markers");
const tint = $("tint");
const smoke = new Particles();
let renderer;
let sprite = fallbackSprite();
let defaultSprite = sprite;
let defaultSpriteLoading = true;
let frameId = null;
let stepAt = null;
let carry = 0;
let burstUntil = 0;
let tintAlpha = 0;
let previousTintColor = "";
let previousTintAlpha = -1;
let previousShift = "";
let folded = false;
let stageBounds = null;

const points = [];
const pointViews = new Map();
let selected = null;
let nextPoint = 1;
let placement = null;
let gesture = null;

function renderStatus(status) {
  $("renderer-status").textContent = status;
  queueFrame();
}

renderer = createRenderer($("smoke"), sprite, renderStatus);
const defaultImage = new Image();
defaultImage.src = new URL("./smoke.png", import.meta.url).href;
defaultImage.decode().then(() => {
  defaultSprite = prepareSprite(defaultImage);
  if (defaultSpriteLoading) {
    sprite = defaultSprite;
    renderer.setSprite(sprite);
    queueFrame();
  }
}).catch(() => {});

new ResizeObserver(() => {
  stageBounds = viewport.getBoundingClientRect();
  renderer.resize(stageBounds.width, stageBounds.height);
  for (const point of points) updateMarker(point);
  queueFrame();
}).observe(viewport);

function makePoint(x, y) {
  const id = nextPoint++;
  const color = palette[(id - 1) % palette.length].slice();
  const point = {id, x, y, mode: "follow", angle: 0, aim: -Math.PI / 2, color};
  points.push(point);
  selected = point;
  rebuildPoints();
  return point;
}

const modeHints = {
  follow: "미리보기에서 터치한 방향을 따라 조준합니다.",
  drag: "미리보기를 끌어 위치와 방향을 잡거나 각도를 직접 조절합니다.",
  radial: "방출점을 중심으로 모든 방향에 연기를 방출합니다.",
};

function updateMarker(point) {
  const view = pointViews.get(point);
  if (!view) return;
  view.marker.style.left = (100 * point.x / WIDTH) + "%";
  view.marker.style.top = (100 * point.y / HEIGHT) + "%";
  const direction = point.mode === "drag" ? point.angle - 90 : point.aim * 180 / Math.PI;
  // Angle conversion accounts for the aspect of the displayed simulation.
  let visual = direction;
  if (stageBounds) {
    const rad = direction * Math.PI / 180;
    visual = Math.atan2(Math.sin(rad) * stageBounds.height / HEIGHT,
      Math.cos(rad) * stageBounds.width / WIDTH) * 180 / Math.PI;
  }
  view.marker.style.setProperty("--direction", visual + "deg");
  view.marker.classList.toggle("selected", point === selected);
  view.marker.style.setProperty("--point-color", rgb(point.color));
  view.chip.style.setProperty("--point-color", rgb(point.color));
  view.arrow.hidden = point.mode === "radial";
  view.chip.setAttribute("aria-pressed", String(point === selected));
}

function rebuildPoints() {
  markers.replaceChildren();
  $("point-list").replaceChildren();
  pointViews.clear();
  for (const point of points) {
    const name = "방출점 " + point.id;
    const chip = button(name);
    chip.className = "point-select";
    const swatch = Object.assign(document.createElement("span"), {className: "swatch"});
    swatch.setAttribute("aria-hidden", "true");
    chip.prepend(swatch);
    chip.addEventListener("click", () => selectPoint(point));
    $("point-list").append(chip);
    const marker = div("marker");
    const arrow = div("indicator");
    marker.append(String(point.id), arrow);
    markers.append(marker);
    pointViews.set(point, {chip, marker, arrow});
  }
  syncPointControls();
}

function selectPoint(point) {
  if (placement === "move" && point !== selected) setPlacement(null);
  selected = point;
  syncPointControls();
}

function syncPointControls() {
  $("point-editor").hidden = !selected;
  $("rgb-sliders").inert = !selected;
  $("reset-color").disabled = !selected;
  for (const point of points) updateMarker(point);
  if (!selected) {
    $("rgb-title").textContent = "방출점 색상";
    return;
  }
  $("point-name").textContent = "방출점 " + selected.id;
  $("rgb-title").textContent = "방출점 " + selected.id + " 색상";
  $("point-color").value = hex(selected.color);
  selected.color.forEach((value, i) => inputValues.get("rgb" + i).update(value, true));
  for (const mode of $("mode-picker").querySelectorAll("button")) {
    mode.setAttribute("aria-pressed", String(mode.dataset.mode === selected.mode));
  }
  $("mode-guide").textContent = modeHints[selected.mode];
  $("angle-row").hidden = selected.mode !== "drag";
  displayAngle(selected.angle);
}

function displayAngle(value) {
  $("point-angle").value = value;
  $("angle-value").value = value + "°";
}

function changeColor(color) {
  if (!selected) return;
  selected.color = color;
  updateMarker(selected);
  $("point-color").value = hex(color);
  color.forEach((value, i) => inputValues.get("rgb" + i).update(value, true));
  queueFrame();
}

function setPlacement(mode) {
  placement = mode;
  $("add-point").textContent = mode === "add" ? "추가 취소" : "방출점 추가";
  $("move-point").textContent = mode === "move" ? "이동 취소" : "위치 옮기기";
  $("add-point").setAttribute("aria-pressed", String(mode === "add"));
  $("move-point").setAttribute("aria-pressed", String(mode === "move"));
  const help = mode === "add" ? "미리보기에서 새 방출점의 위치를 터치하세요." :
               mode === "move" ? "미리보기에서 옮길 위치를 터치하세요." : "";
  $("point-guide").textContent = help || "추가를 누르고 미리보기에서 위치를 터치하세요.";
  $("aim-guide").textContent = help || "미리보기를 터치해 방향을 지정하세요.";
  viewport.classList.toggle("placing", Boolean(mode));
}

$("add-point").onclick = () => setPlacement(placement === "add" ? null : "add");
$("move-point").onclick = () => setPlacement(placement === "move" ? null : "move");
$("mode-picker").onclick = event => {
  const mode = event.target.closest("button[data-mode]")?.dataset.mode;
  if (!selected || !mode) return;
  selected.mode = mode;
  syncPointControls();
};
$("point-angle").oninput = event => {
  if (!selected) return;
  selected.angle = Number(event.target.value);
  displayAngle(selected.angle);
  updateMarker(selected);
};
$("point-color").oninput = event => {
  const value = event.target.value;
  changeColor([1, 3, 5].map(offset => parseInt(value.slice(offset, offset + 2), 16)));
};
$("reset-color").onclick = () => changeColor(defaultColor.slice());
$("delete-point").onclick = () => {
  if (!selected) return;
  const index = points.indexOf(selected);
  smoke.deletePoint(selected);
  points.splice(index, 1);
  selected = points[Math.min(index, points.length - 1)] || null;
  if (placement === "move") setPlacement(null);
  rebuildPoints();
  queueFrame();
};
$("rgb-sliders").addEventListener("focusin", () => {
  if (!selected) $("tab-points").focus();
});
makePoint(WIDTH / 2, HEIGHT / 2);

function position(event) {
  const bounds = stageBounds || viewport.getBoundingClientRect();
  const x = clamp(event.clientX - bounds.left, 0, bounds.width);
  const y = clamp(event.clientY - bounds.top, 0, bounds.height);
  return {x: x / Math.max(1, bounds.width) * WIDTH, y: y / Math.max(1, bounds.height) * HEIGHT, screenX: x, screenY: y};
}

function nearbyPoint(hit) {
  if (folded) return null;
  const bounds = stageBounds;
  const hits = points.slice().reverse();
  if (selected) hits.unshift(selected);
  return hits.find(point => Math.hypot(hit.screenX - point.x / WIDTH * bounds.width,
    hit.screenY - point.y / HEIGHT * bounds.height) <= 17);
}

function aimFollowers(hit) {
  for (const point of points) {
    if (point.mode !== "follow") continue;
    const dx = hit.x - point.x, dy = hit.y - point.y;
    if (Math.hypot(dx, dy) > .01) {
      point.aim = Math.atan2(dy, dx);
      updateMarker(point);
    }
  }
}

viewport.addEventListener("pointerdown", event => {
  if (event.target.closest("button") || gesture || (event.pointerType === "mouse" && event.button !== 0)) return;
  stageBounds = viewport.getBoundingClientRect();
  const hit = position(event);
  viewport.setPointerCapture(event.pointerId);
  gesture = {pointer: event.pointerId, start: hit, moved: false, placement};
  if (placement) return;
  gesture.marker = nearbyPoint(hit);
  if (gesture.marker) selectPoint(gesture.marker);
  if (!gesture.marker) aimFollowers(hit);
  gesture.point = selected;
});

viewport.addEventListener("pointermove", event => {
  if (!gesture || gesture.pointer !== event.pointerId || gesture.placement) return;
  const hit = position(event);
  const {start, point} = gesture;
  if (!gesture.moved && Math.hypot(hit.screenX - start.screenX, hit.screenY - start.screenY) < 5) return;
  gesture.moved = true;
  aimFollowers(hit);
  if (point?.mode !== "drag") return;
  point.x = start.x;
  point.y = start.y;
  const dx = hit.x - point.x, dy = hit.y - point.y;
  point.angle = (Math.round(Math.atan2(dy, dx) * 180 / Math.PI) + 450) % 360;
  settings.speed = Math.round(clamp(Math.hypot(dx, dy) * .05, .1, 10) * 10) / 10;
  inputValues.get("speed").update(settings.speed, true);
  displayAngle(point.angle);
  updateMarker(point);
});

viewport.addEventListener("pointerup", event => {
  if (gesture?.pointer !== event.pointerId) return;
  const hit = position(event);
  if (gesture.placement === "add") makePoint(hit.x, hit.y);
  else if (gesture.placement === "move" && selected) {
    selected.x = hit.x;
    selected.y = hit.y;
    updateMarker(selected);
  } else if (!gesture.marker && !gesture.moved) aimFollowers(hit);
  if (gesture.placement) setPlacement(null);
  gesture = null;
});
viewport.addEventListener("lostpointercapture", () => { gesture = null; });

const tabs = [...$("tabs").querySelectorAll("[role=tab]")];
function setTab(active) {
  for (const tab of tabs) {
    const chosen = active === tab;
    tab.setAttribute("aria-selected", String(chosen));
    tab.tabIndex = chosen ? 0 : -1;
    $(tab.getAttribute("aria-controls")).hidden = !chosen;
  }
}
for (const tab of tabs) tab.onclick = () => setTab(tab);
$("tabs").addEventListener("keydown", event => {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const i = tabs.indexOf(event.target);
  if (i < 0) return;
  event.preventDefault();
  const index = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 :
    (i + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
  tabs[index].focus();
  setTab(tabs[index]);
});

function fold(value) {
  folded = value;
  setPlacement(null);
  app.classList.toggle("folded", value);
  $("fold").setAttribute("aria-expanded", String(!value));
  $("expand").setAttribute("aria-expanded", String(!value));
  $(value ? "compact-emit" : "fold").focus({preventScroll: true});
}
$("fold").onclick = () => fold(true);
$("expand").onclick = () => fold(false);

const fileInputs = new Map();
const appliedImages = new Map();
let imageDraft = null;
let imageRead = 0;
const imageDialog = $("image-dialog");

function forgetDraft() {
  if (!imageDraft) return;
  URL.revokeObjectURL(imageDraft.url);
  $("image-preview").removeAttribute("src");
  imageDraft = null;
}
imageDialog.addEventListener("close", forgetDraft);
$("image-cancel").onclick = () => imageDialog.close();
$("image-reselect").onclick = () => fileInputs.get(imageDraft.slot)?.click();
$("image-apply").onclick = () => {
  if (!imageDraft) return;
  const {slot, image, url, file} = imageDraft;
  if (slot === "sprite") {
    defaultSpriteLoading = false;
    sprite = prepareSprite(image);
    renderer.setSprite(sprite);
  } else {
    const old = appliedImages.get(slot);
    if (old) URL.revokeObjectURL(old);
    appliedImages.set(slot, url);
    $(slot).src = url;
    $(slot).hidden = false;
    if (slot === "background") scene.classList.add("has-background");
    imageDraft = null;
    $("image-preview").removeAttribute("src");
  }
  fileInputs.get(slot).previousElementSibling.textContent = file.name;
  imageDialog.close();
  queueFrame();
};

function resetImage(slot, label) {
  imageRead++;
  if (slot === "sprite") {
    defaultSpriteLoading = true;
    sprite = defaultSprite;
    renderer.setSprite(sprite);
  } else {
    $(slot).hidden = true;
    $(slot).removeAttribute("src");
    if (appliedImages.has(slot)) URL.revokeObjectURL(appliedImages.get(slot));
    appliedImages.delete(slot);
    if (slot === "background") scene.classList.remove("has-background");
  }
  fileInputs.get(slot).previousElementSibling.textContent = label;
  queueFrame();
}

for (const [slot, label] of [["sprite", "입자 이미지"], ["background", "배경 이미지"], ["subject", "피사체 이미지"]]) {
  const row = div("media-row");
  const select = button(label);
  select.setAttribute("aria-label", label + " 선택");
  const input = Object.assign(document.createElement("input"), {type: "file", accept: "image/*,.png,.jpg,.jpeg,.bmp,.webp", hidden: true});
  const reset = button(slot === "sprite" ? "기본값" : "제거");
  reset.setAttribute("aria-label", label + (slot === "sprite" ? " 기본값" : " 제거"));
  row.append(select, input, reset);
  $("image-controls").append(row);
  fileInputs.set(slot, input);
  select.onclick = () => input.click();
  reset.onclick = () => resetImage(slot, label);
  input.onchange = async () => {
    const file = input.files[0];
    input.value = "";
    if (!file) return;
    const id = ++imageRead;
    $("image-note").textContent = "";
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
      if (id !== imageRead) {
        URL.revokeObjectURL(url);
        return;
      }
      forgetDraft();
      imageDraft = {slot, image, url, file};
      $("image-title").textContent = label + " 미리보기";
      $("image-filename").textContent = file.name;
      $("image-preview").src = url;
      if (!imageDialog.open) imageDialog.showModal();
    } catch {
      URL.revokeObjectURL(url);
      $("image-note").textContent = "이미지를 열 수 없습니다.";
    }
  };
}

let importing = 0;
let currentReport = {};
const effects = new Effects(updateAudioStatus);

function updateAudioStatus(report = {}) {
  if (report.total !== undefined) currentReport = report;
  else if (!effects.loading) currentReport = {};
  const status = $("audio-status");
  const progress = $("audio-progress");
  progress.hidden = !effects.loading || !currentReport.total;
  if (!progress.hidden) {
    progress.max = currentReport.total;
    progress.value = currentReport.current;
  }
  if (report.error) status.textContent = report.error;
  else if (effects.loading) status.textContent = (currentReport.label || "효과음") +
    " 분석 중 · " + (currentReport.current || 0) + " / " + (currentReport.total || 0);
  else if (effects.playing) status.textContent = "재생 중 · " + effects.playing.track.name +
    (effects.playing.track.profile?.length ? "" : " · 길이 반영");
  else if (effects.label) {
    status.textContent = effects.label + " · " + effects.tracks.length + "개 등록 · " +
      effects.candidates(settings).length + "개 선택 가능" + (effects.skipped ? " · " + effects.skipped + "개 제외" : "");
  } else status.textContent = "효과음 폴더를 선택하세요.";
}

function refreshAudioSelection() {
  updateAudioStatus();
  if (performance.now() >= burstUntil && !smoke.live.length) effects.prime(settings);
}

async function importAudio(read, label) {
  const token = ++importing;
  try {
    const entries = await read();
    if (token !== importing) return;
    await effects.load(entries, label);
    if (token === importing) refreshAudioSelection();
  } catch (error) {
    if (token === importing) updateAudioStatus({error: error.message || "효과음을 읽을 수 없습니다."});
  }
}

$("open-folder").onclick = async () => {
  if (typeof window.showDirectoryPicker !== "function") {
    if ("webkitdirectory" in $("directory-input")) $("directory-input").click();
    else updateAudioStatus({error: "이 브라우저에서는 ZIP 열기를 사용해 주세요."});
    return;
  }
  try {
    const folder = await window.showDirectoryPicker({mode: "read", id: "smoke-effects"});
    await importAudio(() => folderEntries(folder), folder.name);
  } catch (error) {
    if (error.name !== "AbortError") updateAudioStatus({error: "폴더를 열 수 없습니다. ZIP 열기 또는 파일 선택을 사용해 주세요."});
  }
};
$("open-zip").onclick = () => $("zip-input").click();
$("open-files").onclick = () => $("audio-input").click();
$("zip-input").onchange = event => {
  const archive = event.target.files[0];
  event.target.value = "";
  if (archive) importAudio(() => zipEntries(archive), archive.name);
};
for (const id of ["directory-input", "audio-input"]) {
  $(id).onchange = event => {
    const files = Array.from(event.target.files);
    event.target.value = "";
    if (files.length) importAudio(() => files.filter(file => EFFECT_SUFFIX.test(file.name)).map(effectFile),
      files[0].webkitRelativePath.split("/")[0] || "선택한 효과음");
  };
}
$("audio-filters").onclick = event => {
  const selected = event.target.closest("button[data-filter]");
  if (!selected) return;
  settings.filter = selected.dataset.filter;
  for (const control of $("audio-filters").children) control.setAttribute("aria-pressed", String(control === selected));
  refreshAudioSelection();
};
for (const [id, key] of [["tint-enabled", "tint"], ["sound-enabled", "sound"], ["shake-enabled", "shake"]]) {
  $(id).onchange = event => {
    settings[key] = event.target.checked;
    if (key === "sound" && !settings.sound) {
      effects.stop();
      effects.clearReady();
    }
    if (key === "sound") refreshAudioSelection();
    if (key === "tint" && !settings.tint) tintAlpha = 0;
    queueFrame();
  };
}

function emit() {
  if (!points.length) {
    fold(false);
    setTab($("tab-points"));
    setPlacement("add");
    return;
  }
  const now = performance.now();
  const audioDuration = effects.play(settings);
  burstUntil = audioDuration ? now + audioDuration * 1000 : Math.max(burstUntil, now + settings.duration * 1000);
  if (stepAt === null) carry = 1;
  queueFrame();
}
$("emit").onclick = $("compact-emit").onclick = emit;
$("clear").onclick = () => {
  smoke.clear();
  burstUntil = tintAlpha = 0;
  effects.stop();
  effects.prime(settings);
  queueFrame();
};

document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !imageDialog.open) {
    if (folded) fold(false);
    else if (placement) setPlacement(null);
  }
  if (event.code === "Space" && !imageDialog.open && !event.target.closest("button,input,select,textarea")) {
    event.preventDefault();
    if (!event.repeat) emit();
  }
});

const effective = {};
function react(loudness, pitch, variance) {
  effective.speed = clamp(settings.speed * (1 + loudness * settings.speedGain), .1, 10);
  effective.size = clamp(settings.size * (1 + loudness * settings.sizeGain), .2, 2.5);
  effective.count = clamp(settings.count * (1 + loudness * settings.countGain), 1, 40);
  effective.spreadRadians = clamp(settings.spread * Math.max(.5, 1 - pitch * settings.spreadGain), 5, 120) * Math.PI / 180;
  effective.randomness = clamp(settings.randomness + variance * settings.jitterGain, 0, 5);
  for (const key of ["life", "speedVar", "lifeVar", "sizeVar", "growth", "buoyancy", "spin"]) effective[key] = settings[key];
}

function tintScene(loudness) {
  const c = selected?.color || defaultColor;
  const value = rgb(c.map(channel => Math.round(channel + .35 * (255 - channel))));
  if (value !== previousTintColor) {
    tint.style.backgroundColor = value;
    previousTintColor = value;
  }
  if (tintAlpha !== previousTintAlpha) {
    tint.style.opacity = String(tintAlpha / 255);
    previousTintAlpha = tintAlpha;
  }
  let shift = "";
  if (settings.shake && loudness > 0 && stageBounds) {
    const magnitude = loudness * settings.shakeStrength * stageBounds.width / WIDTH;
    const x = (2 * Math.random() - 1) * magnitude;
    const y = (2 * Math.random() - 1) * magnitude;
    shift = "translate(" + x.toFixed(1) + "px," + y.toFixed(1) + "px)";
  }
  if (previousShift !== shift) {
    scene.style.transform = shift;
    previousShift = shift;
  }
}

function queueFrame() {
  if (frameId === null) frameId = requestAnimationFrame(frame);
}

function frame(timestamp) {
  frameId = null;
  const [loudness, pitch, variance] = effects.levels();
  const emitting = timestamp < burstUntil;
  const active = emitting || smoke.live.length > 0 || tintAlpha > 0 || Boolean(effects.playing);
  if (active || carry >= 1) {
    if (stepAt !== null) carry += Math.min(4, (timestamp - stepAt) * SIM_FPS / 1000);
    stepAt = timestamp;
    react(loudness, pitch, variance);
    while (carry >= 1) {
      smoke.step(points, effective, emitting);
      if (settings.tint) {
        const rise = emitting ? settings.fadeIn : 0;
        tintAlpha = clamp(tintAlpha + (rise - settings.fadeOut) / SIM_FPS, 0, 255);
      }
      carry--;
    }
  }
  renderer?.draw(smoke, settings.opacity);
  tintScene(loudness);
  if (active) queueFrame();
  else {
    stepAt = null;
    carry = 0;
    effects.prime(settings);
  }
}
queueFrame();
