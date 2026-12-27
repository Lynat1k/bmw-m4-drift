import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js';
import { RallyAudioEngine } from './audio';
import { createDaylightEnvMap, loadBmwM2Asset } from './bmwCar';
import { createCockpitRig } from './cockpit';
import { CarInput, RallyCarPhysics } from './physics';
import { RallyTrack, Season, SPRINT_DISTANCE, TrackLocation } from './track';
import { buildFogWorld, FogWorld } from './world';

type GameMode = 'sprint' | 'rally';
type GamePhase = 'lobby' | 'playing' | 'paused' | 'finished';
type CameraMode = 'cockpit' | 'chase';
type ResolutionMode = 'native' | 'uwqhd' | 'wfhd' | 'fhd';
type AntialiasMode = 'off' | 'fxaa' | 'smaa' | 'msaa4' | 'msaa4_smaa' | 'msaa8_smaa';

const STORAGE_GFX_KEY = 'fog_rally_gfx_v2';

interface SprintRecord {
  timeSec: number;
  avgKmh: number;
  date: string;
}

const STORAGE_RECORDS_KEY = 'fog_rally_sprint_records_v1';

// === ИНИЦИАЛИЗАЦИЯ THREE.JS + РЕАЛЬНЫЕ ДИНАМИЧЕСКИЕ ТЕНИ ===
const appEl = document.getElementById('app')!;
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  preserveDrawingBuffer: true,
  powerPreference: 'high-performance',
});
renderer.domElement.className = 'webgl';
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.98;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
appEl.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.environment = createDaylightEnvMap(renderer);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.04, 340);

// === ПОСТПРОЦЕССИНГ (MSAA HDR RENDER TARGET + SANITIZE HDR + BLOOM + OUTPUT + SMAA/FXAA + КИНЕМАТОГРАФИЧНЫЙ ЦВЕТОКОР) ===
const maxGpuSamples = renderer.capabilities.isWebGL2 ? Math.min(8, renderer.capabilities.maxSamples || 4) : 0;
const composerTarget = new THREE.WebGLRenderTarget(
  Math.max(1, Math.round(window.innerWidth * (window.devicePixelRatio || 1))),
  Math.max(1, Math.round(window.innerHeight * (window.devicePixelRatio || 1))),
  {
    type: THREE.HalfFloatType,
    samples: Math.min(4, maxGpuSamples),
  },
);
const composer = new EffectComposer(renderer, composerTarget);
const renderPass = new RenderPass(scene, camera);
composer.addPass(renderPass);

// Барьер против NaN/Infinity в HalfFloat-буфере ДО UnrealBloomPass (полностью исключает «чёрное солнце»!)
const sanitizeHdrShader = {
  uniforms: {
    tDiffuse: { value: null },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec3 rgb = c.rgb;
      // В GLSL (x != x) истинно для NaN; также ловим +Inf / отрицательные значения
      bvec3 bad = bvec3(
        !(rgb.r >= 0.0 && rgb.r <= 65000.0),
        !(rgb.g >= 0.0 && rgb.g <= 65000.0),
        !(rgb.b >= 0.0 && rgb.b <= 65000.0)
      );
      rgb = mix(rgb, vec3(1.4, 1.35, 1.25), vec3(bad));
      gl_FragColor = vec4(clamp(rgb, 0.0, 4.5), c.a);
    }
  `,
};
composer.addPass(new ShaderPass(sanitizeHdrShader));

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.15, // мягкое свечение фонарей, солнца и приборки без паразитных ореолов
  0.44,
  0.96, // высокий порог, чтобы не пересвечивать снег и мокрую дорогу
);
composer.addPass(bloomPass);

// ВАЖНО: OutputPass (ACES Filmic ToneMapping + Linear->sRGB) идёт ДО SMAA/FXAA и cinematicPass!
// Тогда SMAA/FXAA сглаживает чистое sRGB-изображение без шума зерна, а S-контраст работает строго в [0..1]!
composer.addPass(new OutputPass());

const smaaPass = new SMAAPass(
  Math.max(1, Math.round(window.innerWidth * (window.devicePixelRatio || 1))),
  Math.max(1, Math.round(window.innerHeight * (window.devicePixelRatio || 1))),
);
smaaPass.enabled = true;
composer.addPass(smaaPass);

const fxaaPass = new ShaderPass(FXAAShader);
fxaaPass.enabled = false;
composer.addPass(fxaaPass);

const cinematicShader = {
  uniforms: {
    tDiffuse: { value: null },
    uSpeedNorm: { value: 0.0 },
    uTime: { value: 0.0 },
    uImpactFlash: { value: 0.0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uSpeedNorm;
    uniform float uTime;
    uniform float uImpactFlash;
    varying vec2 vUv;

    float rand(vec2 co) {
      return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float dist = length(centered);

      // Лёгкая оптическая хроматическая аберрация по краям, усиливается на скорости и при жёстком ударе!
      float ca = (0.0005 + uSpeedNorm * 0.0018 + uImpactFlash * 0.011) * dist;
      float r = texture2D(tDiffuse, vUv + centered * ca).r;
      float g = texture2D(tDiffuse, vUv).g;
      float b = texture2D(tDiffuse, vUv - centered * ca).b;
      vec3 col = clamp(vec3(r, g, b), 0.0, 1.0);

      // Контрастная зимняя цветокоррекция: глубокие холодные синие тени и чистые тёплые солнечные блики
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      vec3 shadowTint = vec3(0.89, 0.95, 1.08);
      vec3 highlightTint = vec3(1.04, 1.01, 0.96);
      col *= mix(shadowTint, highlightTint, smoothstep(0.14, 0.78, luma));

      // Безопасный S-контраст строго в [0..1] (добавляет глубину теням, убирает плоскую серость!)
      col = clamp(col, 0.0, 1.0);
      col = mix(col, col * col * (3.0 - 2.0 * col), 0.24);

      // Деликатная виньетка объектива + резкое ударное потемнение краёв при столкновении с деревом!
      float vig = smoothstep(0.95 - uImpactFlash * 0.16, 0.36 - uImpactFlash * 0.12, dist);
      col *= mix(0.74 - uImpactFlash * 0.36, 1.0, vig);

      // Тонкое киноплёночное зерно (убирает бандинг в тумане)
      float grain = (rand(vUv * 800.0 + fract(uTime)) - 0.5) * 0.014;
      col = clamp(col + grain, 0.0, 1.0);
      gl_FragColor = vec4(col, 1.0);
    }
  `,
};
const cinematicPass = new ShaderPass(cinematicShader);
composer.addPass(cinematicPass);

// === СОСТОЯНИЕ ИГРЫ И НАСТРОЙКИ ===
function loadSavedGfx(): {
  resMode: ResolutionMode;
  aaMode: AntialiasMode;
  renderScale: number;
  chaseCamHeight: number;
  chaseCamPitchDeg: number;
  plateText: string;
  plateEnabled: boolean;
} {
  try {
    const raw = localStorage.getItem(STORAGE_GFX_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        resMode: (['native', 'uwqhd', 'wfhd', 'fhd'].includes(p.resMode) ? p.resMode : 'uwqhd') as ResolutionMode,
        aaMode: (['off', 'fxaa', 'smaa', 'msaa4', 'msaa4_smaa', 'msaa8_smaa'].includes(p.aaMode)
          ? p.aaMode
          : 'msaa4_smaa') as AntialiasMode,
        renderScale: typeof p.renderScale === 'number' ? THREE.MathUtils.clamp(p.renderScale, 0.5, 1.5) : 1.0,
        chaseCamHeight: typeof p.chaseCamHeight === 'number' ? THREE.MathUtils.clamp(p.chaseCamHeight, 1.0, 2.6) : 1.80,
        chaseCamPitchDeg: typeof p.chaseCamPitchDeg === 'number' ? THREE.MathUtils.clamp(p.chaseCamPitchDeg, -12, 12) : -6.0,
        plateText: typeof p.plateText === 'string' ? p.plateText.slice(0, 10) : 'BMW M4',
        plateEnabled: typeof p.plateEnabled === 'boolean' ? p.plateEnabled : true,
      };
    }
  } catch {
    // ignore
  }
  return {
    resMode: 'uwqhd',
    aaMode: 'msaa4_smaa',
    renderScale: 1.0,
    chaseCamHeight: 1.80,
    chaseCamPitchDeg: -6.0,
    plateText: 'BMW M4',
    plateEnabled: true,
  };
}
const savedGfx = loadSavedGfx();
let resMode: ResolutionMode = savedGfx.resMode;
let aaMode: AntialiasMode = savedGfx.aaMode;
let renderScale = savedGfx.renderScale;
let chaseCamHeight = savedGfx.chaseCamHeight;
let chaseCamPitchDeg = savedGfx.chaseCamPitchDeg;
let plateText = savedGfx.plateText;
let plateEnabled = savedGfx.plateEnabled;
let lastRenderW = window.innerWidth;
let lastRenderH = window.innerHeight;
let fogDensity = 0.011;
let snowIntensity = 0.75;
let blizzardIntensity = 0.55;
let timeOfDayHour = 6.5;
let baseFov = 59;
let seatOffsetY = 0.03;
let seatOffsetZ = 0.14;
let lookYawOffset = 0;
let lookPitchOffset = 0;
let zoomHeld = false;
let showHands = false; // Чистый BMW M-руль по умолчанию; клавиша G включает/выключает перчатки!

let currentMode: GameMode = window.location.hash.startsWith('#sprint') ? 'sprint' : 'rally';
let currentSeason: Season = window.location.hash.includes('autumn') ? 'autumn' : 'winter';
let currentLocation: TrackLocation = window.location.hash.includes('coastal')
  ? 'coastal'
  : window.location.hash.includes('mountain')
    ? 'mountain'
    : 'forest';
let currentSeed = parseHashSeed() ?? 201434;
let phase: GamePhase = 'lobby';
let cameraMode: CameraMode = 'cockpit';
let lightsOn = false;
let userNightLightsPref = true;
let wipersOn = true;
let hudHidden = false;

let elapsedSec = 0;
let rallyCarryMeters = 0;
let shakeAmp = 0;
let impactRollKick = 0;
let impactPitchKick = 0;
let impactFovKick = 0;
let impactFlash = 0;
let chaseHeadingSmooth = 0;
let chaseCamYSmooth = 0;
let chaseSlopeSmooth = 0;
let chaseCamInitialized = false;

function parseHashSeed(): number | null {
  const m = window.location.hash.match(/rally=(\d+)/);
  return m ? Number(m[1]) : null;
}

