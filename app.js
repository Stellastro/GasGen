import {createRenderer, fallbackSprite, prepareSprite, Particles, WIDTH, HEIGHT, SIM_FPS} from "./particles.js?v=2";
import {Effects} from "./audio.js?v=2";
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
  if (group === "rgb") {
    input.addEventListener("change", endColorEdit);
    input.addEventListener("blur", endColorEdit);
  }
  input.addEventListener("input", () => {
    const value = Number(input.value);
    update(value, false);
    if (group === "rgb") {
      const color = selected?.color.slice();
      if (!color) return;
      color[Number(key.at(-1))] = value;
      changeColor(color, input);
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
const sceneBox = $("scene-box");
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
const bursts = [];
const emissionJobs = [];
let tintAlpha = 0;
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
let colorEdit = null;

function renderStatus(status) {
  $("renderer-status").textContent = status;
  queueFrame();
}

renderer = createRenderer($("smoke"), sprite, renderStatus);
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
      renderer.setSprite(sprite);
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
  renderer.resize(w, h);
  for (const point of points) updateMarker(point);
  queueFrame();
}

new ResizeObserver(fitScene).observe(viewport);

function makePoint(x, y) {
  const id = nextPoint++;
  const color = palette[(id - 1) % palette.length].slice();
  const point = {id, x, y, mode: "follow", angle: 0, aim: -Math.PI / 2, color, previousColor: null};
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
  const emitLists = [$("emitter-list"), $("compact-emitter-list")];
  for (const list of emitLists) list.replaceChildren();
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
  if (point !== selected) endColorEdit();
  selected = point;
  syncPointControls();
}

function syncPointControls() {
  $("point-editor").hidden = !selected;
  $("rgb-sliders").inert = !selected;
  $("reset-color").disabled = !selected;
  updatePreviousColor();
  updateGuide();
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

function updatePreviousColor() {
  const previous = selected?.previousColor;
  for (const id of ["previous-color", "previous-rgb"]) {
    const control = $(id);
    control.disabled = !previous;
    control.classList.toggle("has-color", Boolean(previous));
    if (previous) control.style.setProperty("--previous-color", rgb(previous));
  }
}

function displayColor(color) {
  selected.color = color;
  updateMarker(selected);
  $("point-color").value = hex(color);
  color.forEach((value, i) => inputValues.get("rgb" + i).update(value, true));
  updatePreviousColor();
  queueFrame();
}

function endColorEdit() { colorEdit = null; }

function changeColor(color, control = null) {
  if (!selected || color.every((value, i) => value === selected.color[i])) return;
  if (!control || colorEdit?.control !== control || colorEdit.point !== selected) {
    selected.previousColor = selected.color.slice();
    colorEdit = control ? {control, point: selected} : null;
  }
  displayColor(color);
}

function restoreColor() {
  if (!selected?.previousColor) return;
  endColorEdit();
  const previous = selected.previousColor;
  selected.previousColor = selected.color;
  displayColor(previous);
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
$("point-color").oninput = event => {
  const value = event.target.value;
  changeColor([1, 3, 5].map(offset => parseInt(value.slice(offset, offset + 2), 16)), event.target);
};
$("point-color").onchange = $("point-color").onblur = endColorEdit;
$("previous-color").onclick = $("previous-rgb").onclick = restoreColor;
$("reset-color").onclick = () => changeColor(defaultColor.slice());
$("delete-point").onclick = () => {
  if (!selected) return;
  const index = points.indexOf(selected);
  smoke.deletePoint(selected);
  for (const burst of bursts) burst.jobs = burst.jobs.filter(job => job.point !== selected);
  endColorEdit();
  points.splice(index, 1);
  selected = points[Math.min(index, points.length - 1)] || null;
  rebuildPoints();
  queueFrame();
};
$("rgb-sliders").addEventListener("focusin", () => {
  if (!selected) $("tab-points").focus();
});
makePoint(WIDTH / 2, HEIGHT / 2);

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
  settings.speed = Math.round(clamp(Math.hypot(dx, dy) * .05, .1, 10) * 10) / 10;
  inputValues.get("speed").update(settings.speed, true);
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
    renderer.setSprite(sprite);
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
    renderer.setSprite(sprite);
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
  else if (effects.voices.size > 1) status.textContent = "재생 중 · 효과음 " + effects.voices.size + "개";
  else if (effects.playing) {
    const {track} = effects.playing;
    status.textContent = "재생 중 · " + track.name + (track.profile?.length ? "" : " · 길이 반영");
  }
  else if (effects.label) {
    status.textContent = effects.label + " · " + effects.tracks.length + "개 등록 · " +
      effects.candidates(settings).length + "개 선택 가능" + (effects.skipped ? " · " + effects.skipped + "개 제외" : "");
  } else status.textContent = "효과음 폴더를 선택하세요.";
}

function refreshAudioSelection() {
  updateAudioStatus();
  if (!bursts.length && !smoke.live.length) effects.prime(settings);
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

function emit(targets = points) {
  if (!targets.length) {
    fold(false);
    setTab($("tab-points"));
    setPlacement("add");
    return;
  }
  const voice = effects.play(settings);
  const duration = voice?.track.duration || settings.duration;
  const effective = {};
  const jobs = targets.map(point => ({point, origin: {
    x: point.x, y: point.y, mode: point.mode, angle: point.angle, aim: point.aim,
  }, settings: effective, first: true}));
  bursts.push({voice, effective, jobs, until: performance.now() + duration * 1000});
  if (stepAt === null) carry = 1;
  queueFrame();
}
$("emit").onclick = $("compact-emit").onclick = () => emit();
$("clear").onclick = () => {
  smoke.clear();
  bursts.length = 0;
  tintAlpha = 0;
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

function react(effective, loudness, pitch, variance) {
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
  let loudest = 0;
  let surviving = 0;
  for (const burst of bursts) {
    if (timestamp >= burst.until || !burst.jobs.length) continue;
    bursts[surviving++] = burst;
    const [loudness, pitch, variance] = effects.levels(burst.voice);
    react(burst.effective, loudness, pitch, variance);
    loudest = Math.max(loudest, loudness);
    for (const job of burst.jobs) emissionJobs.push(job);
  }
  bursts.length = surviving;
  const active = emissionJobs.length > 0 || smoke.live.length > 0 || tintAlpha > 0 || effects.voices.size > 0;
  if (active || carry >= 1) {
    if (stepAt !== null) carry += Math.min(4, (timestamp - stepAt) * SIM_FPS / 1000);
    stepAt = timestamp;
    while (carry >= 1) {
      smoke.step(emissionJobs);
      if (settings.tint) {
        const rise = emissionJobs.length ? settings.fadeIn : 0;
        tintAlpha = clamp(tintAlpha + (rise - settings.fadeOut) / SIM_FPS, 0, 255);
      }
      carry--;
    }
  }
  renderer?.draw(smoke, settings.opacity);
  tintScene(loudest);
  if (active) queueFrame();
  else {
    stepAt = null;
    carry = 0;
    effects.prime(settings);
  }
}
fitScene();
queueFrame();
