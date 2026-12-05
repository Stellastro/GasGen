import {createRenderer, fallbackSprite, prepareSprite, Particles, WIDTH, HEIGHT, SIM_FPS} from "./particles.js?v=3";
import {Effects} from "./audio.js?v=3";
import {effectFile, folderEntries, zipEntries} from "./zip.js";

const $ = id => document.getElementById(id);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const div = (className = "") => Object.assign(document.createElement("div"), {className});
const button = text => Object.assign(document.createElement("button"), {type: "button", textContent: text});
const rgb = color => "rgb(" + color.join(",") + ")";
const hex = color => "#" + color.map(value => value.toString(16).padStart(2, "0")).join("");
const defaultColor = [148, 135, 21];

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
  picker: ["빨강", "초록", "파랑"].map((label, i) => ["pick" + i, label, defaultColor[i], 0, 255, 1]),
};
const settings = {sound: true, shake: false, filter: ""};
const pointSliders = [...controls.basic, ...controls.advanced];
const defaults = Object.fromEntries(pointSliders.map(([key, , initial]) => [key, initial]));
defaults.tint = true;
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
  $(group === "picker" ? "picker-rgb" : group + "-sliders").append(box);
  inputValues.set(key, {input, update});
  if (group === "audio") settings[key] = initial;
  input.addEventListener("input", () => {
    const value = Number(input.value);
    update(value, false);
    if (group === "rgb") {
      if (selected) {
        const color = selected.color.slice();
        color[Number(key.at(-1))] = value;
        changeColor(selected, color);
      }
      return;
    }
    if (group === "picker") {
      if (colorDraft) {
        colorDraft.color[Number(key.at(-1))] = value;
        previewColor();
      }
      return;
    }
    if (group === "audio") settings[key] = value;
    else if (selected) selected.values[key] = value;
    if (key === "minDuration" || key === "maxDuration") refreshAudioSelection();
    queueFrame();
  });
}
for (const [group, sliders] of Object.entries(controls)) for (const config of sliders) buildSlider(group, config);

const viewport = $("viewport");
const app = $("app");
const scene = $("scene");
const sceneBox = $("scene-box");
const markers = $("markers");
const tint = $("tint");
const smoke = new Particles();
const renderers = {};
let sprite = fallbackSprite();
let defaultSprite = sprite;
let defaultSpriteLoading = true;
let frameId = null;
let stepAt = null;
let carry = 0;
const bursts = [];
const emissionJobs = [];
const emittingPoints = new Set();
let previousTintColor = "";
let previousTintAlpha = -1;
let previousShift = "";
let folded = false;
let sceneWidth = 0;
let sceneHeight = 0;

const points = [];
const pointViews = new Map();
let selected = null;
let nextPoint = 1;
let placement = null;
let gesture = null;
let currentTab = "basic";
let individualOpen = false;
let colorDraft = null;
const rendererLabels = {};

for (const [layer, id] of [["back", "smoke"], ["front", "smoke-front"]]) {
  renderers[layer] = createRenderer($(id), sprite, status => {
    rendererLabels[layer] = status;
    $("renderer-status").textContent = [...new Set(Object.values(rendererLabels))].join(" / ");
    queueFrame();
  });
}

async function loadDefaultSprite() {
  for (const path of ["./smoke.png", "./assets/smoke.png"]) {
    const image = new Image();
    image.src = new URL(path, import.meta.url).href;
    try {
      await image.decode();
    } catch {
      continue;
    }
    defaultSprite = prepareSprite(image);
    if (defaultSpriteLoading) {
      sprite = defaultSprite;
      for (const renderer of Object.values(renderers)) renderer.setSprite(sprite);
      queueFrame();
    }
    return;
  }
}
loadDefaultSprite();

function fitScene() {
  const {width, height} = viewport.getBoundingClientRect();
  if (width <= 0 || height <= 0) return;
  // The photos, smoke and markers are all laid out inside this same fitted rectangle.
  const photo = appliedImages.get("background") || appliedImages.get("subject");
  let w = width, h = height;
  if (photo) {
    const scale = Math.min(width / photo.width, height / photo.height);
    w = photo.width * scale;
    h = photo.height * scale;
  }
  sceneBox.style.left = (width - w) / 2 + "px";
  sceneBox.style.top = (height - h) / 2 + "px";
  sceneBox.style.width = w + "px";
  sceneBox.style.height = h + "px";
  sceneWidth = w;
  sceneHeight = h;
  for (const renderer of Object.values(renderers)) renderer.resize(w, h);
  for (const point of points) updateMarker(point);
  queueFrame();
}