const AA_LABELS: Record<AntialiasMode, string> = {
  off: 'Выкл',
  fxaa: 'FXAA',
  smaa: 'SMAA',
  msaa4: 'MSAA 4x',
  msaa4_smaa: 'MSAA 4x + SMAA',
  msaa8_smaa: 'Ультра 8x + SMAA',
};

function saveGfxPrefs(): void {
  try {
    localStorage.setItem(
      STORAGE_GFX_KEY,
      JSON.stringify({ resMode, aaMode, renderScale, chaseCamHeight, chaseCamPitchDeg, plateText, plateEnabled }),
    );
  } catch {
    // ignore
  }
}

function applyAntialiasing(mode: AntialiasMode): void {
  aaMode = mode;
  const reqMsaa = mode === 'msaa8_smaa' ? 8 : mode === 'msaa4' || mode === 'msaa4_smaa' ? 4 : 0;
  const targetSamples = Math.min(reqMsaa, maxGpuSamples);

  // Обновляем аппаратный WebGL2 MSAA прямо в буферах EffectComposer!
  if (composer.renderTarget1.samples !== targetSamples) {
    composer.renderTarget1.samples = targetSamples;
    composer.renderTarget1.dispose();
  }
  if (composer.renderTarget2.samples !== targetSamples) {
    composer.renderTarget2.samples = targetSamples;
    composer.renderTarget2.dispose();
  }

  smaaPass.enabled = mode === 'smaa' || mode === 'msaa4_smaa' || mode === 'msaa8_smaa';
  fxaaPass.enabled = mode === 'fxaa';

  const valAAEl = document.getElementById('valAA');
  if (valAAEl) valAAEl.textContent = AA_LABELS[mode];
  document.querySelectorAll<HTMLButtonElement>('#aaPresets .tod-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.aa === mode);
  });
  saveGfxPrefs();
}

function applyRenderSize(): void {
  const cssW = Math.max(1, window.innerWidth);
  const cssH = Math.max(1, window.innerHeight);
  const aspect = cssW / cssH;
  // Полное физическое разрешение монитора (без искусственного урезания dpr — на 3440×1440 рендерится честные 3440×1440!)
  const dpr = window.devicePixelRatio || 1;
  let baseW = Math.round(cssW * dpr);
  let baseH = Math.round(cssH * dpr);

  if (resMode === 'uwqhd') {
    baseW = 3440;
    baseH = Math.max(1, Math.round(3440 / aspect));
  } else if (resMode === 'wfhd') {
    baseW = 2560;
    baseH = Math.max(1, Math.round(2560 / aspect));
  } else if (resMode === 'fhd') {
    baseW = 1920;
    baseH = Math.max(1, Math.round(1920 / aspect));
  }

  // Защита от превышения максимального размера текстуры WebGL
  const maxTex = Math.min(renderer.capabilities.maxTextureSize || 4096, 6144);
  let targetW = Math.max(320, Math.round(baseW * renderScale));
  let targetH = Math.max(240, Math.round(baseH * renderScale));
  if (targetW > maxTex) {
    const k = maxTex / targetW;
    targetW = maxTex;
    targetH = Math.max(240, Math.round(targetH * k));
  }
  if (targetH > maxTex) {
    const k = maxTex / targetH;
    targetH = maxTex;
    targetW = Math.max(320, Math.round(targetW * k));
  }

  lastRenderW = targetW;
  lastRenderH = targetH;

  // Устанавливаем pixelRatio = 1 и явный физический размер буфера targetW × targetH (пиксель-в-пиксель!)
  renderer.setPixelRatio(1);
  renderer.setSize(targetW, targetH, false);
  composer.setPixelRatio(1);
  composer.setSize(targetW, targetH);
  bloomPass.setSize(targetW, targetH);
  smaaPass.setSize(targetW, targetH);
  if (fxaaPass.material.uniforms['resolution']) {
    fxaaPass.material.uniforms['resolution'].value.set(1 / targetW, 1 / targetH);
  }
  camera.aspect = aspect;
  camera.updateProjectionMatrix();

  const valResEl = document.getElementById('valResInfo');
  if (valResEl) valResEl.textContent = `${targetW}×${targetH}`;
  document.querySelectorAll<HTMLButtonElement>('#resPresets .tod-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.res === resMode);
  });
}
applyAntialiasing(aaMode);
applyRenderSize();
window.addEventListener('resize', applyRenderSize);

// === ПОСТРОЕНИЕ ТРАССЫ, МИРА, КОКПИТА И BMW M4 ===
let track = new RallyTrack(currentMode, currentSeed, currentSeason, currentLocation);
let world: FogWorld = buildFogWorld(scene, track);
world.setFogDensity(fogDensity);

const carRoot = new THREE.Group();
carRoot.name = 'player_car_root';
scene.add(carRoot);

const cockpit = createCockpitRig();
carRoot.add(cockpit.root);
// Фары ближнего света и ПТФ привязаны прямо к кузову carRoot — работают во ВСЕХ камерах (Салон и 3-е лицо)!
carRoot.add(cockpit.headlightsRoot);
cockpit.setLights(lightsOn);

const bmwCar = loadBmwM2Asset(scene, cockpit.materials, () => {
  bmwCar.setInteriorMode(cameraMode === 'cockpit');
  bmwCar.setLights(lightsOn);
  bmwCar.setSeason(currentSeason);
  bmwCar.setLicensePlate(plateText, plateEnabled);
  cockpit.alignWithBmwGeometry(bmwCar.geoInfo);
  forceReflectionRefresh = true;
  updateCarReflections(true);
});
carRoot.add(bmwCar.root);

const cameraMount = new THREE.Group();
carRoot.add(cameraMount);
cameraMount.add(camera);

const physics = new RallyCarPhysics(track);
const audio = new RallyAudioEngine();
audio.setSeason(currentSeason);

// === ЖИВЫЕ HDR-ОТРАЖЕНИЯ ОКРУЖЕНИЯ НА КУЗОВЕ И СТЁКЛАХ BMW M4 (CubeCamera + переиспользуемый PMREM) ===
const carCubeRT = new THREE.WebGLCubeRenderTarget(256, {
  type: THREE.HalfFloatType,
  generateMipmaps: true,
  minFilter: THREE.LinearMipmapLinearFilter,
});
const carCubeCamera = new THREE.CubeCamera(0.55, 210, carCubeRT);
scene.add(carCubeCamera);
const carPmremGen = new THREE.PMREMGenerator(renderer);
carPmremGen.compileCubemapShader();
let carPmremRT: THREE.WebGLRenderTarget | null = null;
let reflectionFrameCounter = 0;
let forceReflectionRefresh = true;

function updateCarReflections(force = false): void {
  if (!force && !forceReflectionRefresh) {
    reflectionFrameCounter++;
    if (phase === 'paused' || phase === 'finished') return;
    const cadence = phase === 'playing' && cameraMode === 'chase' ? 2 : 4;
    if (reflectionFrameCounter % cadence !== 0) return;
  }

  const p = physics.state.pos;
  carCubeCamera.position.set(p.x, p.y + 1.12, p.z);
  const prevCarVis = carRoot.visible;
  const prevShadows = renderer.shadowMap.enabled;
  carRoot.visible = false;
  renderer.shadowMap.enabled = false;
  world.setReflectionCaptureMode(true);
  bmwCar.setReflectionCaptureMode(true);
  carCubeCamera.update(renderer, scene);
  world.setReflectionCaptureMode(false);
  bmwCar.setReflectionCaptureMode(false);
  renderer.shadowMap.enabled = prevShadows;
  carRoot.visible = prevCarVis;

  carPmremRT = carPmremGen.fromCubemap(carCubeRT.texture, carPmremRT);
  renderer.setRenderTarget(null);
  bmwCar.setDynamicEnvMap(carPmremRT.texture, world.getNightFactor());
  forceReflectionRefresh = false;
}

// === DOM ЭЛЕМЕНТЫ ===
const hudEl = document.getElementById('hud')!;
const hudDistEl = document.getElementById('hudDist')!;
const hudTimeEl = document.getElementById('hudTime')!;
const hudProgressFill = document.getElementById('hudProgressFill')!;
const hudGearEl = document.getElementById('hudGear')!;
const hudSpeedEl = document.getElementById('hudSpeed')!;
const driftPillEl = document.getElementById('driftPill')!;
const pillLocationEl = document.getElementById('pillLocation')!;
const pillSeasonEl = document.getElementById('pillSeason')!;
const pillTimeEl = document.getElementById('pillTime')!;
const pillBlizzardEl = document.getElementById('pillBlizzard')!;
const pillCamEl = document.getElementById('pillCam')!;
const pillLightsEl = document.getElementById('pillLights')!;
const pillWipersEl = document.getElementById('pillWipers')!;
const pillFpsEl = document.getElementById('pillFps')!;

const CAMERA_LABELS: Record<CameraMode, string> = {
  cockpit: 'C: Салон',
  chase: 'C: 3-е лицо',
};

const pacenoteBoxEl = document.querySelector<HTMLElement>('.pacenote-box')!;
const paceArrowEl = document.getElementById('paceArrow')!;
const paceDistEl = document.getElementById('paceDist')!;
const paceRecEl = document.getElementById('paceRec')!;
const paceLabelEl = document.getElementById('paceLabel')!;
const minimapCanvas = document.getElementById('minimapCanvas') as HTMLCanvasElement;
const mmCtx = minimapCanvas.getContext('2d')!;

function setCameraMode(mode: CameraMode): void {
  cameraMode = mode;
  pillCamEl.textContent = CAMERA_LABELS[mode];
  cockpit.root.visible = mode === 'cockpit';
  // В режиме салона навигация встроена прямо в родной экран BMW iDrive — убираем лишний блок с лобового стекла!
  pacenoteBoxEl.style.display = mode === 'cockpit' ? 'none' : 'flex';
  bmwCar.setInteriorMode(mode === 'cockpit');
  world.setShadowFocus(mode === 'cockpit');
  audio.setCameraMode(mode);
  if (mode === 'chase') {
    chaseHeadingSmooth = physics.state.heading;
    lookYawOffset = 0;
    lookPitchOffset = 0;
    scene.add(camera);
  } else {
    lookYawOffset = 0;
    lookPitchOffset = 0;
    cameraMount.add(camera);
    camera.position.set(0, 0, 0);
  }
  syncCarTransform();
}
pacenoteBoxEl.style.display = cameraMode === 'cockpit' ? 'none' : 'flex';

function cycleCameraMode(): void {
  setCameraMode(cameraMode === 'cockpit' ? 'chase' : 'cockpit');
}

