import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { generateDungeon } from './generator.js';
import { DungeonView } from './view.js';

// ------------------------------------------------------------- three setup

const app = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.3;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x04060a);
scene.fog = new THREE.Fog(0x04060a, 160, 420);

const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -200, 400);
setIso(camera);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI / 2.05;
controls.zoomSpeed = 1.2;

scene.add(new THREE.AmbientLight(0x3d4c78, 2.2));
const keyLight = new THREE.DirectionalLight(0x8ea4cf, 0.55);
keyLight.position.set(30, 60, 20);
scene.add(keyLight);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight), 0.75, 0.65, 0.18);
composer.addPass(bloom);
composer.addPass(new OutputPass());

const view = new DungeonView(scene);

function setIso(cam) {
  cam.position.set(48, 44, 48);
  cam.lookAt(0, 0, 0);
}

let frustum = 30;
function applyFrustum() {
  const aspect = window.innerWidth / window.innerHeight;
  camera.left = -frustum * aspect;
  camera.right = frustum * aspect;
  camera.top = frustum;
  camera.bottom = -frustum;
  camera.updateProjectionMatrix();
}
applyFrustum();

window.addEventListener('resize', () => {
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
  applyFrustum();
});

// ------------------------------------------------------------------- ui

const $ = (id) => document.getElementById(id);
const ui = {
  name: $('dungeon-name'),
  seedMeta: $('meta-seed'),
  floorMeta: $('meta-floor'),
  connected: $('meta-connected'),
  chips: [...document.querySelectorAll('.chip')],
  seedInput: $('seed-input'),
  dice: $('dice-btn'),
  forge: $('forge-btn'),
  rooms: $('rooms-slider'),
  roomsVal: $('rooms-val'),
  loop: $('loop-slider'),
  loopVal: $('loop-val'),
  decor: $('decor-slider'),
  decorVal: $('decor-val'),
  graph: $('graph-toggle'),
  heat: $('heat-toggle'),
  anim: $('anim-toggle'),
  stats: {
    rooms: $('stat-rooms'),
    links: $('stat-links'),
    crit: $('stat-crit'),
    tiles: $('stat-tiles'),
    lights: $('stat-lights'),
    time: $('stat-time'),
  },
};

function randomSeed() {
  return Math.floor(100000 + Math.random() * 900000);
}

function readSeed() {
  const v = parseInt(ui.seedInput.value, 10);
  if (Number.isFinite(v)) return Math.abs(v) >>> 0;
  // Non-numeric seeds hash to a number so "gol'ek" works too.
  let h = 2166136261;
  for (const ch of ui.seedInput.value) {
    h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  }
  return h >>> 0;
}

function forge() {
  const dungeon = generateDungeon({
    seed: readSeed(),
    roomCount: +ui.rooms.value,
    loopiness: +ui.loop.value / 100,
    decorDensity: +ui.decor.value / 100,
  });

  view.build(dungeon, ui.anim.checked);

  ui.name.textContent = dungeon.name;
  ui.seedMeta.textContent = `seed ${dungeon.seed}`;
  ui.floorMeta.textContent = `floor ${dungeon.floor}`;
  ui.connected.textContent = dungeon.connected ? 'connected ✓' : 'disconnected ✗';
  ui.connected.className = dungeon.connected ? 'ok' : 'bad';

  const s = dungeon.stats;
  ui.stats.rooms.textContent = s.rooms;
  ui.stats.links.textContent = `${s.links} · ${s.loops}`;
  ui.stats.crit.textContent = `${s.critPath} rm`;
  ui.stats.tiles.textContent = s.floorTiles;
  ui.stats.lights.textContent = s.lights;
  ui.stats.time.textContent = `${s.genTime.toFixed(1)}ms`;

  // Fit the iso camera to the dungeon footprint.
  frustum = Math.max(dungeon.gridW, dungeon.gridH) * 0.46;
  applyFrustum();
  controls.target.set(0, 0, 0);
  setIso(camera);
}

function updateChips() {
  const p = view.buildProgress();
  const active = view.building ? Math.min(5, Math.floor(p * 6)) : 5;
  ui.chips.forEach((chip, i) => {
    chip.classList.toggle('active', i === active || (!view.building && i === 5));
    chip.classList.toggle('done', i < active);
  });
}

ui.forge.addEventListener('click', forge);
ui.dice.addEventListener('click', () => {
  ui.seedInput.value = randomSeed();
  forge();
});
ui.seedInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') forge();
});

for (const [slider, label, fmt] of [
  [ui.rooms, ui.roomsVal, (v) => v],
  [ui.loop, ui.loopVal, (v) => `${v}%`],
  [ui.decor, ui.decorVal, (v) => `${v}%`],
]) {
  slider.addEventListener('input', () => { label.textContent = fmt(slider.value); });
  slider.addEventListener('change', forge);
}

ui.graph.addEventListener('change', () => view.setGraphOverlay(ui.graph.checked));
ui.heat.addEventListener('change', () => view.setHeatmap(ui.heat.checked));

window.addEventListener('keydown', (e) => {
  if (e.target === ui.seedInput) return;
  if (e.code === 'Space') {
    e.preventDefault();
    view.skipBuild();
  } else if (e.code === 'KeyG') {
    ui.graph.checked = !ui.graph.checked;
    view.setGraphOverlay(ui.graph.checked);
  } else if (e.code === 'KeyH') {
    ui.heat.checked = !ui.heat.checked;
    view.setHeatmap(ui.heat.checked);
  } else if (e.code === 'KeyR') {
    ui.seedInput.value = randomSeed();
    forge();
  }
});

// ------------------------------------------------------------------ loop

function tick() {
  requestAnimationFrame(tick);
  controls.update();
  view.update();
  updateChips();
  composer.render();
}

ui.seedInput.value = randomSeed();
forge();
tick();