new ResizeObserver(fitScene).observe(viewport);

function makePoint(x, y) {
  const id = nextPoint++;
  const color = (points.at(-1)?.color || defaultColor).slice();
  const point = {id, x, y, mode: "follow", angle: 0, aim: -Math.PI / 2, color, values: {...defaults}, layer: "back", tintAlpha: 0, audio: null};
  points.push(point);
  selected = point;
  rebuildPoints();
  return point;
}

const modeHints = {
  follow: "빈 곳을 끌면 조준합니다. 설정창을 접으면 터치로도 조준할 수 있습니다.",
  drag: "빈 곳을 끌어 방향을 잡거나 각도를 직접 조절합니다.",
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
  if (sceneWidth && sceneHeight) {
    const rad = direction * Math.PI / 180;
    visual = Math.atan2(Math.sin(rad) * sceneHeight / HEIGHT,
      Math.cos(rad) * sceneWidth / WIDTH) * 180 / Math.PI;
  }
  view.marker.style.setProperty("--direction", visual + "deg");
  view.marker.classList.toggle("selected", point === selected);
  view.marker.style.setProperty("--point-color", rgb(point.color));
  view.chip.style.setProperty("--point-color", rgb(point.color));
  for (const control of view.emissionButtons) control.style.setProperty("--point-color", rgb(point.color));
  view.arrow.hidden = point.mode === "radial";
  view.chip.setAttribute("aria-pressed", String(point === selected));
}

function rebuildPoints() {
  markers.replaceChildren();
  $("point-list").replaceChildren();
  const picker = $("edit-point");
  picker.replaceChildren();
  const emitLists = [$("emitter-list"), $("compact-emitter-list")];
  for (const list of emitLists) list.replaceChildren();
  pointViews.clear();
  for (const point of points) {
    const name = "방출점 " + point.id;
    picker.append(new Option(name, point.id));
    const chip = button(name);
    chip.className = "point-select";
    const swatch = Object.assign(document.createElement("span"), {className: "swatch"});
    swatch.setAttribute("aria-hidden", "true");
    chip.prepend(swatch);
    chip.addEventListener("click", () => selectPoint(point));
    $("point-list").append(chip);
    const marker = div("marker");
    const arrow = div("indicator");
    const dot = div("marker-dot");
    const label = Object.assign(div("marker-id"), {textContent: point.id});
    marker.append(dot, label, arrow);
    markers.append(marker);
    const emissionButtons = emitLists.map(list => {
      const control = button(name);
      control.setAttribute("aria-label", name + " 방출");
      const swatch = div("swatch");
      swatch.setAttribute("aria-hidden", "true");
      control.prepend(swatch);
      control.addEventListener("click", () => emit([point]));
      list.append(control);
      return control;
    });
    pointViews.set(point, {chip, marker, arrow, emissionButtons});
  }
  syncPointControls();
}

function selectPoint(point) {
  selected = point;
  syncPointControls();
}