const lobbyOverlay = document.getElementById('lobbyOverlay')!;
const pauseOverlay = document.getElementById('pauseOverlay')!;
const finishOverlay = document.getElementById('finishOverlay')!;
const settingsOverlay = document.getElementById('settingsOverlay')!;
const stereoOverlay = document.getElementById('stereoOverlay')!;
const recordsListEl = document.getElementById('recordsList')!;

// === ФОРМАТИРОВАНИЕ И РЕКОРДЫ ===
function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const cs = Math.floor((sec * 100) % 100);
  return `${m}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function formatStereoTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function loadRecords(): SprintRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_RECORDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveSprintRecord(timeSec: number, avgKmh: number): boolean {
  const recs = loadRecords();
  const isBest = recs.length === 0 || timeSec < recs[0].timeSec;
  recs.push({
    timeSec,
    avgKmh: Math.round(avgKmh),
    date: new Date().toLocaleDateString('ru-RU'),
  });
  recs.sort((a, b) => a.timeSec - b.timeSec);
  localStorage.setItem(STORAGE_RECORDS_KEY, JSON.stringify(recs.slice(0, 5)));
  renderRecords();
  return isBest;
}

function renderRecords(): void {
  const recs = loadRecords().slice(0, 3);
  if (recs.length === 0) {
    recordsListEl.innerHTML = '<div class="rec-empty">Пока нет финишей — проедьте 2500 м!</div>';
    return;
  }
  recordsListEl.innerHTML = recs
    .map(
      (r, idx) =>
        `<div class="rec-item"><span>#${idx + 1} · ${r.date}</span><span><b>${formatTime(r.timeSec)}</b> · ${r.avgKmh} км/ч</span></div>`,
    )
    .join('');
}
renderRecords();

function formatClock(hour: number): string {
  const norm = ((hour % 24) + 24) % 24;
  const hh = Math.floor(norm);
  const mm = Math.floor((norm - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function getTimeOfDayLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h >= 5.5 && h < 8.0) return 'Рассвет';
  if (h >= 8.0 && h < 11.5) return 'Утро';
  if (h >= 11.5 && h < 15.5) return 'День';
  if (h >= 15.5 && h < 18.0) return 'Закат';
  if (h >= 18.0 && h < 20.0) return 'Сумерки';
  return 'Ночь';
}

const TOD_CYCLE_PRESETS = [6.5, 13.0, 16.8, 18.8, 23.0];

function applyTimeOfDay(hour: number): void {
  timeOfDayHour = ((hour % 24) + 24) % 24;
  world.setTimeOfDay(timeOfDayHour);
  const nf = world.getNightFactor();
  // Ближний свет работает в сумерках/ночью (по userNightLightsPref), а также автоматически внутри скальных тоннелей!
  const darkForLights = nf >= 0.50;
  lightsOn = darkForLights ? userNightLightsPref : false;
  cockpit.setLights(lightsOn);
  bmwCar.setLights(lightsOn);
  pillLightsEl.classList.toggle('on', lightsOn);
  pillLightsEl.textContent = lightsOn ? 'L: Ближний' : 'L: Фары выкл';
  // Ночью слегка приподнимаем экспозицию и мягкий bloom для фонарей, приборки и фар
  renderer.toneMappingExposure = THREE.MathUtils.lerp(0.98, 1.12, nf);
  bloomPass.strength = THREE.MathUtils.lerp(0.15, 0.30, nf);
  bloomPass.threshold = THREE.MathUtils.lerp(0.96, 0.86, nf);
  forceReflectionRefresh = true;

  const clk = formatClock(timeOfDayHour);
  const lbl = getTimeOfDayLabel(timeOfDayHour);
  pillTimeEl.textContent = `T: ${lbl} ${clk}`;
  const setTimeInp = document.getElementById('setTime') as HTMLInputElement | null;
  const valTimeEl = document.getElementById('valTime');
  if (setTimeInp) setTimeInp.value = String(timeOfDayHour);
  if (valTimeEl) valTimeEl.textContent = `${clk} ${lbl}`;
  document.querySelectorAll<HTMLButtonElement>('#todPresets .tod-btn').forEach((btn) => {
    const bh = Number(btn.dataset.hour);
    btn.classList.toggle('active', Math.abs(bh - timeOfDayHour) < 0.8);
  });
}

function applyBlizzard(val: number): void {
  blizzardIntensity = THREE.MathUtils.clamp(val, 0, 1);
  const lbl =
    currentSeason === 'autumn'
      ? blizzardIntensity < 0.05
        ? 'Штиль'
        : blizzardIntensity < 0.50
          ? 'Бриз'
          : blizzardIntensity < 0.88
            ? 'Листопад'
            : 'Ураган!'
      : blizzardIntensity < 0.05
        ? 'Штиль'
        : blizzardIntensity < 0.50
          ? 'Позёмка'
          : blizzardIntensity < 0.88
            ? 'Пурга'
            : 'Шторм!';
  pillBlizzardEl.textContent = `B: ${lbl}`;
  pillBlizzardEl.classList.toggle('on', blizzardIntensity >= 0.05);
  const inp = document.getElementById('setBlizzard') as HTMLInputElement | null;
  const valEl = document.getElementById('valBlizzard');
  if (inp) inp.value = String(blizzardIntensity);
  if (valEl) valEl.textContent = `${Math.round(blizzardIntensity * 100)}%`;
}

function syncSeasonUi(): void {
  const isAutumn = currentSeason === 'autumn';
  const isMountain = currentLocation === 'mountain';
  const isCoastal = currentLocation === 'coastal';
  pillLocationEl.textContent = isCoastal ? '🌊 Побережье' : isMountain ? '🏔️ Серпантин' : '🌲 Лес';
  pillSeasonEl.textContent = isAutumn ? '🍁 Осень/Лето' : '❄️ Зима';
  const badgeEl = document.getElementById('lobbyBadge');
  const leadEl = document.getElementById('lobbyLead');
  const lblPrecip = document.getElementById('lblPrecip');
  const lblWind = document.getElementById('lblWind');
  if (badgeEl) {
    if (isCoastal) {
      badgeEl.textContent = isAutumn
        ? '+22°C · BMW M4 Competition (RWD) · Прибрежное шоссе'
        : '−3°C · BMW M4 Competition (RWD) · Зимнее побережье';
    } else if (isMountain) {
      badgeEl.textContent = isAutumn
        ? '+14°C · BMW M4 Competition (RWD) · Горный серпантин'
        : '−6°C · BMW M4 Competition (RWD) · Зимний серпантин';
    } else {
      badgeEl.textContent = isAutumn
        ? '+7°C · BMW M4 Competition (RWD) · Дождливая осень'
        : '−4°C · BMW M4 Competition (RWD) · Зимний туман';
    }
  }
  if (leadEl) {
    if (isCoastal) {
      leadEl.innerHTML =
        'Заднеприводная BMW M4 Competition на <b>прибрежной трассе</b>: живой океан с прибоем и морскими скалами, каменные парапеты, эстакады над волнами, маяк на мысу и домики на зелёных склонах. Камера — клавиша <b>C</b>.';
    } else if (isMountain) {
      leadEl.innerHTML =
        'Заднеприводная BMW M4 Competition на <b>горном серпантине</b>: затяжные дуги и шпильки с отбойниками над обрывом, деревянные мосты у водопадов и каменные тоннели с эхом выхлопа. Камера — клавиша <b>C</b>.';
    } else {
      leadEl.innerHTML = isAutumn
        ? 'Заднеприводная BMW M4 Competition на мокрой осенней трассе в тумане и под дождём среди оранжево-красного леса и вихрей кленовых листьев. Переключайте камеру клавишей <b>C</b> (Салон / 3-е лицо).'
        : 'Заднеприводная BMW M4 Competition на заснеженной трассе в тумане. Газ в повороте срывает корму в управляемый занос — переключайте камеру клавишей <b>C</b> (Салон / 3-е лицо).';
    }
  }
  if (lblPrecip) lblPrecip.textContent = isAutumn ? 'Ливень и дождь' : 'Снегопад';
  if (lblWind) lblWind.textContent = isAutumn ? 'Ветер и листопад' : 'Пурга и позёмка';
  document.querySelectorAll<HTMLButtonElement>('.location-btn').forEach((b) => {
    b.classList.toggle('selected', b.dataset.location === currentLocation);
  });
  document.querySelectorAll<HTMLButtonElement>('#locationPresets .tod-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.location === currentLocation);
  });
  document.querySelectorAll<HTMLButtonElement>('.season-btn').forEach((b) => {
    b.classList.toggle('selected', b.dataset.season === currentSeason);
  });
  document.querySelectorAll<HTMLButtonElement>('#seasonPresets .tod-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.season === currentSeason);
  });
  document.querySelectorAll<HTMLImageElement>('img.track-thumb[data-thumb-loc]').forEach((img) => {
    const loc = img.dataset.thumbLoc;
    if (!loc) return;
    const nextSrc = `./previews/${loc}-${currentSeason}.jpg`;
    if (img.getAttribute('src') !== nextSrc) {
      img.setAttribute('src', nextSrc);
    }
  });
  applyBlizzard(blizzardIntensity);
}

function applyLocation(nextLoc: TrackLocation, rebuild = true): void {
  currentLocation = nextLoc;
  syncSeasonUi();
  if (rebuild) {
    rebuildRun(currentMode, currentSeed);
  }
}

function applySeason(nextSeason: Season, rebuild = true): void {
  currentSeason = nextSeason;
  bmwCar.setSeason(currentSeason);
  audio.setSeason(currentSeason);
  syncSeasonUi();
  if (rebuild) {
    rebuildRun(currentMode, currentSeed);
  }
}

const BLIZZARD_PRESETS = [0.0, 0.40, 0.75, 1.0];
function cycleBlizzard(): void {
  let nextIdx = 0;
  for (let i = 0; i < BLIZZARD_PRESETS.length; i++) {
    if (BLIZZARD_PRESETS[i] > blizzardIntensity + 0.06) {
      nextIdx = i;
      break;
    }
  }
  applyBlizzard(BLIZZARD_PRESETS[nextIdx]);
}

function cycleTimeOfDay(): void {
  let nextIdx = 0;
  for (let i = 0; i < TOD_CYCLE_PRESETS.length; i++) {
    if (TOD_CYCLE_PRESETS[i] > timeOfDayHour + 0.4) {
      nextIdx = i;
      break;
    }
  }
  applyTimeOfDay(TOD_CYCLE_PRESETS[nextIdx]);
}

// === УПРАВЛЕНИЕ РЕЖИМАМИ И ПЕРЕЗАПУСКОМ ===
function rebuildRun(mode: GameMode, seed?: number): void {
  currentMode = mode;
  currentSeed = seed ?? (mode === 'sprint' ? 201434 : Math.floor(100000 + Math.random() * 899999));
  window.history.replaceState(
    null,
    '',
    mode === 'sprint' ? '#sprint' : `#rally=${currentSeed}`,
  );

  world.dispose();
  track = new RallyTrack(currentMode, currentSeed, currentSeason, currentLocation);
  world = buildFogWorld(scene, track);
  world.setFogDensity(fogDensity);
  bmwCar.setSeason(currentSeason);
  audio.setSeason(currentSeason);
  applyTimeOfDay(timeOfDayHour);

  physics.reset(track);
  chaseHeadingSmooth = physics.state.heading;
  chaseCamInitialized = false;
  elapsedSec = 0;
  rallyCarryMeters = 0;
  shakeAmp = 0;
  impactRollKick = 0;
  impactPitchKick = 0;
  impactFovKick = 0;
  impactFlash = 0;
  cinematicPass.uniforms.uImpactFlash.value = 0;
  if (phase === 'lobby') {
    setupLobbyShowcase();
  } else {
    lobbyPreviewActive = false;
    bmwCar.updateWheels(0, 0, 0);
    setCameraMode(cameraMode);
  }
  forceReflectionRefresh = true;
  syncCarTransform();
}

function setPhase(next: GamePhase): void {
  phase = next;
  lobbyOverlay.classList.toggle('hidden', phase !== 'lobby');
  pauseOverlay.classList.toggle('hidden', phase !== 'paused');
  finishOverlay.classList.toggle('hidden', phase !== 'finished');
  if (phase === 'lobby') {
    setupLobbyShowcase();
    forceReflectionRefresh = true;
  } else if (phase === 'playing') {
    lobbyPreviewActive = false;
    hudEl.classList.toggle('hidden', hudHidden);
    settingsOverlay.classList.add('hidden');
    stereoOverlay.classList.add('hidden');
    bmwCar.updateWheels(0, 0, 0);
    setCameraMode(cameraMode);
    forceReflectionRefresh = true;
    audio.ensureStarted();
  }
}

function startDrive(): void {
  phase = 'playing';
  lobbyPreviewActive = false;
  rebuildRun(currentMode, currentMode === 'sprint' ? 201434 : currentSeed);
  setPhase('playing');
}

// === КЛАВИАТУРА, МЫШЬ, ТАЧ, ГЕЙМПАД ===
const keys = new Set<string>();
const touchInput = { left: false, right: false, gas: false, brake: false, handbrake: false };

window.addEventListener('keydown', (e) => {
  // Если пользователь печатает имя на номерном знаке в текстовом поле — не перехватываем игровые клавиши!
  const activeEl = document.activeElement as HTMLElement | null;
  if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA') && (activeEl as HTMLInputElement).type === 'text') {
    if (e.code === 'Escape' || e.code === 'Enter') activeEl.blur();
    return;
  }
  audio.ensureStarted();
  const code = e.code;
  keys.add(code);

  if (code === 'Escape' || code === 'KeyP') {
    if (!settingsOverlay.classList.contains('hidden')) {
      settingsOverlay.classList.add('hidden');
      return;
    }
    if (!stereoOverlay.classList.contains('hidden')) {
      stereoOverlay.classList.add('hidden');
      return;
    }
    if (phase === 'playing') setPhase('paused');
    else if (phase === 'paused') setPhase('playing');
  } else if (code === 'KeyR' && (phase === 'playing' || phase === 'paused' || phase === 'finished')) {
    startDrive();
  } else if (
    code === 'Enter' &&
    phase === 'lobby' &&
    settingsOverlay.classList.contains('hidden') &&
    stereoOverlay.classList.contains('hidden')
  ) {
    startDrive();
  } else if (code === 'KeyE') {
    wipersOn = !wipersOn;
    pillWipersEl.classList.toggle('on', wipersOn);
  } else if (code === 'KeyL') {
    // В сумерках и ночью переключаем ручную настройку фар; днём/на рассвете/на закате фары включает только тоннель
    if (world.getNightFactor() >= 0.50) {
      userNightLightsPref = !userNightLightsPref;
      lightsOn = userNightLightsPref;
    } else {
      lightsOn = world.getEnvironmentFactors().tunnelFactor >= 0.30;
    }
    cockpit.setLights(lightsOn);
    bmwCar.setLights(lightsOn);
    pillLightsEl.classList.toggle('on', lightsOn);
    pillLightsEl.textContent = lightsOn ? 'L: Ближний' : 'L: Фары выкл';
  } else if (code === 'KeyC') {
    cycleCameraMode();
  } else if (code === 'KeyT') {
    cycleTimeOfDay();
  } else if (code === 'KeyB') {
    cycleBlizzard();
  } else if (code === 'KeyH') {
    hudHidden = !hudHidden;
    hudEl.classList.toggle('hidden', hudHidden);
  } else if (code === 'KeyM') {
    const m = audio.toggleMute();
    document.getElementById('btnMute')!.textContent = m ? '🔇' : '🔊';
  } else if (code === 'KeyO') {
    stereoOverlay.classList.toggle('hidden');
  } else if (code === 'KeyK') {
    audio.togglePlayStereo();
  } else if (code === 'BracketLeft') {
    audio.prevTrack();
  } else if (code === 'BracketRight') {
    audio.nextTrack();
  } else if (code === 'KeyI') {
    zoomHeld = true;
  } else if (code === 'KeyF') {
    toggleFullscreen();
  } else if (code === 'KeyV') {
    toggleRecording();
  } else if (code === 'KeyG') {
    showHands = !showHands;
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
  if (e.code === 'KeyI') zoomHeld = false;
});

// Свободный обзор мышью в салоне (зажать ЛКМ и повести)
let draggingLook = false;
let lastMouseX = 0;
let lastMouseY = 0;
renderer.domElement.addEventListener('pointerdown', (e) => {
  audio.ensureStarted();
  if (phase !== 'playing') return;
  draggingLook = true;
  lastMouseX = e.clientX;
  lastMouseY = e.clientY;
});
window.addEventListener('pointermove', (e) => {
  if (!draggingLook) return;
  const dx = e.clientX - lastMouseX;
  const dy = e.clientY - lastMouseY;
  lastMouseX = e.clientX;
  lastMouseY = e.clientY;
  lookYawOffset = THREE.MathUtils.clamp(lookYawOffset - dx * 0.0045, -1.05, 1.05);
  lookPitchOffset = THREE.MathUtils.clamp(lookPitchOffset - dy * 0.0035, -0.45, 0.35);
});
window.addEventListener('pointerup', () => {
  draggingLook = false;
});

function bindTouchBtn(id: string, prop: keyof typeof touchInput): void {
  const el = document.getElementById(id);
  if (!el) return;
  const on = (e: Event) => {
    e.preventDefault();
    touchInput[prop] = true;
  };
  const off = (e: Event) => {
    e.preventDefault();
    touchInput[prop] = false;
  };
  el.addEventListener('pointerdown', on);
  el.addEventListener('pointerup', off);
  el.addEventListener('pointercancel', off);
  el.addEventListener('pointerleave', off);
}
bindTouchBtn('tLeft', 'left');
bindTouchBtn('tRight', 'right');
bindTouchBtn('tGas', 'gas');
bindTouchBtn('tBrake', 'brake');
bindTouchBtn('tHandbrake', 'handbrake');

function readInput(): CarInput {
  let throttle = keys.has('KeyW') || keys.has('ArrowUp') || touchInput.gas ? 1 : 0;
  let brake = keys.has('KeyS') || keys.has('ArrowDown') || touchInput.brake ? 1 : 0;
  let steer = 0;
  if (keys.has('KeyA') || keys.has('ArrowLeft') || touchInput.left) steer -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight') || touchInput.right) steer += 1;
  let handbrake = keys.has('Space') || touchInput.handbrake;

  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  const gp = pads[0];
  if (gp) {
    const ax = gp.axes[0] ?? 0;
    if (Math.abs(ax) > 0.12) steer = THREE.MathUtils.clamp(ax, -1, 1);
    const rt = gp.buttons[7]?.value ?? 0;
    const lt = gp.buttons[6]?.value ?? 0;
    if (rt > 0.08) throttle = Math.max(throttle, rt);
    if (lt > 0.08) brake = Math.max(brake, lt);
    if (gp.buttons[0]?.pressed || gp.buttons[1]?.pressed) handbrake = true;
  }

  return { throttle, brake, steer, handbrake };
}

// === ЗАПИСЬ ВИДЕО ЗАЕЗДА (MediaRecorder) ===
let mediaRecorder: MediaRecorder | null = null;
let recordedChunks: Blob[] = [];
const btnRec = document.getElementById('btnRec')!;

function toggleRecording(): void {
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    mediaRecorder.stop();
    btnRec.classList.remove('recording');
    return;
  }
  try {
    const stream = renderer.domElement.captureStream(30);
    recordedChunks = [];
    mediaRecorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
    mediaRecorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) recordedChunks.push(ev.data);
    };
    mediaRecorder.onstop = () => {
      const blob = new Blob(recordedChunks, { type: 'video/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `fog-rally-${Date.now()}.webm`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    };
    mediaRecorder.start();
    btnRec.classList.add('recording');
  } catch {
    btnRec.classList.remove('recording');
  }
}

function toggleFullscreen(): void {
  if (!document.fullscreenElement) {
    void document.documentElement.requestFullscreen?.();
  } else {
    void document.exitFullscreen?.();
  }
}

// === КНОПКИ UI И НАСТРОЙКИ ===
document.querySelectorAll<HTMLButtonElement>('.location-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const loc = (btn.dataset.location as TrackLocation) || 'forest';
    if (loc !== currentLocation) applyLocation(loc, true);
  });
});
document.querySelectorAll<HTMLButtonElement>('#locationPresets .tod-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const loc = (btn.dataset.location as TrackLocation) || 'forest';
    if (loc !== currentLocation) applyLocation(loc, true);
  });
});
pillLocationEl.addEventListener('click', () => {
  const next: TrackLocation =
    currentLocation === 'forest'
      ? 'mountain'
      : currentLocation === 'mountain'
        ? 'coastal'
        : 'forest';
  applyLocation(next, true);
});
document.querySelectorAll<HTMLButtonElement>('.season-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const s = (btn.dataset.season as Season) || 'winter';
    if (s !== currentSeason) applySeason(s, true);
  });
});
document.querySelectorAll<HTMLButtonElement>('#seasonPresets .tod-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const s = (btn.dataset.season as Season) || 'winter';
    if (s !== currentSeason) applySeason(s, true);
  });
});
pillSeasonEl.addEventListener('click', () => {
  applySeason(currentSeason === 'autumn' ? 'winter' : 'autumn', true);
});
syncSeasonUi();