function syncPointControls() {
  $("point-editor").hidden = !selected;
  $("rgb-sliders").inert = !selected;
  $("reset-color").disabled = !selected;
  $("rgb-color").disabled = !selected;
  $("basic-sliders").inert = $("advanced").inert = !selected;
  $("edit-point").disabled = !selected;
  $("edit-point").value = selected?.id ?? "";
  $("audio-scope").options[1].disabled = !selected;
  if (!selected) $("audio-scope").value = "shared";
  updateAudioStatus();
  updateGuide();
  for (const point of points) updateMarker(point);
  if (!selected) {
    $("rgb-title").textContent = "방출점 색상";
    return;
  }
  $("point-name").textContent = "방출점 " + selected.id;
  $("rgb-title").textContent = "방출점 " + selected.id + " 색상";
  $("point-layer").value = selected.layer;
  $("tint-enabled").checked = selected.values.tint;
  for (const [key] of pointSliders) inputValues.get(key).update(selected.values[key], true);
  showSelectedColor();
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

function showSelectedColor() {
  for (const id of ["point-color", "rgb-color"]) {
    $(id).style.setProperty("--picker-color", hex(selected.color));
  }
}

function changeColor(point, color) {
  point.color = color;
  updateMarker(point);
  if (point === selected) {
    showSelectedColor();
    color.forEach((value, i) => inputValues.get("rgb" + i).update(value, true));
  }
  queueFrame();
}

function previewColor() {
  $("color-preview").style.backgroundColor = hex(colorDraft.color);
}

function openColor() {
  if (!selected) return;
  colorDraft = {point: selected, color: selected.color.slice()};
  $("color-title").textContent = "방출점 " + selected.id + " 색상";
  colorDraft.color.forEach((value, i) => inputValues.get("pick" + i).update(value, true));
  previewColor();
  $("color-dialog").showModal();
}
function editingPoints() { return !folded && currentTab === "points"; }

function updateGuide() {
  const tip = selected ? "빈 곳을 터치하거나 점을 끌어 위치를 옮기세요." :
    "방출점 추가를 눌러 첫 방출점을 놓으세요.";
  const help = placement ? "미리보기에서 새 방출점의 위치를 터치하세요." : tip;
  $("point-guide").textContent = help;
  $("aim-guide").textContent = placement || editingPoints() ? help : "미리보기를 터치해 방향을 지정하세요.";
}

function setPlacement(mode) {
  placement = mode;
  $("add-point").textContent = mode ? "추가 취소" : "방출점 추가";
  $("add-point").setAttribute("aria-pressed", String(Boolean(mode)));
  updateGuide();
  viewport.classList.toggle("placing", Boolean(mode));
}

$("add-point").onclick = () => setPlacement(placement ? null : "add");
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
$("point-color").onclick = $("rgb-color").onclick = openColor;
$("color-cancel").onclick = () => $("color-dialog").close();
$("color-apply").onclick = () => {
  if (colorDraft) changeColor(colorDraft.point, colorDraft.color);
  $("color-dialog").close();
};
$("color-dialog").onclose = () => { colorDraft = null; };
$("reset-color").onclick = () => { if (selected) changeColor(selected, defaultColor.slice()); };
$("edit-point").onchange = event => selectPoint(points.find(point => point.id === Number(event.target.value)));
$("point-layer").onchange = event => {
  if (selected) selected.layer = event.target.value;
  queueFrame();
};
$("tint-enabled").onchange = event => {
  if (selected) {
    selected.values.tint = event.target.checked;
    if (!selected.values.tint) selected.tintAlpha = 0;
  }
  queueFrame();
};
$("delete-point").onclick = () => {
  if (!selected) return;
  const index = points.indexOf(selected);
  smoke.deletePoint(selected);
  for (let i = bursts.length - 1; i >= 0; i--) if (bursts[i].job.point === selected) bursts.splice(i, 1);
  selected.audio?.dispose();
  points.splice(index, 1);
  selected = points[Math.min(index, points.length - 1)] || null;
  rebuildPoints();
  queueFrame();
};
$("rgb-sliders").addEventListener("focusin", () => {
  if (!selected) $("tab-points").focus();
});

function position(event) {
  const bounds = scene.getBoundingClientRect();
  const width = Math.max(1, bounds.width), height = Math.max(1, bounds.height);
  const screenX = event.clientX - bounds.left;
  const screenY = event.clientY - bounds.top;
  return {x: screenX / width * WIDTH, y: screenY / height * HEIGHT, screenX, screenY, width, height};
}

function nearbyPoint(hit) {
  if (folded) return null;
  for (let i = points.length - 1; i >= 0; i--) {
    const point = points[i];
    if (Math.hypot(hit.screenX - point.x / WIDTH * hit.width,
      hit.screenY - point.y / HEIGHT * hit.height) <= 17) return point;
  }
  return null;
}

function relocate(point, hit) {
  point.x = clamp(hit.x, 0, WIDTH);
  point.y = clamp(hit.y, 0, HEIGHT);
  updateMarker(point);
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
  const hit = position(event);
  viewport.setPointerCapture(event.pointerId);
  gesture = {pointer: event.pointerId, start: hit, moved: false, placement, editing: editingPoints()};
  if (placement) return;
  gesture.marker = nearbyPoint(hit);
  if (gesture.marker) selectPoint(gesture.marker);
  if (!gesture.marker && !gesture.editing) aimFollowers(hit);
  gesture.point = selected;
});