document.querySelectorAll<HTMLButtonElement>('.mode-btn:not(.season-btn):not(.location-btn)').forEach((btn) => {
  const mode = btn.dataset.mode as GameMode;
  btn.classList.toggle('selected', mode === currentMode);
  btn.addEventListener('click', () => {
    currentMode = mode;
    document.querySelectorAll<HTMLButtonElement>('.mode-btn:not(.season-btn):not(.location-btn)').forEach((b) => {
      b.classList.toggle('selected', b.dataset.mode === currentMode);
    });
  });
});

document.getElementById('btnStartDrive')!.addEventListener('click', startDrive);
document.getElementById('btnResume')!.addEventListener('click', () => setPhase('playing'));
document.getElementById('btnRestart')!.addEventListener('click', startDrive);
document.getElementById('btnToLobby')!.addEventListener('click', () => setPhase('lobby'));
document.getElementById('btnFinishRetry')!.addEventListener('click', startDrive);
document.getElementById('btnFinishRally')!.addEventListener('click', () => {
  currentMode = 'rally';
  startDrive();
});
document.getElementById('btnFinishLobby')!.addEventListener('click', () => setPhase('lobby'));

document.getElementById('btnCam')!.addEventListener('click', cycleCameraMode);
document.getElementById('btnPause')!.addEventListener('click', () => {
  if (phase === 'playing') setPhase('paused');
  else if (phase === 'paused') setPhase('playing');
});
document.getElementById('btnRec')!.addEventListener('click', toggleRecording);
document.getElementById('btnFullscreen')!.addEventListener('click', toggleFullscreen);
document.getElementById('btnMute')!.addEventListener('click', () => {
  const m = audio.toggleMute();
  document.getElementById('btnMute')!.textContent = m ? '🔇' : '🔊';
});

const openSettings = () => settingsOverlay.classList.remove('hidden');
const openStereo = () => stereoOverlay.classList.remove('hidden');
document.getElementById('btnSettings')!.addEventListener('click', openSettings);
document.getElementById('btnLobbySettings')!.addEventListener('click', openSettings);
document.getElementById('btnPauseSettings')!.addEventListener('click', openSettings);
document.getElementById('btnCloseSettings')!.addEventListener('click', () => settingsOverlay.classList.add('hidden'));

document.getElementById('btnStereo')!.addEventListener('click', openStereo);
document.getElementById('btnLobbyStereo')!.addEventListener('click', openStereo);
document.getElementById('btnCloseStereo')!.addEventListener('click', () => stereoOverlay.classList.add('hidden'));

function bindRange(id: string, valId: string, fmt: (v: number) => string, onChange: (v: number) => void): void {
  const inp = document.getElementById(id) as HTMLInputElement;
  const valEl = document.getElementById(valId)!;
  const sync = () => {
    const v = Number(inp.value);
    valEl.textContent = fmt(v);
    onChange(v);
  };
  inp.addEventListener('input', sync);
  sync();
}

bindRange('setTime', 'valTime', (v) => `${formatClock(v)} ${getTimeOfDayLabel(v)}`, (v) => {
  applyTimeOfDay(v);
});
document.querySelectorAll<HTMLButtonElement>('#todPresets .tod-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    applyTimeOfDay(Number(btn.dataset.hour));
  });
});
pillTimeEl.addEventListener('click', cycleTimeOfDay);

bindRange('setFog', 'valFog', (v) => v.toFixed(3), (v) => {
  fogDensity = v;
  world.setFogDensity(v);
});
bindRange('setSnow', 'valSnow', (v) => `${Math.round(v * 100)}%`, (v) => {
  snowIntensity = v;
});
bindRange('setBlizzard', 'valBlizzard', (v) => `${Math.round(v * 100)}%`, (v) => {
  applyBlizzard(v);
});
pillBlizzardEl.addEventListener('click', cycleBlizzard);
document.querySelectorAll<HTMLButtonElement>('#resPresets .tod-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    resMode = (btn.dataset.res as ResolutionMode) || 'native';
    saveGfxPrefs();
    applyRenderSize();
  });
});
document.querySelectorAll<HTMLButtonElement>('#aaPresets .tod-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    applyAntialiasing((btn.dataset.aa as AntialiasMode) || 'msaa4_smaa');
  });
});
const scaleInputEl = document.getElementById('setScale') as HTMLInputElement;
if (scaleInputEl) scaleInputEl.value = String(renderScale);
bindRange('setScale', 'valScale', (v) => `${Math.round(v * 100)}%`, (v) => {
  renderScale = v;
  saveGfxPrefs();
  applyRenderSize();
});
const plateInputEl = document.getElementById('setPlateText') as HTMLInputElement | null;
const plateToggleBtn = document.getElementById('btnPlateToggle') as HTMLButtonElement | null;
const syncPlateUi = () => {
  if (plateInputEl && plateInputEl.value !== plateText) plateInputEl.value = plateText;
  if (plateToggleBtn) {
    plateToggleBtn.textContent = plateEnabled ? 'Вкл' : 'Выкл';
    plateToggleBtn.classList.toggle('active', plateEnabled);
  }
  bmwCar.setLicensePlate(plateText, plateEnabled);
};
if (plateInputEl) {
  plateInputEl.value = plateText;
  plateInputEl.addEventListener('input', () => {
    plateText = plateInputEl.value.slice(0, 10).toUpperCase();
    plateInputEl.value = plateText;
    if (plateText.length > 0 && !plateEnabled) plateEnabled = true;
    saveGfxPrefs();
    syncPlateUi();
  });
}
if (plateToggleBtn) {
  plateToggleBtn.addEventListener('click', () => {
    plateEnabled = !plateEnabled;
    saveGfxPrefs();
    syncPlateUi();
  });
}
syncPlateUi();

bindRange('setFov', 'valFov', (v) => `${Math.round(v)}°`, (v) => {
  baseFov = v;
});
bindRange('setSeatY', 'valSeatY', (v) => `${Math.round(v * 100)} см`, (v) => {
  seatOffsetY = v;
});
bindRange('setSeatZ', 'valSeatZ', (v) => `${Math.round(v * 100)} см`, (v) => {
  seatOffsetZ = v;
});
const chaseHInputEl = document.getElementById('setChaseH') as HTMLInputElement;
if (chaseHInputEl) chaseHInputEl.value = String(chaseCamHeight);
bindRange('setChaseH', 'valChaseH', (v) => `${v.toFixed(2)} м`, (v) => {
  chaseCamHeight = v;
  saveGfxPrefs();
});
const chasePitchInputEl = document.getElementById('setChasePitch') as HTMLInputElement;
if (chasePitchInputEl) chasePitchInputEl.value = String(chaseCamPitchDeg);
bindRange('setChasePitch', 'valChasePitch', (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}°`, (v) => {
  chaseCamPitchDeg = v;
  saveGfxPrefs();
});
bindRange('volMaster', 'valMaster', (v) => `${Math.round(v * 100)}%`, (v) => {
  audio.volMaster = v;
  audio.applyVolumes();
});
bindRange('volEngine', 'valEngine', (v) => `${Math.round(v * 100)}%`, (v) => {
  audio.volEngine = v;
  audio.applyVolumes();
});
bindRange('volTires', 'valTires', (v) => `${Math.round(v * 100)}%`, (v) => {
  audio.volTires = v;
  audio.applyVolumes();
});
bindRange('stVol', 'valStVol', (v) => `${Math.round(v * 100)}%`, (v) => {
  audio.setStereoVolume(v);
});

document.getElementById('stPlay')!.addEventListener('click', () => audio.togglePlayStereo());
document.getElementById('stNext')!.addEventListener('click', () => audio.nextTrack());
document.getElementById('stPrev')!.addEventListener('click', () => audio.prevTrack());
const stFiles = document.getElementById('stFiles') as HTMLInputElement;
stFiles.addEventListener('change', () => {
  if (stFiles.files && stFiles.files.length > 0) audio.loadFiles(stFiles.files);
});

// === ОТРИСОВКА МИНИ-КАРТЫ ===
function drawMinimap(): void {
  const s = physics.state;
  const pts = track.getUpcomingLocalPoints(s.pos, s.heading, s.distanceS, 140);
  const w = minimapCanvas.width;
  const h = minimapCanvas.height;
  mmCtx.clearRect(0, 0, w, h);

  if (pts.length < 2) return;

  const originX = w * 0.5;
  const originY = h - 22;
  const scale = 0.86;

  const grad = mmCtx.createLinearGradient(0, originY, 0, 10);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.55, '#d6e3f0');
  grad.addColorStop(1, 'rgba(180, 200, 220, 0.18)');

  mmCtx.strokeStyle = grad;
  mmCtx.lineWidth = 4.5;
  mmCtx.lineCap = 'round';
  mmCtx.lineJoin = 'round';
  mmCtx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const px = originX + pts[i].x * scale;
    const py = originY - pts[i].y * scale;
    if (i === 0) mmCtx.moveTo(px, py);
    else mmCtx.lineTo(px, py);
  }
  mmCtx.stroke();

  mmCtx.fillStyle = '#ff9c42';
  mmCtx.beginPath();
  mmCtx.moveTo(originX, originY - 9);
  mmCtx.lineTo(originX + 6, originY + 5);
  mmCtx.lineTo(originX, originY + 2);
  mmCtx.lineTo(originX - 6, originY + 5);
  mmCtx.closePath();
  mmCtx.fill();
}

// === ШОУРУМ-КАМЕРА ДЛЯ СТАРТОВОГО ЭКРАНА ===
let lobbyCamPhase = 0;
let lobbyPreviewActive = false;

function getLobbyShowcaseS(): number {
  if (currentLocation === 'coastal') {
    return track.headlands.length > 0 ? Math.max(30, track.headlands[0] - 95) : 150;
  }
  if (currentLocation === 'mountain') {
    const bridge = track.features.find((f) => f.kind === 'bridge');
    return bridge ? Math.max(24, bridge.sStart - 16) : 210;
  }
  return 68;
}

function setupLobbyShowcase(): void {
  hudEl.classList.add('hidden');
  lobbyPreviewActive = true;
  physics.teleport(getLobbyShowcaseS(), -0.25);
  chaseHeadingSmooth = physics.state.heading;
  chaseCamYSmooth = physics.state.pos.y;
  chaseSlopeSmooth = physics.state.projection.sample.slope;
  chaseCamInitialized = true;
  cockpit.root.visible = false;
  bmwCar.setInteriorMode(false);
  world.setShadowFocus(false);
  scene.add(camera);
  bmwCar.updateWheels(0, 0, -0.24);
  syncCarTransform();
}

// === СИНХРОНИЗАЦИЯ ПОЛОЖЕНИЯ МАШИНЫ И КАМЕРЫ ===
let manualLookLocked = false;

function syncCarTransform(dt = 0.016): void {
  const s = physics.state;
  carRoot.position.set(s.pos.x, s.pos.y + s.roadBumpY, s.pos.z);

  const pitchSlope = -Math.atan(s.projection.sample.slope);
  carRoot.rotation.order = 'YXZ';
  carRoot.rotation.y = -s.heading;
  carRoot.rotation.x = pitchSlope + s.bodyPitch;
  // Крен кузова = динамический крен в повороте + физический наклон на склоне сугроба!
  carRoot.rotation.z = s.bodyRoll + s.terrainRoll;

  if (phase === 'lobby' && lobbyPreviewActive) {
    lobbyCamPhase += dt * 0.22;
    const carFx = -Math.sin(s.heading);
    const carFz = Math.cos(s.heading);
    const carRx = -Math.cos(s.heading);
    const carRz = -Math.sin(s.heading);
    // Плавный кинематографичный маятник строго над полотном дороги / открытой правой стороной (не входит в левую скалу!)
    const sway = Math.sin(lobbyCamPhase);
    const along = -4.65 + (sway * 0.5 + 0.5) * 0.85;
    const lateral = 2.05 + 0.55 * Math.cos(lobbyCamPhase * 0.82);
    const camH = 1.28 + 0.16 * Math.sin(lobbyCamPhase * 0.7);
    camera.position.set(
      s.pos.x + carFx * along + carRx * lateral,
      s.pos.y + camH,
      s.pos.z + carFz * along + carRz * lateral,
    );
    camera.lookAt(
      s.pos.x + carFx * 5.2 - carRx * 0.15,
      s.pos.y + 0.92,
      s.pos.z + carFz * 5.2 - carRz * 0.15,
    );
    if (Math.abs(camera.fov - 46) > 0.05) {
      camera.fov = 46;
      camera.updateProjectionMatrix();
    }
    return;
  }

  const sx = (Math.random() - 0.5) * shakeAmp * 0.068;
  const sy = (Math.random() - 0.5) * shakeAmp * 0.062;
  const sRoll = (Math.random() - 0.5) * shakeAmp * 0.032 + impactRollKick;
  const sPitch = (Math.random() - 0.5) * shakeAmp * 0.025 + impactPitchKick;

  if (cameraMode === 'chase') {
    // Живая инерционная дрифт-камера (как в Forza / NFS):
    // при резком входе в поворот и в заносе камера плавно отстаёт и ориентируется частично по вектору полёта,
    // показывая BMW M4 красиво немного сбоку под углом, а на прямой мягко выравнивается за кормой!
    const carFx = -Math.sin(s.heading);
    const carFz = Math.cos(s.heading);
    const vLongNow = s.vx * carFx + s.vz * carFz;
    let targetCamHeading = s.heading;
    if (vLongNow > 3.0) {
      const velHeading = Math.atan2(-s.vx, s.vz);
      let velDiff = velHeading - s.heading;
      while (velDiff > Math.PI) velDiff -= Math.PI * 2;
      while (velDiff < -Math.PI) velDiff += Math.PI * 2;
      // На скорости и в заносе смешиваем курс носа с вектором движения (до 58% к траектории полёта, ограничено ±24°)
      const velBlend = Math.min(1, (vLongNow - 3.0) / 14.0) * 0.58;
      targetCamHeading = s.heading + THREE.MathUtils.clamp(velDiff * velBlend, -0.42, 0.42);
    }

    let hDiff = targetCamHeading - chaseHeadingSmooth;
    while (hDiff > Math.PI) hDiff -= Math.PI * 2;
    while (hDiff < -Math.PI) hDiff += Math.PI * 2;

    // Плавная пружинная задержка выравнивания (чуть мягче в активном дрифте, плавно догоняет на прямой!)
    const followSpeed = THREE.MathUtils.lerp(4.2, 2.8, s.driftIntensity);
    chaseHeadingSmooth += hDiff * (1 - Math.exp(-dt * followSpeed));

    // Ограничиваем предельный угол отставания от корпуса (±28°), чтобы на шпильках авто всегда оставалось в идеальном ракурсе!
    let lagFromCar = s.heading - chaseHeadingSmooth;
    while (lagFromCar > Math.PI) lagFromCar -= Math.PI * 2;
    while (lagFromCar < -Math.PI) lagFromCar += Math.PI * 2;
    const maxLag = 0.49; // ~28°
    if (lagFromCar > maxLag) chaseHeadingSmooth = s.heading - maxLag;
    else if (lagFromCar < -maxLag) chaseHeadingSmooth = s.heading + maxLag;

    // Плавное демпфирование вертикальной оси камеры и угла уклона — никаких резких скачков при езде!
    const targetY = s.pos.y + s.roadBumpY * 0.5;
    const targetSlope = s.projection.sample.slope;
    if (!chaseCamInitialized || Math.abs(targetY - chaseCamYSmooth) > 2.5) {
      chaseCamYSmooth = targetY;
      chaseSlopeSmooth = targetSlope;
      chaseCamInitialized = true;
    } else {
      chaseCamYSmooth += (targetY - chaseCamYSmooth) * Math.min(1, dt * 11.0);
      chaseSlopeSmooth += (targetSlope - chaseSlopeSmooth) * Math.min(1, dt * 7.5);
    }

    const camHeading = chaseHeadingSmooth - lookYawOffset;
    const fx = -Math.sin(camHeading);
    const fz = Math.cos(camHeading);
    // В дрифте камера чуть-чуть отдаляется, чтобы полностью показать боковой силуэт авто и фонтан снега!
    const distBack = 4.68 + Math.min(0.65, (s.speedKmh / 160) * 0.65) + s.driftIntensity * 0.45;
    const camHeight = chaseCamHeight;
    const slopeY = -chaseSlopeSmooth * 5.0;
    const pitchLiftY = Math.tan(THREE.MathUtils.degToRad(chaseCamPitchDeg)) * (distBack + 6.8);

    camera.position.set(
      s.pos.x - fx * distBack + sx,
      chaseCamYSmooth + camHeight + sy,
      s.pos.z - fz * distBack,
    );
    camera.lookAt(
      s.pos.x + fx * 6.8,
      chaseCamYSmooth + 0.94 + slopeY + pitchLiftY + lookPitchOffset * 2.5,
      s.pos.z + fz * 6.8,
    );

    const targetFov = (zoomHeld ? 42 : baseFov - 6 + Math.min(11, (s.speedKmh / 160) * 11)) - impactFovKick * 0.75;
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov += (targetFov - camera.fov) * (impactFovKick > 0.2 ? 0.42 : 0.14);
      camera.updateProjectionMatrix();
    }
    return;
  }

  // Держим chaseHeadingSmooth и высоту всегда синхронизированными с авто, чтобы при переключении C не было рывка
  chaseHeadingSmooth = s.heading;
  chaseCamYSmooth = s.pos.y;
  chaseSlopeSmooth = s.projection.sample.slope;
  chaseCamInitialized = true;

  // Вид из салона BMW M4: жёсткая посадка в ковше без лишнего раскачивания камеры!
  const speedPullback = Math.min(0.05, (s.speedKmh / 150) * 0.05);
  cameraMount.position.set(0.35 + sx, 1.13 + seatOffsetY + sy, -0.235 + seatOffsetZ - speedPullback);
  camera.rotation.order = 'YXZ';
  camera.rotation.y = Math.PI + lookYawOffset - s.steerSmoothed * 0.025;
  camera.rotation.x = -0.105 + lookPitchOffset + sPitch;
  camera.rotation.z = sRoll;

  const targetFov = (zoomHeld ? Math.max(32, baseFov - 22) : baseFov + Math.min(9, (s.speedKmh / 155) * 9)) - impactFovKick;
  if (Math.abs(camera.fov - targetFov) > 0.05) {
    camera.fov += (targetFov - camera.fov) * (impactFovKick > 0.2 ? 0.45 : 0.14);
    camera.updateProjectionMatrix();
  }
}

if (phase === 'lobby') {
  setupLobbyShowcase();
} else {
  syncCarTransform();
}

// === ГЛАВНЫЙ ЦИКЛ ===
let lastTime = performance.now();
let fpsAcc = 0;
let fpsFrames = 0;
let hudTick = 0;

function tick(now: number): void {
  requestAnimationFrame(tick);
  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;

  fpsAcc += dt;
  fpsFrames++;
  if (fpsAcc >= 0.5) {
    pillFpsEl.textContent = `${Math.round(fpsFrames / fpsAcc)} FPS`;
    fpsAcc = 0;
    fpsFrames = 0;
  }

  if (!draggingLook && !manualLookLocked) {
    lookYawOffset *= Math.exp(-dt * 5);
    lookPitchOffset *= Math.exp(-dt * 5);
  }

  shakeAmp *= Math.exp(-dt * 5.8);
  if (shakeAmp < 0.005) shakeAmp = 0;
  impactRollKick *= Math.exp(-dt * 9.5);
  impactPitchKick *= Math.exp(-dt * 9.0);
  impactFovKick *= Math.exp(-dt * 11.0);
  impactFlash *= Math.exp(-dt * 5.5);
  cinematicPass.uniforms.uImpactFlash.value = impactFlash;

  if (phase === 'playing') {
    const input = readInput();
    const state = physics.step(input, dt);
    elapsedSec += dt;

    if (state.impactImpulse > 0.05 && state.barrierHitKind === null) {
      const imp = state.impactImpulse;
      shakeAmp = Math.max(shakeAmp, 0.45 + imp * 1.95);
      impactRollKick = (Math.random() < 0.5 ? -1 : 1) * imp * 0.085;
      impactPitchKick = -imp * 0.075;
      impactFovKick = Math.max(impactFovKick, imp * 6.5);
      impactFlash = Math.max(impactFlash, imp * 0.85);
      audio.playTreeCrash(imp);
    }
    if (state.barrierHitImpulse > 0 && state.barrierHitKind) {
      shakeAmp = Math.max(shakeAmp, state.barrierHitImpulse * 0.55);
      audio.playBarrierHit(state.barrierHitKind, state.barrierHitImpulse, state.speedMs);
    }
    audio.updateBarrierScrape(state.barrierHitKind, state.barrierScrapeIntensity, state.speedKmh);
    if (state.barrierHitKind === 'metal' && state.barrierScrapeIntensity > 0.05) {
      bmwCar.emitBarrierSparks(
        state.pos,
        state.heading,
        state.lateralOffset >= 0 ? 1 : -1,
        state.barrierScrapeIntensity,
        dt,
      );
    }
    bmwCar.setDryDriftSmoke((currentLocation === 'mountain' || currentLocation === 'coastal') && currentSeason === 'autumn' && snowIntensity < 0.15);
    if (state.suspensionBump > 0.18) {
      shakeAmp = Math.max(shakeAmp, state.suspensionBump * 0.45);
      audio.playSnowThump(state.suspensionBump * 0.45);
    }
    if (state.justShifted) {
      audio.playExhaustPop(1);
    }
    if (state.justLiftedThrottle) {
      audio.playTurboFlutter(state.turboBoost);
      audio.playExhaustPop(2);
    }
    if (state.justPulledHandbrake) {
      audio.playHandbrakeClick();
    }

    bmwCar.setBraking(state.braking || input.handbrake, state.gearLabel === 'R');
    bmwCar.updateWheels(state.frontWheelSpin, state.rearWheelSpin, state.frontSteerRad);
    bmwCar.updateSteeringWheel(state.steerSmoothed, dt);
    bmwCar.updateEffects(
      state.pos,
      state.heading,
      state.speedMs,
      state.driftIntensity,
      state.snowDepth,
      dt,
      state.rearWheelSlip,
      world.getNightFactor(),
      world.getLampLightAt(state.pos),
    );
    const propHit = world.updateInteractions(state.pos, state.heading, state.vx, state.vz, dt);
    if (propHit.impact > 0) {
      shakeAmp = Math.max(shakeAmp, propHit.impact * 0.72);
      if (propHit.hitShrub) audio.playShrubBreak(state.speedMs);
      if (propHit.hitPost) audio.playPostHit(state.speedMs);
      if (propHit.hitSign) audio.playSignHit(state.speedMs);
      if (!propHit.hitShrub && !propHit.hitPost && !propHit.hitSign) {
        audio.playSnowThump(propHit.impact);
      }
    }
    world.updateTireTracks(
      state.pos,
      state.heading,
      state.speedMs,
      state.driftIntensity,
      state.rearWheelSlip,
      state.snowDepth,
      state.pos.y,
    );

    if (currentMode === 'sprint' && state.distanceS >= SPRINT_DISTANCE) {
      const avgKmh = (SPRINT_DISTANCE / Math.max(1, elapsedSec)) * 3.6;
      const isNewRecord = saveSprintRecord(elapsedSec, avgKmh);
      document.getElementById('finishTitle')!.textContent = isNewRecord
        ? 'Новый личный рекорд!'
        : 'Спецучасток пройден!';
      document.getElementById('finTime')!.textContent = formatTime(elapsedSec);
      document.getElementById('finAvg')!.textContent = `${Math.round(avgKmh)} км/ч`;
      setPhase('finished');
    }

    if (currentMode === 'rally' && state.distanceS >= track.totalLength - 450) {
      rallyCarryMeters += Math.round(state.distanceS);
      rebuildRun('rally');
    }

    const envNow = world.getEnvironmentFactors();
    const curNightNow = world.getNightFactor();
    const wantLightsNow = curNightNow >= 0.50 ? userNightLightsPref : envNow.tunnelFactor >= 0.30;
    if (wantLightsNow !== lightsOn) {
      lightsOn = wantLightsNow;
      cockpit.setLights(lightsOn);
      bmwCar.setLights(lightsOn);
      pillLightsEl.classList.toggle('on', lightsOn);
      pillLightsEl.textContent = lightsOn ? 'L: Ближний' : 'L: Фары выкл';
    }
    audio.setEnvironmentFactors(
      envNow.tunnelFactor,
      envNow.bridgeFactor,
      envNow.waterfallProximity,
      state.speedKmh,
      envNow.oceanSurfProximity ?? 0,
    );

    const curBlizGust = blizzardIntensity * world.getWindGust();
    audio.update(
      state.rpm,
      input.throttle,
      state.speedKmh,
      state.driftIntensity,
      state.rearWheelSlip,
      state.snowDepth,
      state.turboBoost,
      curBlizGust,
    );
    // Реальная освещённость лобового стекла: прямые лучи солнца (днём) + реальный свет ближайшего фонаря (ночью)!
    const curSunDir = world.getSunDir();
    const curNight = world.getNightFactor();
    const curLampLight = world.getLampLightAt(state.pos);
    const curLampColor = world.getLampColorAt(state.pos);
    const fwdX = -Math.sin(state.heading);
    const fwdZ = Math.cos(state.heading);
    const sunDot = Math.max(0, fwdX * curSunDir.x + fwdZ * curSunDir.z);
    // Ночью sunGlare = 0! Стекло подсвечивается ТОЛЬКО когда реально падают лучи солнца (днём) или свет фонаря (ночью)!
    const glareIntensity = Math.pow(sunDot, 1.8) * Math.max(0, 1 - curNight * 1.15);

    const pnNow = track.getNextPaceNote(state.distanceS);
    const totalDistNow = Math.round(rallyCarryMeters + state.distanceS);
    const stereoNow = audio.getStereoInfo();
    const navData = {
      upcomingPoints: track.getUpcomingLocalPoints(state.pos, state.heading, state.distanceS, 210),
      arrow: pnNow.arrow,
      severity: pnNow.severity,
      distanceText: pnNow.severity === 'straight' ? `${pnNow.distance}+ м` : `${pnNow.distance} м`,
      recommendedKmh: pnNow.recommendedKmh,
      label: pnNow.label,
      progressText:
        currentMode === 'sprint'
          ? `${Math.min(SPRINT_DISTANCE, Math.round(state.distanceS))} / ${SPRINT_DISTANCE} м`
          : `${totalDistNow} м · Ралли`,
      progressFrac:
        currentMode === 'sprint'
          ? Math.min(1, state.distanceS / SPRINT_DISTANCE)
          : (totalDistNow % 1000) / 1000,
      elapsedText: formatTime(elapsedSec),
      headingRad: state.heading,
      inSnowbank: state.snowDepth > 0.25,
      stereoText: stereoNow.playing ? `▶ ${stereoNow.name}` : stereoNow.name,
      timeText: formatClock(timeOfDayHour),
    };

    cockpit.update({
      speedKmh: state.speedKmh,
      rpm: state.rpm,
      gearLabel: state.gearLabel,
      steerAngle: state.steerSmoothed,
      handbrake: input.handbrake,
      lightsOn,
      wipersOn,
      snowIntensity: snowIntensity * (1 - envNow.tunnelFactor),
      blizzardGust: curBlizGust * (1 - envNow.tunnelFactor),
      snowSplash: state.snowSplash,
      driftIntensity: state.driftIntensity,
      slipAngleDeg: THREE.MathUtils.radToDeg(state.slipAngle),
      turboBoost: state.turboBoost,
      odometerKm: (rallyCarryMeters + state.odometerM) / 1000,
      showHands,
      glareIntensity,
      lampLight: curLampLight,
      lampColor: curLampColor,
      nightFactor: curNight,
      latG: -state.bodyRoll * 12,
      longG: -state.bodyPitch * 10,
      nav: navData,
      dt,
      onWiperSweep: () => audio.playWiperSwipe(),
    });
  } else {
    const state = physics.state;
    audio.update(920, 0, 0, 0, 0, 0, 0, blizzardIntensity * world.getWindGust());
    const pnIdle = track.getNextPaceNote(state.distanceS);
    cockpit.update({
      speedKmh: state.speedKmh,
      rpm: phase === 'lobby' ? 920 : state.rpm,
      gearLabel: state.gearLabel,
      steerAngle: state.steerSmoothed,
      handbrake: false,
      lightsOn,
      wipersOn: phase === 'lobby' ? true : wipersOn,
      snowIntensity,
      snowSplash: 0,
      driftIntensity: 0,
      slipAngleDeg: 0,
      turboBoost: 0,
      odometerKm: (rallyCarryMeters + state.odometerM) / 1000,
      showHands,
      glareIntensity: 0,
      lampLight: world.getLampLightAt(state.pos),
      lampColor: world.getLampColorAt(state.pos),
      nightFactor: world.getNightFactor(),
      nav: {
        upcomingPoints: track.getUpcomingLocalPoints(state.pos, state.heading, state.distanceS, 210),
        arrow: pnIdle.arrow,
        severity: pnIdle.severity,
        distanceText: pnIdle.severity === 'straight' ? `${pnIdle.distance}+ м` : `${pnIdle.distance} м`,
        recommendedKmh: pnIdle.recommendedKmh,
        label: pnIdle.label,
        progressText:
          currentMode === 'sprint'
            ? `${Math.min(SPRINT_DISTANCE, Math.round(state.distanceS))} / ${SPRINT_DISTANCE} м`
            : `${Math.round(rallyCarryMeters + state.distanceS)} м · Ралли`,
        progressFrac:
          currentMode === 'sprint' ? Math.min(1, state.distanceS / SPRINT_DISTANCE) : 0,
        elapsedText: formatTime(elapsedSec),
        headingRad: state.heading,
        inSnowbank: false,
        stereoText: 'GPS НАВИГАЦИЯ АКТИВНА',
        timeText: formatClock(timeOfDayHour),
      },
      dt,
    });
  }

  syncCarTransform(dt);
  carRoot.updateMatrixWorld(true);
  world.update(
    physics.state.pos,
    physics.state.speedMs,
    dt,
    snowIntensity,
    physics.state.heading,
    blizzardIntensity,
    lightsOn,
  );

  // Обновляем параметры постпроцессинга
  cinematicPass.uniforms.uSpeedNorm.value = Math.min(1, physics.state.speedKmh / 160);
  cinematicPass.uniforms.uTime.value = now * 0.001;

  // Обновляем HUD
  hudTick++;
  if (hudTick % 2 === 0) {
    const s = physics.state;
    const totalDist = Math.round(rallyCarryMeters + s.distanceS);
    if (currentMode === 'sprint') {
      const clamped = Math.min(SPRINT_DISTANCE, Math.round(s.distanceS));
      hudDistEl.innerHTML = `${clamped} <span>/ ${SPRINT_DISTANCE} м</span>`;
      hudProgressFill.style.width = `${(clamped / SPRINT_DISTANCE) * 100}%`;
    } else {
      hudDistEl.innerHTML = `${totalDist} <span>м · Ралли #${currentSeed}</span>`;
      hudProgressFill.style.width = `${((totalDist % 1000) / 1000) * 100}%`;
    }

    hudTimeEl.textContent = formatTime(elapsedSec);
    hudSpeedEl.textContent = String(Math.round(s.speedKmh));
    hudGearEl.textContent = s.gearLabel;
    const inSnowbank = s.snowDepth > 0.25;
    driftPillEl.textContent = inSnowbank
      ? currentSeason === 'autumn'
        ? 'ОБОЧИНА'
        : 'СУГРОБ'
      : `ЗАНОС ${Math.round(Math.abs(THREE.MathUtils.radToDeg(s.slipAngle)))}°`;
    driftPillEl.classList.toggle('show', s.driftIntensity > 0.20 || inSnowbank);

    const pn = track.getNextPaceNote(s.distanceS);
    paceArrowEl.textContent = pn.arrow;
    paceArrowEl.className = `pace-arrow ${pn.severity === 'hairpin' ? 'hairpin' : pn.severity === 'sharp' ? 'sharp' : ''}`;
    paceDistEl.textContent = pn.severity === 'straight' ? `${pn.distance}+ м` : `${pn.distance} м`;
    paceRecEl.textContent = `≈ ${pn.recommendedKmh} км/ч`;
    paceLabelEl.textContent = pn.label;
    drawMinimap();

    if (!stereoOverlay.classList.contains('hidden')) {
      const info = audio.getStereoInfo();
      document.getElementById('stereoTrack')!.textContent = info.name;
      document.getElementById('stereoState')!.textContent = info.playing ? 'PLAY ▶' : 'PAUSE ⏸';
      document.getElementById('stereoTime')!.textContent = `${formatStereoTime(info.current)} / ${formatStereoTime(info.duration)}`;
    }
  }

  // В режиме салона обновляем 3 живых зеркала (левое, правое, салонное) — в лобби салон скрыт!
  if (cameraMode === 'cockpit' && phase !== 'lobby') {
    cockpit.renderMirrors(renderer, scene, bmwCar.root);
  }

  updateCarReflections(false);
  composer.render();
}