function continueGesture(event) {
  if (!gesture || gesture.pointer !== event.pointerId || gesture.placement) return;
  const hit = position(event);
  const {start, point} = gesture;
  if (!gesture.moved && Math.hypot(hit.screenX - start.screenX, hit.screenY - start.screenY) < 5) return;
  gesture.moved = true;
  if (gesture.editing && gesture.marker) {
    relocate(gesture.marker, hit);
    return;
  }
  aimFollowers(hit);
  if (point?.mode !== "drag") return;
  if (!gesture.editing) relocate(point, start);
  const dx = hit.x - point.x, dy = hit.y - point.y;
  if (Math.hypot(dx, dy) < .01) return;
  point.angle = (Math.round(Math.atan2(dy, dx) * 180 / Math.PI) + 450) % 360;
  point.values.speed = Math.round(clamp(Math.hypot(dx, dy) * .05, .1, 10) * 10) / 10;
  if (point === selected) inputValues.get("speed").update(point.values.speed, true);
  displayAngle(point.angle);
  updateMarker(point);
}

viewport.addEventListener("pointermove", continueGesture);
viewport.addEventListener("pointerup", event => {
  if (gesture?.pointer !== event.pointerId) return;
  const hit = position(event);
  if (gesture.placement === "add") {
    makePoint(clamp(hit.x, 0, WIDTH), clamp(hit.y, 0, HEIGHT));
    setPlacement(null);
  } else {
    continueGesture(event);
    if (!gesture.marker && !gesture.moved) {
      if (gesture.editing && gesture.point) relocate(gesture.point, hit);
      else aimFollowers(hit);
    }
  }
  gesture = null;
});
viewport.addEventListener("lostpointercapture", () => { gesture = null; });

const tabs = [...$("tabs").querySelectorAll("[role=tab]")];
function setTab(active) {
  currentTab = active.getAttribute("aria-controls");
  if (currentTab !== "points" && placement) setPlacement(null);
  else updateGuide();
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
  fitScene();
  $("fold").setAttribute("aria-expanded", String(!value));
  $("expand").setAttribute("aria-expanded", String(!value));
  $(value ? "compact-emit" : "fold").focus({preventScroll: true});
}
$("fold").onclick = () => fold(true);
$("expand").onclick = () => fold(false);

for (const control of document.querySelectorAll(".emitter-toggle")) {
  control.onclick = () => {
    individualOpen = !individualOpen;
    for (const toggle of document.querySelectorAll(".emitter-toggle")) {
      toggle.textContent = individualOpen ? "개별 접기" : "개별 펼치기";
      toggle.setAttribute("aria-expanded", String(individualOpen));
      $(toggle.getAttribute("aria-controls")).hidden = !individualOpen;
    }
  };
}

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
    for (const renderer of Object.values(renderers)) renderer.setSprite(sprite);
  } else {
    const old = appliedImages.get(slot);
    if (old) URL.revokeObjectURL(old.url);
    appliedImages.set(slot, {url, width: image.naturalWidth, height: image.naturalHeight});
    $(slot).src = url;
    $(slot).hidden = false;
    if (slot === "background") scene.classList.add("has-background");
    fitScene();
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
    for (const renderer of Object.values(renderers)) renderer.setSprite(sprite);
  } else {
    $(slot).hidden = true;
    $(slot).removeAttribute("src");
    if (appliedImages.has(slot)) URL.revokeObjectURL(appliedImages.get(slot).url);
    appliedImages.delete(slot);
    if (slot === "background") scene.classList.remove("has-background");
    fitScene();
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
      if (!imageDialog.open && !$("color-dialog").open) imageDialog.showModal();
    } catch {
      URL.revokeObjectURL(url);
      $("image-note").textContent = "이미지를 열 수 없습니다.";
    }
  };
}

const sharedAudio = newAudioLibrary();
const importTargets = new Map();

function newAudioLibrary() {
  const library = new Effects(report => {
    library.progress = report;
    updateAudioStatus();
  });
  return library;
}

function audioTarget() {
  return $("audio-scope").value === "point" ? selected : null;
}

function audioLibraries() {
  return [sharedAudio, ...points.flatMap(point => point.audio ? [point.audio] : [])];
}

function updateAudioStatus(report = {}) {
  const target = audioTarget();
  const library = target ? target.audio : sharedAudio;
  const loading = library?.loading;
  const current = library?.progress || {};
  const status = $("audio-status");
  const progress = $("audio-progress");
  $("use-shared-audio").hidden = !target?.audio;
  progress.hidden = !loading || !current.total;
  if (!progress.hidden) {
    progress.max = current.total;
    progress.value = current.current;
  }
  const active = audioLibraries().reduce((sum, item) => sum + item.voices.size, 0);
  if (report.error || current.error) status.textContent = report.error || current.error;
  else if (loading) status.textContent = (current.label || "효과음") +
    " 분석 중 · " + (current.current || 0) + " / " + (current.total || 0);
  else if (active) status.textContent = "재생 중 · 효과음 " + active + "개";
  else if (library?.label) {
    status.textContent = library.label + " · " + library.tracks.length + "개 등록 · " +
      library.candidates(settings).length + "개 선택 가능" + (library.skipped ? " · " + library.skipped + "개 제외" : "");
  } else if (target) status.textContent = "방출점 " + target.id + "은 공용 효과음을 사용 중입니다.";
  else status.textContent = "공용 효과음 폴더를 선택하세요.";
}

function refreshAudioSelection() {
  updateAudioStatus();
  if (!bursts.length && !smoke.live.length) {
    for (const library of audioLibraries()) library.prime(settings);
  }
}

const importVersions = new WeakMap();
async function importAudio(read, label, target) {
  if (target && !points.includes(target)) return;
  const owner = target || sharedAudio;
  const token = (importVersions.get(owner) || 0) + 1;
  importVersions.set(owner, token);
  try {
    const entries = await read();
    if (importVersions.get(owner) !== token || (target && !points.includes(target))) return;
    const library = target ? (target.audio ||= newAudioLibrary()) : sharedAudio;
    await library.load(entries, label);
    if (importVersions.get(owner) === token) refreshAudioSelection();
  } catch (error) {
    if (importVersions.get(owner) === token && target === audioTarget()) {
      updateAudioStatus({error: error.message || "효과음을 읽을 수 없습니다."});
    }
  }
}

function chooseAudioFile(id, target = audioTarget()) {
  importTargets.set(id, target);
  $(id).click();
}

$("audio-scope").onchange = updateAudioStatus;
$("use-shared-audio").onclick = () => {
  const target = audioTarget();
  if (!target?.audio) return;
  importVersions.set(target, (importVersions.get(target) || 0) + 1);
  target.audio.dispose();
  target.audio = null;
  refreshAudioSelection();
};
$("open-folder").onclick = async () => {
  const target = audioTarget();
  if (typeof window.showDirectoryPicker !== "function") {
    if ("webkitdirectory" in $("directory-input")) chooseAudioFile("directory-input", target);
    else updateAudioStatus({error: "이 브라우저에서는 ZIP 열기를 사용해 주세요."});
    return;
  }
  try {
    const folder = await window.showDirectoryPicker({mode: "read", id: "smoke-effects"});
    await importAudio(() => folderEntries(folder), folder.name, target);
  } catch (error) {
    if (error.name !== "AbortError") updateAudioStatus({error: "폴더를 열 수 없습니다. ZIP 열기 또는 파일 선택을 사용해 주세요."});
  }
};
$("open-zip").onclick = () => chooseAudioFile("zip-input");
$("open-files").onclick = () => chooseAudioFile("audio-input");
$("zip-input").onchange = event => {
  const archive = event.target.files[0];
  event.target.value = "";
  const target = importTargets.has("zip-input") ? importTargets.get("zip-input") : audioTarget();
  importTargets.delete("zip-input");
  if (archive) importAudio(() => zipEntries(archive), archive.name, target);
};
for (const id of ["directory-input", "audio-input"]) {
  $(id).onchange = event => {
    const files = Array.from(event.target.files);
    event.target.value = "";
    const target = importTargets.has(id) ? importTargets.get(id) : audioTarget();
    importTargets.delete(id);
    if (files.length) importAudio(() => files.filter(file => EFFECT_SUFFIX.test(file.name)).map(effectFile),
      files[0].webkitRelativePath.split("/")[0] || "선택한 효과음", target);
  };
}
$("audio-filters").onclick = event => {
  const selected = event.target.closest("button[data-filter]");
  if (!selected) return;
  settings.filter = selected.dataset.filter;
  for (const control of $("audio-filters").children) control.setAttribute("aria-pressed", String(control === selected));
  refreshAudioSelection();
};
function stopAudio() {
  for (const library of audioLibraries()) {
    library.stop();
    library.clearReady();
  }
}

for (const [id, key] of [["sound-enabled", "sound"], ["shake-enabled", "shake"]]) {
  $(id).onchange = event => {
    settings[key] = event.target.checked;
    if (key === "sound" && !settings.sound) stopAudio();
    if (key === "sound") refreshAudioSelection();
    queueFrame();
  };
}