requestAnimationFrame(tick);

// API для автоматической проверки в браузере (Playwright)
(window as unknown as Record<string, unknown>).__FOG_RALLY__ = {
  startDrive,
  setPhase,
  setCameraMode,
  setLocation: (loc: TrackLocation) => {
    applyLocation(loc, true);
    world.update(physics.state.pos, physics.state.speedMs, 0.016, snowIntensity, physics.state.heading, blizzardIntensity, lightsOn);
    forceReflectionRefresh = true;
    updateCarReflections(true);
    composer.render();
  },
  getTrackFeatures: () => ({
    location: currentLocation,
    season: currentSeason,
    mode: currentMode,
    timeOfDayHour,
    lightsOn,
    features: track.features,
    guardrailsCount: track.guardrails.length,
    stereoVolume: audio.getStereoInfo(),
  }),
  teleportToS: (s: number, lateralOffset = 0) => {
    physics.teleport(s, lateralOffset);
    chaseCamInitialized = false;
    chaseHeadingSmooth = physics.state.heading;
    chaseCamYSmooth = physics.state.pos.y;
    syncCarTransform();
    world.update(physics.state.pos, 0, 0.016, snowIntensity, physics.state.heading, blizzardIntensity, lightsOn);
    const env = world.getEnvironmentFactors();
    const wantLights = world.getNightFactor() >= 0.50 ? userNightLightsPref : env.tunnelFactor >= 0.30;
    if (wantLights !== lightsOn) {
      lightsOn = wantLights;
      cockpit.setLights(lightsOn);
      bmwCar.setLights(lightsOn);
      pillLightsEl.classList.toggle('on', lightsOn);
      pillLightsEl.textContent = lightsOn ? 'L: Ближний' : 'L: Фары выкл';
    }
    forceReflectionRefresh = true;
    updateCarReflections(true);
    composer.render();
    return { s, y: physics.state.pos.y, env, lightsOn };
  },
  setSeason: (season: Season) => {
    applySeason(season, true);
    world.update(physics.state.pos, physics.state.speedMs, 0.016, snowIntensity, physics.state.heading, blizzardIntensity, lightsOn);
    forceReflectionRefresh = true;
    updateCarReflections(true);
    composer.render();
  },
  setLicensePlate: (text: string, enabled = true) => {
    plateText = text.slice(0, 10).toUpperCase();
    plateEnabled = enabled;
    saveGfxPrefs();
    syncPlateUi();
    composer.render();
  },
  setTimeOfDay: (hour: number) => {
    applyTimeOfDay(hour);
    world.update(physics.state.pos, physics.state.speedMs, 0.016, snowIntensity, physics.state.heading, blizzardIntensity, lightsOn);
    forceReflectionRefresh = true;
    updateCarReflections(true);
    composer.render();
  },
  setBlizzard: (val: number) => {
    applyBlizzard(val);
    world.update(physics.state.pos, physics.state.speedMs, 0.016, snowIntensity, physics.state.heading, blizzardIntensity, lightsOn);
    composer.render();
  },
  setLook: (yaw: number, pitch: number, lock = true) => {
    manualLookLocked = lock;
    lookYawOffset = yaw;
    lookPitchOffset = pitch;
    syncCarTransform();
  },
  setWiperPhase: (rad: number) => {
    cockpit.setWiperPhaseForTest(rad);
    composer.render();
  },
  setLobbyPreviewPaused: (active: boolean) => {
    lobbyPreviewActive = active;
  },
  isBmwReady: () => bmwCar.ready,
  getGlassStats: () => bmwCar.geoInfo.stats,
  inspectMeshes: () => bmwCar.inspectMeshes(),
  getInteractionStats: () => world.getInteractionStats(),
  getAudioDebug: () => audio.getDebugState(),
  getTelemetry: () => {
    const s = physics.state;
    return {
      speedKmh: Math.round(s.speedKmh),
      slipDeg: Math.round(THREE.MathUtils.radToDeg(s.slipAngle)),
      driftIntensity: Number(s.driftIntensity.toFixed(2)),
      rearWheelSlip: Number(s.rearWheelSlip.toFixed(2)),
      lateralOffset: Number(s.lateralOffset.toFixed(2)),
      snowDepth: Number(s.snowDepth.toFixed(2)),
      terrainRollDeg: Number(THREE.MathUtils.radToDeg(s.terrainRoll).toFixed(1)),
      groundY: Number(s.pos.y.toFixed(2)),
      gear: s.gearLabel,
      rpm: Math.round(s.rpm),
    };
  },
  stepDrive: (seconds: number, throttle = 1, steer = 0, handbrake = false, brake = 0) => {
    setPhase('playing');
    const steps = Math.max(1, Math.round(seconds / 0.02));
    let maxImpact = 0;
    for (let i = 0; i < steps; i++) {
      const st = physics.step({ throttle, brake, steer, handbrake }, 0.02);
      if (st.impactImpulse > maxImpact) maxImpact = st.impactImpulse;
      elapsedSec += 0.02;
      bmwCar.setBraking(st.braking || handbrake, st.gearLabel === 'R');
      bmwCar.updateWheels(st.frontWheelSpin, st.rearWheelSpin, st.frontSteerRad);
      bmwCar.updateSteeringWheel(st.steerSmoothed, 0.02);
      bmwCar.updateEffects(
        st.pos,
        st.heading,
        st.speedMs,
        st.driftIntensity,
        st.snowDepth,
        0.02,
        st.rearWheelSlip,
        world.getNightFactor(),
        world.getLampLightAt(st.pos),
      );
      world.updateInteractions(st.pos, st.heading, st.vx, st.vz, 0.02);
      world.updateTireTracks(
        st.pos,
        st.heading,
        st.speedMs,
        st.driftIntensity,
        st.rearWheelSlip,
        st.snowDepth,
        st.pos.y,
      );
      const pnStep = track.getNextPaceNote(st.distanceS);
      cockpit.update({
        speedKmh: st.speedKmh,
        rpm: st.rpm,
        gearLabel: st.gearLabel,
        steerAngle: st.steerSmoothed,
        handbrake,
        lightsOn,
        wipersOn,
        snowIntensity,
        snowSplash: st.snowSplash,
        driftIntensity: st.driftIntensity,
        slipAngleDeg: THREE.MathUtils.radToDeg(st.slipAngle),
        turboBoost: st.turboBoost,
        odometerKm: (rallyCarryMeters + st.odometerM) / 1000,
        showHands,
        glareIntensity: 0,
        lampLight: world.getLampLightAt(st.pos),
        lampColor: world.getLampColorAt(st.pos),
        nightFactor: world.getNightFactor(),
        nav: {
          upcomingPoints: track.getUpcomingLocalPoints(st.pos, st.heading, st.distanceS, 210),
          arrow: pnStep.arrow,
          severity: pnStep.severity,
          distanceText: pnStep.severity === 'straight' ? `${pnStep.distance}+ м` : `${pnStep.distance} м`,
          recommendedKmh: pnStep.recommendedKmh,
          label: pnStep.label,
          progressText: `${Math.min(SPRINT_DISTANCE, Math.round(st.distanceS))} / ${SPRINT_DISTANCE} м`,
          progressFrac: Math.min(1, st.distanceS / SPRINT_DISTANCE),
          elapsedText: formatTime(elapsedSec),
          headingRad: st.heading,
          inSnowbank: st.snowDepth > 0.25,
          stereoText: 'GPS НАВИГАЦИЯ АКТИВНА',
          timeText: formatClock(timeOfDayHour),
        },
        dt: 0.02,
      });
    }
    syncCarTransform(0.02);
    carRoot.updateMatrixWorld(true);
    world.update(physics.state.pos, physics.state.speedMs, 0.02, snowIntensity, physics.state.heading, blizzardIntensity, lightsOn);
    if (cameraMode === 'cockpit') {
      cockpit.renderMirrors(renderer, scene, bmwCar.root);
    }
    composer.render();
    return {
      speedKmh: Math.round(physics.state.speedKmh),
      slipDeg: Math.round(THREE.MathUtils.radToDeg(physics.state.slipAngle)),
      lateralOffset: Number(physics.state.lateralOffset.toFixed(2)),
      snowDepth: Number(physics.state.snowDepth.toFixed(2)),
      rearWheelSlip: Number(physics.state.rearWheelSlip.toFixed(2)),
      maxImpact: Number(maxImpact.toFixed(2)),
      interactions: world.getInteractionStats(),
      renderSize: [lastRenderW, lastRenderH],
      aaMode,
    };
  },
  getGraphicsInfo() {
    return {
      resMode,
      aaMode,
      renderScale,
      renderWidth: lastRenderW,
      renderHeight: lastRenderH,
      canvasWidth: renderer.domElement.width,
      canvasHeight: renderer.domElement.height,
      msaaSamples: composer.renderTarget1.samples,
      smaaEnabled: smaaPass.enabled,
      fxaaEnabled: fxaaPass.enabled,
    };
  },
};