function emit(targets = points) {
  if (!targets.length) {
    fold(false);
    setTab($("tab-points"));
    setPlacement("add");
    return;
  }
  const voices = new Map();
  const start = performance.now();
  for (const point of targets) {
    const library = point.audio?.tracks.length ? point.audio : sharedAudio;
    if (!voices.has(library)) voices.set(library, library.play(settings));
    const voice = voices.get(library);
    const duration = voice?.track.duration || point.values.duration;
    const job = {point, origin: {
      x: point.x, y: point.y, mode: point.mode, angle: point.angle, aim: point.aim,
    }, settings: {}, first: true};
    bursts.push({library, voice, job, until: start + duration * 1000});
  }
  if (stepAt === null) carry = 1;
  queueFrame();
}
$("emit").onclick = $("compact-emit").onclick = () => emit();
$("clear").onclick = () => {
  smoke.clear();
  bursts.length = 0;
  for (const point of points) point.tintAlpha = 0;
  stopAudio();
  refreshAudioSelection();
  queueFrame();
};

document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !imageDialog.open && !$("color-dialog").open) {
    if (folded) fold(false);
    else if (placement) setPlacement(null);
  }
  if (event.code === "Space" && !imageDialog.open && !$("color-dialog").open && !event.target.closest("button,input,select,textarea")) {
    event.preventDefault();
    if (!event.repeat) emit();
  }
});

function react(effective, values, loudness, pitch, variance) {
  effective.speed = clamp(values.speed * (1 + loudness * settings.speedGain), .1, 10);
  effective.size = clamp(values.size * (1 + loudness * settings.sizeGain), .2, 2.5);
  effective.count = clamp(values.count * (1 + loudness * settings.countGain), 1, 40);
  effective.spreadRadians = clamp(values.spread * Math.max(.5, 1 - pitch * settings.spreadGain), 5, 120) * Math.PI / 180;
  effective.randomness = clamp(values.randomness + variance * settings.jitterGain, 0, 5);
  for (const key of ["life", "speedVar", "lifeVar", "sizeVar", "growth", "buoyancy", "spin"]) effective[key] = values[key];
}

function tintScene(loudness) {
  let alpha = 0, r = 0, g = 0, b = 0;
  for (const point of points) {
    const a = point.tintAlpha / 255;
    if (!a) continue;
    const c = point.color;
    r = r * (1 - a) + (c[0] + .35 * (255 - c[0])) * a;
    g = g * (1 - a) + (c[1] + .35 * (255 - c[1])) * a;
    b = b * (1 - a) + (c[2] + .35 * (255 - c[2])) * a;
    alpha = alpha * (1 - a) + a;
  }
  if (alpha) {
    const value = rgb([r, g, b].map(channel => Math.round(channel / alpha)));
    if (value !== previousTintColor) {
      tint.style.backgroundColor = value;
      previousTintColor = value;
    }
  }
  if (alpha !== previousTintAlpha) {
    tint.style.opacity = String(alpha);
    previousTintAlpha = alpha;
  }
  let shift = "";
  if (settings.shake && loudness > 0 && sceneWidth) {
    const magnitude = loudness * settings.shakeStrength * sceneWidth / WIDTH;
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
  emissionJobs.length = 0;
  emittingPoints.clear();
  let loudest = 0;
  let surviving = 0;
  for (const burst of bursts) {
    if (timestamp >= burst.until) continue;
    bursts[surviving++] = burst;
    const [loudness, pitch, variance] = burst.library.levels(burst.voice);
    loudest = Math.max(loudest, loudness);
    const {job} = burst;
    react(job.settings, job.point.values, loudness, pitch, variance);
    emittingPoints.add(job.point);
    emissionJobs.push(job);
  }
  bursts.length = surviving;
  const active = emissionJobs.length > 0 || smoke.live.length > 0 || points.some(point => point.tintAlpha > 0);
  if (active || carry >= 1) {
    if (stepAt !== null) carry += Math.min(4, (timestamp - stepAt) * SIM_FPS / 1000);
    stepAt = timestamp;
    while (carry >= 1) {
      smoke.step(emissionJobs);
      for (const point of points) {
        if (!point.values.tint) continue;
        const rise = emittingPoints.has(point) ? point.values.fadeIn : 0;
        point.tintAlpha = clamp(point.tintAlpha + (rise - point.values.fadeOut) / SIM_FPS, 0, 255);
      }
      carry--;
    }
  }
  for (const [layer, renderer] of Object.entries(renderers)) renderer.draw(smoke, layer);
  tintScene(loudest);
  if (active) queueFrame();
  else {
    stepAt = null;
    carry = 0;
    for (const library of audioLibraries()) library.prime(settings);
  }
}
makePoint(WIDTH / 2, HEIGHT / 2);
fitScene();
queueFrame();
