import * as THREE from 'three';
import {
  AutumnLeavesSystem,
  AutumnRainSystem,
  createAutumnBushLeafTexture,
  createAutumnCanopyLeafTexture,
  createAutumnGroundTextures,
  createAutumnLeafyShrubGeometry,
  createAutumnLeavesSystem,
  createAutumnRainSystem,
  createAutumnRoadTextures,
  createGreenSpruceBoughTexture,
  createReal3DAutumnTree,
} from './autumnAssets';
import {
  buildCoastalStructures,
  createCoastalCliffTextures,
  createCoastalHighwayTextures,
} from './coastalAssets';
import {
  buildMountainStructures,
  createMountainRockTextures,
  MountainEnvFactors,
} from './mountainAssets';
import {
  COASTAL_PARAPET_LAT,
  evalCoastalCoveFactor,
  evalCrossSectionHeight,
  MOUNTAIN_GUARDRAIL_LAT,
  RallyTrack,
  ROAD_HALF_WIDTH,
  SEA_LEVEL_Y,
  SPRINT_DISTANCE,
} from './track';

export interface FogWorld {
  root: THREE.Group;
  fog: THREE.FogExp2;
  skyMesh: THREE.Mesh;
  sunLight: THREE.DirectionalLight;
  setShadowFocus: (cockpitMode: boolean) => void;
  setReflectionCaptureMode: (capturing: boolean) => void;
  setTimeOfDay: (hour: number) => void;
  getSunDir: () => THREE.Vector3;
  getNightFactor: () => number;
  getWindGust: () => number;
  getLampLightAt: (pos: THREE.Vector3) => number;
  getLampColorAt: (pos: THREE.Vector3, out?: THREE.Color) => THREE.Color;
  getEnvironmentFactors: () => MountainEnvFactors;
  update: (
    carPos: THREE.Vector3,
    carSpeedMs: number,
    dt: number,
    snowIntensity: number,
    carHeading?: number,
    blizzardIntensity?: number,
    lightsOn?: boolean,
  ) => void;
  updateTireTracks: (
    carPos: THREE.Vector3,
    carHeading: number,
    speedMs: number,
    driftIntensity: number,
    rearSlip: number,
    snowDepth: number,
    groundY: number,
  ) => void;
  updateInteractions: (
    carPos: THREE.Vector3,
    carHeading: number,
    carVx: number,
    carVz: number,
    dt: number,
  ) => {
    impact: number;
    kind: 'shrub' | 'post' | 'sign' | null;
    hitShrub: boolean;
    hitPost: boolean;
    hitSign: boolean;
  };
  getInteractionStats: () => {
    brokenShrubs: number;
    knockedPosts: number;
    knockedSigns: number;
    totalTreeColliders: number;
  };
  setFogDensity: (density: number) => void;
  dispose: () => void;
}

/** Высокодетализированные PBR-текстуры зимней дороги (цвет + глянцевый лёд в колеях + рельеф) */
function createWinterRoadTextures(): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 1024;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const r = document.createElement('canvas');
  r.width = size;
  r.height = size;
  const rtx = r.getContext('2d')!;

  const b = document.createElement('canvas');
  b.width = size;
  b.height = size;
  const btx = b.getContext('2d')!;

  // Базовый укатанный зимний снег (слегка голубовато-серый в тени, чистый на свету)
  ctx.fillStyle = '#cfd8e2';
  ctx.fillRect(0, 0, size, size);
  // В roughnessMap белый = 1.0 (матовый снег), тёмный = 0.15 (гладкий блестящий лёд!)
  rtx.fillStyle = '#e6e6e6';
  rtx.fillRect(0, 0, size, size);
  btx.fillStyle = '#9a9a9a';
  btx.fillRect(0, 0, size, size);

  // Две широкие раскатанные тёмно-ледяные колеи с зеркальным блеском
  const drawRut = (cx: number, halfW: number, darkness: number) => {
    const g = ctx.createLinearGradient(cx - halfW, 0, cx + halfW, 0);
    g.addColorStop(0, 'rgba(56, 65, 76, 0)');
    g.addColorStop(0.22, `rgba(66, 76, 88, ${darkness * 0.68})`);
    g.addColorStop(0.5, `rgba(42, 49, 58, ${darkness})`);
    g.addColorStop(0.78, `rgba(66, 76, 88, ${darkness * 0.68})`);
    g.addColorStop(1, 'rgba(56, 65, 76, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - halfW, 0, halfW * 2, size);

    // Шероховатый укатанный зимний накат в колеях (без «зеркального стекла»!)
    const rg = rtx.createLinearGradient(cx - halfW, 0, cx + halfW, 0);
    rg.addColorStop(0, 'rgba(182, 182, 182, 0)');
    rg.addColorStop(0.28, 'rgba(162, 162, 162, 0.85)');
    rg.addColorStop(0.5, 'rgba(136, 136, 136, 0.92)');
    rg.addColorStop(0.72, 'rgba(162, 162, 162, 0.85)');
    rg.addColorStop(1, 'rgba(182, 182, 182, 0)');
    rtx.fillStyle = rg;
    rtx.fillRect(cx - halfW, 0, halfW * 2, size);

    // Глубокое рельефное углубление колеи в bumpMap
    const bg = btx.createLinearGradient(cx - halfW, 0, cx + halfW, 0);
    bg.addColorStop(0, 'rgba(154,154,154,0)');
    bg.addColorStop(0.22, 'rgba(68,68,68,0.88)');
    bg.addColorStop(0.5, 'rgba(14,14,14,0.98)');
    bg.addColorStop(0.78, 'rgba(68,68,68,0.88)');
    bg.addColorStop(1, 'rgba(154,154,154,0)');
    btx.fillStyle = bg;
    btx.fillRect(cx - halfW, 0, halfW * 2, size);
  };

  drawRut(336, 142, 0.82);
  drawRut(688, 142, 0.82);
  // Лёгкий следовой накат посередине
  drawRut(512, 74, 0.22);

  // Мягкий переход в белый снег по самым краям полотна (чтобы дорога органично перетекала в сугробы!)
  for (const isLeft of [true, false]) {
    const x0 = isLeft ? 0 : size;
    const x1 = isLeft ? 155 : size - 155;
    const eg = ctx.createLinearGradient(x0, 0, x1, 0);
    eg.addColorStop(0, 'rgba(222, 231, 240, 1)');
    eg.addColorStop(0.55, 'rgba(218, 228, 238, 0.55)');
    eg.addColorStop(1, 'rgba(218, 228, 238, 0)');
    ctx.fillStyle = eg;
    ctx.fillRect(isLeft ? 0 : size - 155, 0, 155, size);
  }

  // Выраженная шероховатость, снежная каша, гребёнка от протекторов и комки укатанного снега
  for (let i = 0; i < 16000; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const isLight = Math.random() > 0.44;
    const v = isLight ? 236 : 48;
    const a = 0.05 + Math.random() * 0.13;
    const w = 1.6 + Math.random() * 4.2;
    const h = 8 + Math.random() * 34;
    ctx.fillStyle = `rgba(${v},${v + 4},${v + 9},${a})`;
    ctx.fillRect(x, y, w, h);

    const bv = isLight ? 238 : 22;
    btx.fillStyle = `rgba(${bv},${bv},${bv},${a * 1.9})`;
    btx.fillRect(x, y, w * 1.2, h * 0.75);

    const rv = isLight ? 242 : 138;
    rtx.fillStyle = `rgba(${rv},${rv},${rv},${a * 0.85})`;
    rtx.fillRect(x, y, w * 1.3, h * 0.8);
  }

  // Поперечная снежная гребёнка и замёрзшие комки на полотне (убирает эффект «стеклянного» полотна)
  for (let i = 0; i < 72; i++) {
    const cx = Math.random() * size;
    const cy = Math.random() * size;
    const rx = 55 + Math.random() * 195;
    const ry = 6 + Math.random() * 18;
    const light = Math.random() > 0.35;
    ctx.fillStyle = light
      ? `rgba(228, 236, 244, ${0.14 + Math.random() * 0.24})`
      : `rgba(82, 92, 106, ${0.10 + Math.random() * 0.16})`;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, (Math.random() - 0.5) * 0.25, 0, Math.PI * 2);
    ctx.fill();

    rtx.fillStyle = light ? 'rgba(242, 242, 242, 0.72)' : 'rgba(175, 175, 175, 0.45)';
    rtx.beginPath();
    rtx.ellipse(cx, cy, rx, ry, 0.1, 0, Math.PI * 2);
    rtx.fill();

    btx.fillStyle = light ? 'rgba(235, 235, 235, 0.55)' : 'rgba(38, 38, 38, 0.45)';
    btx.beginPath();
    btx.ellipse(cx, cy, rx, ry, 0.1, 0, Math.PI * 2);
    btx.fill();
  }

  const mkTex = (canvas: HTMLCanvasElement, isColor: boolean) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  };

  return {
    map: mkTex(c, true),
    roughnessMap: mkTex(r, false),
    bumpMap: mkTex(b, false),
  };
}

/** Текстура глубокого рыхлого снега с ветровой рябью и мягкой фактурой (без пластика!) */
function createSnowGroundTextures(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const b = document.createElement('canvas');
  b.width = size;
  b.height = size;
  const btx = b.getContext('2d')!;

  ctx.fillStyle = '#dde6ef';
  ctx.fillRect(0, 0, size, size);
  btx.fillStyle = '#808080';
  btx.fillRect(0, 0, size, size);

  // Выраженные ветровые волны-заструги и барханы на снегу
  for (let i = 0; i < 150; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const rx = 28 + Math.random() * 88;
    const ry = 7 + Math.random() * 24;
    const light = Math.random() > 0.45;
    ctx.fillStyle = light ? 'rgba(248, 252, 255, 0.30)' : 'rgba(154, 176, 202, 0.28)';
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0.18 + (Math.random() - 0.5) * 0.2, 0, Math.PI * 2);
    ctx.fill();

    btx.fillStyle = light ? 'rgba(235, 235, 235, 0.48)' : 'rgba(38, 38, 38, 0.48)';
    btx.beginPath();
    btx.ellipse(x, y, rx, ry, 0.18, 0, Math.PI * 2);
    btx.fill();
  }

  // Мелкая кристаллическая зернистость снега
  for (let i = 0; i < 9000; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const bright = Math.random() > 0.3 ? 255 : 175;
    ctx.fillStyle = `rgba(${bright}, ${bright}, ${Math.min(255, bright + 6)}, 0.16)`;
    ctx.fillRect(x, y, 2, 2);
    btx.fillStyle = `rgba(${bright}, ${bright}, ${bright}, 0.22)`;
    btx.fillRect(x, y, 2, 2);
  }

  const map = new THREE.CanvasTexture(c);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const bumpMap = new THREE.CanvasTexture(b);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = 4;

  return { map, bumpMap };
}

/** Процедурная PBR-текстура коры северной сосны/ели (вертикальные трещины, чешуйки, лёгкий иней) */
function createPineBarkTextures(): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const b = document.createElement('canvas');
  b.width = size;
  b.height = size;
  const btx = b.getContext('2d')!;

  ctx.fillStyle = '#3b2c22';
  ctx.fillRect(0, 0, size, size);
  btx.fillStyle = '#707070';
  btx.fillRect(0, 0, size, size);

  // Глубокие вертикальные трещины и чешуйчатые пластины коры
  for (let i = 0; i < 620; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const w = 3 + Math.random() * 14;
    const h = 28 + Math.random() * 110;
    const dark = Math.random() < 0.45;
    if (dark) {
      const v = 22 + Math.floor(Math.random() * 24);
      ctx.fillStyle = `rgba(${v + 12}, ${v + 4}, ${v}, 0.72)`;
      btx.fillStyle = `rgba(22, 22, 22, 0.75)`;
    } else {
      const r = 68 + Math.floor(Math.random() * 44);
      const g = Math.round(r * 0.74);
      const bl = Math.round(r * 0.56);
      ctx.fillStyle = `rgba(${r}, ${g}, ${bl}, 0.65)`;
      btx.fillStyle = `rgba(195, 195, 195, 0.62)`;
    }
    ctx.fillRect(x, y, w, h);
    btx.fillRect(x, y, w, h);
  }

  // Тонкие тёмные борозды коры
  for (let i = 0; i < 220; i++) {
    const x = Math.random() * size;
    ctx.strokeStyle = `rgba(18, 13, 10, ${0.45 + Math.random() * 0.35})`;
    ctx.lineWidth = 1.5 + Math.random() * 3.0;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    for (let y = 0; y <= size; y += 32) {
      ctx.lineTo(x + Math.sin(y * 0.04 + i) * 6, y);
    }
    ctx.stroke();

    btx.strokeStyle = 'rgba(10, 10, 10, 0.8)';
    btx.lineWidth = 2.5;
    btx.beginPath();
    btx.moveTo(x, 0);
    for (let y = 0; y <= size; y += 32) {
      btx.lineTo(x + Math.sin(y * 0.04 + i) * 6, y);
    }
    btx.stroke();
  }

  // Лёгкий морозный иней и снежная крошка в щелях коры
  for (let i = 0; i < 900; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    ctx.fillStyle = `rgba(218, 228, 238, ${0.08 + Math.random() * 0.22})`;
    ctx.fillRect(x, y, 2 + Math.random() * 4, 4 + Math.random() * 12);
  }

  const map = new THREE.CanvasTexture(c);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 5);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const bumpMap = new THREE.CanvasTexture(b);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 5);
  bumpMap.anisotropy = 4;

  return { map, bumpMap };
}

/**
 * Высокодетализированная альфа-текстура ОДНОЙ ЗАСНЕЖЕННОЙ ЕЛОВОЙ ЛАПЫ (512×512):
 * - Древесный побег от основания (y=512) к кончику (y=24)
 * - Десятки боковых веточек и тысячи тонких хвойных иголок с естественным тёмно-зелёным объёмом
 * - Рваные пушистые комья снега, лежащие сверху на хвойных веточках
 */
function createSpruceBoughTexture(): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  let rs = 994121;
  const rnd = () => {
    rs = (Math.imul(rs, 1664525) + 1013904223) >>> 0;
    return rs / 4294967296;
  };

  // Центральная деревянная ветка
  ctx.strokeStyle = '#332419';
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(256, 504);
  ctx.quadraticCurveTo(252, 260, 256, 36);
  ctx.stroke();

  // Вспомогательная функция рисования пушистой игольчатой веточки от (x0,y0) до (x1,y1)
  const drawNeedleShoot = (x0: number, y0: number, x1: number, y1: number, needleLen: number, shade: number) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    const ang = Math.atan2(dy, dx);

    // Тонкий стебель
    ctx.strokeStyle = '#2d2218';
    ctx.lineWidth = Math.max(1.5, needleLen * 0.14);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();

    // Густые иголки по обе стороны веточки!
    const steps = Math.max(8, Math.floor(len / 3.4));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const px = x0 + dx * t;
      const py = y0 + dy * t;
      const taper = 0.55 + 0.45 * Math.sin(t * Math.PI * 0.85 + 0.15);
      for (const side of [-1, 1] as const) {
        const na = ang + side * (0.62 + (rnd() - 0.5) * 0.36);
        const nl = needleLen * taper * (0.72 + rnd() * 0.52);
        const g = Math.round(36 + shade * 30 + t * 14 + rnd() * 14);
        const r = Math.round(g * 0.62);
        const b = Math.round(g * 0.68);
        ctx.strokeStyle = `rgb(${r}, ${g}, ${b})`;
        ctx.lineWidth = 1.6 + rnd() * 1.4;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + Math.cos(na) * nl, py + Math.sin(na) * nl);
        ctx.stroke();
      }
    }
  };

  const clampX = (x: number) => Math.max(30, Math.min(482, x));
  const clampY = (y: number) => Math.max(24, Math.min(490, y));

  // Слой 1: Теневые нижние веточки (строго в пределах [30, 482] — без обрезки по краям квада!)
  for (let row = 0; row < 20; row++) {
    const u = row / 19; // 0 = основание (низ), 1 = кончик (верх)
    const y0 = 474 - u * 418;
    const span = (1 - Math.pow(u, 0.85)) * 165 + 20;
    for (const side of [-1, 1] as const) {
      const spreadAng = -Math.PI * 0.5 + side * (0.58 + (1 - u) * 0.42 + (rnd() - 0.5) * 0.18);
      const len = span * (0.74 + rnd() * 0.30);
      const x1 = clampX(256 + Math.cos(spreadAng) * len);
      const y1 = clampY(y0 + Math.sin(spreadAng) * len);
      drawNeedleShoot(256, y0, x1, y1, 12 + (1 - u) * 9, 0.18 + u * 0.25);

      // Боковые под-побеги на длинных лапах
      if (len > 70) {
        const mx = (256 + x1) * 0.52;
        const my = (y0 + y1) * 0.52;
        for (const subSide of [-1, 1] as const) {
          const sa = spreadAng + subSide * (0.45 + rnd() * 0.22);
          const sl = len * (0.34 + rnd() * 0.18);
          drawNeedleShoot(mx, my, clampX(mx + Math.cos(sa) * sl), clampY(my + Math.sin(sa) * sl), 10 + (1 - u) * 6, 0.35 + u * 0.3);
        }
      }
    }
  }

  // Пышный центральный побег (прикрывает деревянную ось в mipmap-уровнях)
  drawNeedleShoot(256, 476, 256, 30, 17, 0.32);
  drawNeedleShoot(256, 474, 256, 38, 13, 0.50);

  // Слой 2: Естественные рваные шапки и хлопья снега поверх хвойных веточек!
  for (let row = 1; row < 18; row++) {
    const u = row / 18;
    const y0 = 464 - u * 404;
    const span = (1 - Math.pow(u, 0.88)) * 148 + 16;
    const blobs = Math.max(3, Math.round(10 - u * 6));
    for (let k = 0; k < blobs; k++) {
      const f = (k / Math.max(1, blobs - 1)) * 2 - 1;
      const sx = clampX(256 + f * span * (0.55 + rnd() * 0.40));
      const sy = clampY(y0 - Math.abs(f) * (24 + (1 - u) * 24) + (rnd() - 0.5) * 16);
      const rx = 10 + (1 - u * 0.4) * (10 + rnd() * 13);
      const ry = 5 + rnd() * 7;
      // Голубоватая тень под снежным комком
      ctx.fillStyle = 'rgba(174, 192, 212, 0.78)';
      ctx.beginPath();
      ctx.ellipse(sx, sy + 2.5, rx, ry, f * 0.35, 0, Math.PI * 2);
      ctx.fill();
      // Чистый пушистый снег сверху
      const bright = 224 + Math.floor(rnd() * 28);
      ctx.fillStyle = `rgba(${bright}, ${bright + 4}, ${Math.min(255, bright + 10)}, 0.92)`;
      ctx.beginPath();
      ctx.ellipse(sx, sy - 1, rx * 0.92, ry * 0.84, f * 0.35, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Создаёт ОБЪЁМНУЮ 3D-лапу хвои (куполообразная дуговая ветка + пересекающаяся наклонная «шторка» под ~68°),
 * благодаря чему ветки выглядят пушистыми и объёмными с любого ракурса — даже строго сбоку и снизу на обрыве!
 */
function createVolumetricBoughCluster(
  length: number,
  width: number,
  droopAmt: number,
  heightShade = 1.0,
  addCurtainFin = true,
  isFarLod = false,
): THREE.BufferGeometry {
  const segL = isFarLod ? 1 : 2;
  const segW = 2;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  // Часть A: глубокий арочный 3D-купол ветки (8 треуг. для ближнего LOD, 4 треуг. для дальнего!)
  for (let il = 0; il <= segL; il++) {
    const v = il / segL; // 0 = у ствола, 1 = кончик лапы
    const z = v * length;
    const yDroop = -Math.pow(v, 1.35) * droopAmt;

    for (let iw = 0; iw <= segW; iw++) {
      const u = iw / segW; // 0..1
      const x = (u - 0.5) * width;
      const yArch = (1 - Math.abs(u * 2 - 1)) * (width * 0.25) * (1 - v * 0.25);
      positions.push(x, yDroop + yArch, z);
      const nx = (u - 0.5) * 0.55;
      const ny = 0.78;
      const nz = 0.28 + v * 0.25;
      const invL = 1.0 / Math.hypot(nx, ny, nz);
      normals.push(nx * invL, ny * invL, nz * invL);
      uvs.push(u, 1 - v);

      // Нейтральное AO (без голубого оттенка, чтобы зелёная хвоя оставалась естественной!)
      const ao = THREE.MathUtils.clamp((0.36 + Math.pow(v, 0.75) * 0.68) * (0.62 + heightShade * 0.42), 0.32, 1.04);
      colors.push(ao, ao, ao);
    }
  }

  const rowStride = segW + 1;
  for (let il = 0; il < segL; il++) {
    for (let iw = 0; iw < segW; iw++) {
      const a = il * rowStride + iw;
      const b = a + 1;
      const c = (il + 1) * rowStride + iw;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  // Часть B: пересекающаяся диагональная свисающая «шторка» хвои (~68°), видимая строго анфас сбоку и снизу (2 треуг.)
  if (addCurtainFin && !isFarLod) {
    const finBase = positions.length / 3;
    const tiltCos = Math.cos(1.18);
    const tiltSin = Math.sin(1.18);
    const fSegL = 1;
    for (let il = 0; il <= fSegL; il++) {
      const v = 0.08 + (il / fSegL) * 0.84;
      const z = v * length;
      const yDroop = -Math.pow(v, 1.35) * droopAmt;
      const yMid = yDroop + width * 0.14 * (1 - v * 0.25) - width * 0.06;
      const finHalf = width * 0.28 * (1 - v * 0.32);

      for (let iw = 0; iw <= 1; iw++) {
        const s = iw === 0 ? -1 : 1;
        const dx = s * finHalf * tiltCos;
        const dy = s * finHalf * tiltSin;
        positions.push(dx, yMid + dy, z);
        const nx = tiltSin * 0.62;
        const ny = 0.68;
        const nz = 0.28;
        const invL = 1.0 / Math.hypot(nx, ny, nz);
        normals.push(nx * invL, ny * invL, nz * invL);
        uvs.push(iw, 1 - v);
        const ao = THREE.MathUtils.clamp((0.34 + Math.pow(v, 0.75) * 0.62) * (0.60 + heightShade * 0.40), 0.30, 1.0);
        colors.push(ao, ao, ao);
      }
    }
    indices.push(finBase, finBase + 2, finBase + 1, finBase + 1, finBase + 2, finBase + 3);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}

/** Исправляет резкую инверсию нормали у обратных граней DoubleSide-хвои, чтобы ветки снизу не чернели и не желтели */
function applyVolumetricConiferShading(mat: THREE.MeshStandardMaterial): void {
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (!gl_FrontFacing) {
          diffuseColor.rgb *= 0.80;
        }
        `,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (!gl_FrontFacing) {
          normal = normalize(mix(-normal, vec3(0.0, 0.84, 0.54), 0.58));
        }
        `,
      );
  };
}

/** Объединяет массив BufferGeometry с сохранением position, normal, uv и color */
function mergeTexturedGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIndices = 0;
  let hasColors = false;
  for (const g of geos) {
    totalVerts += g.getAttribute('position').count;
    totalIndices += g.index ? g.index.count : g.getAttribute('position').count;
    if (g.getAttribute('color')) hasColors = true;
  }

  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const col = hasColors ? new Float32Array(totalVerts * 3) : null;
  const idx = new Uint32Array(totalIndices);

  let vOff = 0;
  let iOff = 0;

  for (const g of geos) {
    const pAttr = g.getAttribute('position');
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const nAttr = g.getAttribute('normal');
    const uAttr = g.getAttribute('uv');
    const cAttr = g.getAttribute('color');
    const count = pAttr.count;

    for (let i = 0; i < count; i++) {
      const o3 = (vOff + i) * 3;
      const o2 = (vOff + i) * 2;
      pos[o3] = pAttr.getX(i);
      pos[o3 + 1] = pAttr.getY(i);
      pos[o3 + 2] = pAttr.getZ(i);
      norm[o3] = nAttr.getX(i);
      norm[o3 + 1] = nAttr.getY(i);
      norm[o3 + 2] = nAttr.getZ(i);
      if (uAttr) {
        uv[o2] = uAttr.getX(i);
        uv[o2 + 1] = uAttr.getY(i);
      }
      if (col) {
        col[o3] = cAttr ? cAttr.getX(i) : 1;
        col[o3 + 1] = cAttr ? cAttr.getY(i) : 1;
        col[o3 + 2] = cAttr ? cAttr.getZ(i) : 1;
      }
    }

    if (g.index) {
      for (let i = 0; i < g.index.count; i++) idx[iOff + i] = g.index.getX(i) + vOff;
      iOff += g.index.count;
    } else {
      for (let i = 0; i < count; i++) idx[iOff + i] = vOff + i;
      iOff += count;
    }
    vOff += count;
    g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

/**
 * ТИП 1 — ОБЪЁМНАЯ АЛЬПИЙСКАЯ ЕЛЬ:
 * - Живой слегка изогнутый 3D-ствол с корой
 * - 18 густых перекрывающихся спиральных мутовок с ниспадающими объёмными 3D-лапами (с вертикальной «шторкой» хвои!)
 * - Пышная 3-лучевая верхушка без плоских «тарелок» и пустых промежутков
 */
function createReal3DSpruce(isFarLod = false): {
  trunkGeo: THREE.BufferGeometry;
  boughsGeo: THREE.BufferGeometry;
} {
  const trunk = isFarLod
    ? new THREE.CylinderGeometry(0.05, 0.23, 12.0, 5, 1)
    : new THREE.CylinderGeometry(0.04, 0.23, 12.0, 6, 5);
  trunk.translate(0, 6.0, 0);
  if (!isFarLod) {
    const tPos = trunk.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < tPos.count; i++) {
      const py = tPos.getY(i);
      const bendW = Math.min(1, py / 2.2);
      tPos.setX(i, tPos.getX(i) + Math.sin(py * 0.42) * 0.08 * bendW);
      tPos.setZ(i, tPos.getZ(i) + Math.cos(py * 0.35) * 0.06 * bendW);
    }
    trunk.computeVertexNormals();
  }

  let rs = 44219;
  const rnd = () => {
    rs = (Math.imul(rs, 1664525) + 1013904223) >>> 0;
    return rs / 4294967296;
  };

  const boughs: THREE.BufferGeometry[] = [];
  const tiers = isFarLod ? 10 : 15;
  let bIdx = 0;
  for (let tier = 0; tier < tiers; tier++) {
    const u = tier / (tiers - 1); // 0 = низ, 1 = макушка
    const yBase = 0.80 + u * 10.6;
    const maxLen = THREE.MathUtils.lerp(2.85, 0.58, Math.pow(u, 0.82));
    const count = isFarLod ? 3 : tier < 4 ? 5 : tier < 10 ? 4 : 3;
    const goldenOffset = tier * 2.39996;
    const bendW = isFarLod ? 0 : Math.min(1, yBase / 2.2);
    const offX = Math.sin(yBase * 0.42) * 0.08 * bendW;
    const offZ = Math.cos(yBase * 0.35) * 0.06 * bendW;

    for (let k = 0; k < count; k++) {
      const ang = goldenOffset + (k / count) * Math.PI * 2 + (rnd() - 0.5) * 0.48;
      // Естественная асимметрия длины лап убирает «правильный конус»
      const len = maxLen * (0.72 + rnd() * 0.48);
      const w = isFarLod ? len * 1.05 : len * (0.88 + rnd() * 0.22);
      const droop = len * (0.28 + (1 - u) * 0.22);
      const useFin = !isFarLod && (bIdx++ % 3) !== 0; // ~67% веток с вертикальной шторкой хвои
      const g = createVolumetricBoughCluster(len, w, droop, u, useFin, isFarLod);
      g.rotateZ((rnd() - 0.5) * 0.45);
      // Грациозный ниспадающий угол 25°–38° перекрывает промежуток до нижнего яруса!
      g.rotateX(0.24 + (1 - u) * 0.20 + (rnd() - 0.5) * 0.10);
      g.rotateY(ang);
      g.translate(offX, yBase + (rnd() - 0.5) * 0.34, offZ);
      boughs.push(g);
    }
  }

  // Пышная остроконечная макушка ели
  const topOffX = isFarLod ? 0 : Math.sin(11.4 * 0.42) * 0.08;
  const topOffZ = isFarLod ? 0 : Math.cos(11.4 * 0.35) * 0.06;
  const topCount = isFarLod ? 2 : 3;
  for (let m = 0; m < topCount; m++) {
    const top = createVolumetricBoughCluster(1.55, 0.85, 0.08, 1.0, false, isFarLod);
    top.rotateX(-Math.PI * 0.44);
    top.rotateY((m * Math.PI) / topCount);
    top.translate(topOffX, 10.85, topOffZ);
    boughs.push(top);
  }

  return {
    trunkGeo: trunk,
    boughsGeo: mergeTexturedGeometries(boughs),
  };
}

/**
 * ТИП 2 — ГОРНАЯ СОСНА (изогнутый S-ствол, мощные восходящие ветви кроны и пышная неправильная крона
 * БЕЗ торчащих сухих колышков и плоских «телеграфных перекладин» в тумане!)
 */
function createReal3DTallPine(isFarLod = false): {
  trunkGeo: THREE.BufferGeometry;
  boughsGeo: THREE.BufferGeometry;
} {
  let rs = 88123;
  const rnd = () => {
    rs = (Math.imul(rs, 1664525) + 1013904223) >>> 0;
    return rs / 4294967296;
  };

  const trunkOffX = (y: number) => Math.sin(y * 0.24) * 0.34 * Math.min(1, y / 4.0);
  const trunkOffZ = (y: number) => Math.cos(y * 0.19) * 0.24 * Math.min(1, y / 4.0);

  const trunkParts: THREE.BufferGeometry[] = [];
  const mainTrunk = isFarLod
    ? new THREE.CylinderGeometry(0.08, 0.32, 18.4, 5, 3)
    : new THREE.CylinderGeometry(0.08, 0.32, 18.4, 6, 5);
  mainTrunk.translate(0, 9.2, 0);
  const mtPos = mainTrunk.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < mtPos.count; i++) {
    const py = mtPos.getY(i);
    mtPos.setX(i, mtPos.getX(i) + trunkOffX(py));
    mtPos.setZ(i, mtPos.getZ(i) + trunkOffZ(py));
  }
  mainTrunk.computeVertexNormals();
  trunkParts.push(mainTrunk);

  // 4 искривлённые восходящие несущие ветви кроны (только для ближнего LOD)
  if (!isFarLod) {
    for (let i = 0; i < 4; i++) {
      const y = 6.6 + i * 2.5 + (rnd() - 0.5) * 0.5;
      const len = 2.2 + rnd() * 1.1;
      const limb = new THREE.CylinderGeometry(0.03, 0.085, len, 4);
      limb.translate(0, len * 0.5, 0);
      limb.rotateZ(0.74 + rnd() * 0.34); // 42°–62° наружу
      limb.rotateY(i * 2.399 + rnd() * 0.6);
      limb.translate(trunkOffX(y), y, trunkOffZ(y));
      trunkParts.push(limb);
    }
  }

  const boughs: THREE.BufferGeometry[] = [];

  if (!isFarLod) {
    // Нижние асимметричные хвойные пучки (4.8..7.5 м) — оживляют силуэт ствола
    for (let k = 0; k < 3; k++) {
      const y = 5.0 + k * 0.95 + (rnd() - 0.5) * 0.35;
      const len = 1.9 + rnd() * 0.9;
      const g = createVolumetricBoughCluster(len, len * 0.95, len * 0.28, 0.35, true, false);
      g.rotateZ((rnd() - 0.5) * 0.65);
      g.rotateX(0.14 + (rnd() - 0.35) * 0.52);
      g.rotateY(k * 2.1 + rnd() * 0.9);
      g.translate(trunkOffX(y), y, trunkOffZ(y));
      boughs.push(g);
    }
  }

  // Основная пышная многоярусная крона альпийской сосны
  const tiers = isFarLod ? 7 : 10;
  let bIdx = 0;
  for (let tier = 0; tier < tiers; tier++) {
    const u = tier / (tiers - 1);
    const yBase = 7.5 + u * 10.5;
    const profile = Math.sin(Math.pow(u, 0.72) * Math.PI * 0.85 + 0.22);
    const maxLen = 1.90 + profile * 2.05;
    const count = 3;
    for (let k = 0; k < count; k++) {
      const ang = tier * 2.399 + (k / count) * Math.PI * 2 + (rnd() - 0.5) * 0.62;
      const len = maxLen * (0.72 + rnd() * 0.44);
      const w = isFarLod ? len * 1.08 : len * 0.96;
      const useFin = !isFarLod && (bIdx++ % 3) !== 0;
      const g = createVolumetricBoughCluster(len, w, len * 0.24, 0.4 + u * 0.6, useFin, isFarLod);
      g.rotateZ((rnd() - 0.5) * 0.65);
      g.rotateX(0.12 + (rnd() - 0.35) * 0.55);
      g.rotateY(ang);
      g.translate(trunkOffX(yBase), yBase + (rnd() - 0.5) * 0.75, trunkOffZ(yBase));
      boughs.push(g);
    }
  }

  // Округлая/рваная верхушечная шапка (17.6..18.5 м)
  const topCount = isFarLod ? 2 : 3;
  for (let m = 0; m < topCount; m++) {
    const y = 17.6 + m * 0.35;
    const top = createVolumetricBoughCluster(2.2, 1.90, 0.20, 1.0, !isFarLod, isFarLod);
    top.rotateZ((rnd() - 0.5) * 0.45);
    top.rotateX(-0.62 + (rnd() - 0.5) * 0.35);
    top.rotateY(m * (Math.PI * 2 / topCount) + rnd() * 0.5);
    top.translate(trunkOffX(y), y, trunkOffZ(y));
    boughs.push(top);
  }

  return {
    trunkGeo: mergeTexturedGeometries(trunkParts),
    boughsGeo: mergeTexturedGeometries(boughs),
  };
}

/**
 * ТИП 3 — ЗИМНИЙ ГОЛЫЙ ПОДЛЕСОК / КУСТАРНИК ИЗ ТОНКИХ ПРУТИКОВ (торчат прямо из сугробов у дороги!)
 */
function createWinterShrubGeometry(): THREE.BufferGeometry {
  let rs = 51729;
  const rnd = () => {
    rs = (Math.imul(rs, 1664525) + 1013904223) >>> 0;
    return rs / 4294967296;
  };
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 14; i++) {
    const h = 1.0 + rnd() * 1.65;
    const g = new THREE.CylinderGeometry(0.005, 0.018, h, 4);
    g.translate(0, h * 0.5, 0);
    g.rotateZ(0.18 + rnd() * 0.52);
    g.rotateY((i / 14) * Math.PI * 2 + (rnd() - 0.5) * 0.35);
    g.translate((rnd() - 0.5) * 0.28, -0.05, (rnd() - 0.5) * 0.28);
    parts.push(g);

    // Тонкое боковое ответвление прутика
    const sh = h * (0.35 + rnd() * 0.3);
    const sub = new THREE.CylinderGeometry(0.003, 0.009, sh, 4);
    sub.translate(0, sh * 0.5, 0);
    sub.rotateZ(0.45 + rnd() * 0.45);
    sub.rotateY(rnd() * Math.PI * 2);
    sub.translate((rnd() - 0.5) * 0.35, h * 0.48, (rnd() - 0.5) * 0.35);
    parts.push(sub);
  }
  return mergeTexturedGeometries(parts);
}

/** Мягкая органическая текстура глубокой тени (AO) на снегу прямо под кроной каждой ели и сосны */
function createCanopyShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  // Глубокое холодно-синее ядро тени у ствола и мягкий рваный силуэт нижних веток
  const rad = ctx.createRadialGradient(128, 128, 10, 128, 128, 120);
  rad.addColorStop(0, 'rgba(10, 19, 36, 0.82)');
  rad.addColorStop(0.38, 'rgba(13, 25, 46, 0.64)');
  rad.addColorStop(0.70, 'rgba(18, 33, 58, 0.28)');
  rad.addColorStop(1, 'rgba(18, 33, 58, 0)');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, size, size);

  // Ажурные лучи-тени от нижних лап ели
  ctx.save();
  ctx.translate(128, 128);
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2 + (i % 2) * 0.14;
    ctx.save();
    ctx.rotate(a);
    const lg = ctx.createLinearGradient(0, 0, 118, 0);
    lg.addColorStop(0, 'rgba(8, 16, 32, 0.45)');
    lg.addColorStop(0.65, 'rgba(14, 26, 48, 0.24)');
    lg.addColorStop(1, 'rgba(14, 26, 48, 0)');
    ctx.fillStyle = lg;
    ctx.beginPath();
    ctx.ellipse(52, 0, 56, 16 + (i % 3) * 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Мягкая круглая снежинка */
function createSnowflakeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.45, 'rgba(242, 248, 255, 0.78)');
  grad.addColorStop(1, 'rgba(235, 245, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Мягкий вытянутый воздушный шлейф снежной позёмки (стелется по дороге и сугробам на ветру!) */
function createSnowDriftStreakTexture(): THREE.CanvasTexture {
  const w = 128;
  const h = 64;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  ctx.save();
  ctx.translate(w * 0.5, h * 0.5);
  ctx.scale(2.0, 0.65);
  const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 30);
  g.addColorStop(0.0, 'rgba(248, 252, 255, 0.85)');
  g.addColorStop(0.32, 'rgba(236, 245, 255, 0.50)');
  g.addColorStop(0.68, 'rgba(222, 234, 248, 0.16)');
  g.addColorStop(1.0, 'rgba(215, 228, 242, 0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, 30, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Жёлто-чёрный раллийный шеврон поворота */
function createChevronTexture(pointingRight: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#e5a918';
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = '#181a1d';
  const dir = pointingRight ? 1 : -1;
  for (let i = -1; i <= 3; i++) {
    const bx = i * 84 + 22;
    ctx.beginPath();
    ctx.moveTo(bx, 0);
    ctx.lineTo(bx + 36, 0);
    ctx.lineTo(bx + 36 + dir * 42, 64);
    ctx.lineTo(bx + 36, 128);
    ctx.lineTo(bx, 128);
    ctx.lineTo(bx + dir * 42, 64);
    ctx.closePath();
    ctx.fill();
  }
  ctx.strokeStyle = '#15171a';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, 248, 120);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Создаёт процедурный GLSL-материал оптической звезды фонаря в морозном тумане (как в «−34°»: компактная линза, 6-лучевая звезда диафрагмы, тонкая анаморфная нить, мягкая дымка + дизеринг!) */
function createSmoothLampGlowMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
    uniforms: {
      uOpacity: { value: 0.0 },
      uSize: { value: new THREE.Vector2(56.0, 34.0) },
      uTint: { value: new THREE.Color(0xffb45c) },
      uDistNorm: { value: 0.0 },
    },
    vertexShader: `
      uniform vec2 uSize;
      varying vec2 vUv;
      varying float vNearFade;
      void main() {
        vUv = uv;
        // Идеальный экранный биллборд: всегда обращён к камере, горизонтальный луч всегда строго горизонтален!
        vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float viewZ = -mvCenter.z;
        // 1) Плавное затухание при приближении к камере (к 5.5 м строго 0 -> плоскость биллборда НИКОГДА не прошивает авто и торпеду!)
        float distFade = smoothstep(5.5, 13.5, viewZ);
        // 2) Физическое перекрытие блика козырьком крыши, когда фонарь уходит высоко вверх над головой водителя
        float elevRatio = mvCenter.y / max(1.0, viewZ);
        float roofFade = smoothstep(0.66, 0.34, elevRatio);
        vNearFade = distFade * roofFade;

        mvCenter.z += 0.18; // минимальный сдвиг, чтобы сам плафон не резал ядро блика
        mvCenter.xy += position.xy * uSize;
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      uniform vec2 uSize;
      uniform vec3 uTint;
      uniform float uDistNorm;
      varying vec2 vUv;
      varying float vNearFade;

      // Тонкий высокочастотный дизеринг (уничтожает любые 8-битные кольца/ступеньки на тёмном ночном небе!)
      float ign(vec2 p) {
        return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
      }

      // Настоящий оптический луч дифракции (узкий у лампы, плавно расширяется и растворяется в тумане!)
      float starRay(vec2 pa, vec2 dir, float baseW, float spread, float fadeRate) {
        float proj = dot(pa, dir);
        if (proj <= -0.02) return 0.0;
        float posProj = max(0.0, proj);
        float perp = abs(pa.x * dir.y - pa.y * dir.x);
        float w = baseW + posProj * spread;
        float radial = exp(-posProj * fadeRate);
        float lateral = exp(-pow(perp / w, 1.55));
        float startSoft = smoothstep(-0.02, 0.03, proj);
        return lateral * radial * startSoft;
      }

      void main() {
        float effOp = uOpacity * vNearFade;
        if (effOp < 0.003) discard;
        vec2 p = vUv * 2.0 - 1.0;
        float aspect = uSize.x / max(1.0, uSize.y);
        vec2 pa = vec2(p.x * aspect, p.y);
        float r2 = dot(pa, pa);
        float r = sqrt(r2);

        // Абсолютно бесшовное растворение в 0.000 задолго до краёв квада (никаких прямоугольных границ!)
        float edgeX = smoothstep(1.0, 0.32, abs(p.x));
        float edgeY = smoothstep(1.0, 0.32, abs(p.y));
        float quadMask = edgeX * edgeX * edgeY * edgeY;
        if (quadMask < 0.0005) discard;

        // 1) Компактная светящаяся линза плафона + мягкое воздушное свечение вокруг
        vec2 bulbP = vec2(pa.x * 1.05, pa.y * 2.10);
        float bulbCore = exp(-dot(bulbP, bulbP) * mix(420.0, 200.0, uDistNorm)) * mix(0.74, 0.88, uDistNorm);
        float tightHalo = exp(-r * mix(9.2, 7.6, uDistNorm)) * 0.21;

        // 2) Широкая, бархатная дымка рассеяния в морозном тумане (сильнее вниз под фонарь)
        float dirBias = mix(0.48, 1.16, smoothstep(0.32, -0.52, p.y));
        float outerFog = exp(-r2 * 2.3) * 0.132 * dirBias * mix(1.0, 0.72, uDistNorm);
        vec2 dp = vec2(pa.x * 0.90, (p.y + 0.34) * 0.94);
        float downMist = exp(-dot(dp, dp) * 3.6) * smoothstep(0.08, -0.26, p.y) * 0.135 * mix(1.0, 0.65, uDistNorm);

        // 3) Деликатная, нежная, приглушённая горизонтальная анаморфная нить (без резкой яркой полосы!)
        float ay = abs(p.y);
        float ax = abs(p.x);
        float anamThin = exp(-pow(ay * mix(95.0, 72.0, uDistNorm), 1.22)) * exp(-ax * ax * 1.65) * mix(0.16, 0.23, uDistNorm);
        float anamHalo = exp(-pow(ay * 34.0, 1.40)) * exp(-ax * ax * 3.2) * 0.032;

        // 4) Сдержанная, призрачная звёздная оптика (едва заметные мягкие лучи, тонущие в тумане — не яркая «звезда»!)
        vec2 dUpR = normalize(vec2(0.55, 0.835));
        vec2 dUpL = normalize(vec2(-0.55, 0.835));
        vec2 dDnR = normalize(vec2(0.54, -0.842));
        vec2 dDnL = normalize(vec2(-0.54, -0.842));
        vec2 dDnC = vec2(0.0, -1.0);

        float starUp = (starRay(pa, dUpR, 0.022, 0.145, 4.4) + starRay(pa, dUpL, 0.022, 0.145, 4.4)) * 0.068;
        float starDn = (starRay(pa, dDnR, 0.024, 0.155, 2.95) + starRay(pa, dDnL, 0.024, 0.155, 2.95)) * 0.102;
        float starBot = starRay(pa, dDnC, 0.032, 0.26, 3.8) * 0.045;
        float starTotal = (starUp + starDn + starBot) * mix(1.0, 0.78, uDistNorm);

        float lum = (bulbCore + tightHalo + outerFog + downMist + anamThin + anamHalo + starTotal) * quadMask * effOp;

        // Индивидуальная цветовая температура фонаря: янтарный ДНаТ или холодный LED, с чистым горячим центром линзы!
        vec3 coreCol = mix(uTint, vec3(1.0, 0.99, 0.97), 0.82);
        vec3 rayCol = mix(uTint, vec3(1.0, 0.98, 0.95), 0.28);
        vec3 col = mix(uTint, rayCol, clamp(starTotal * 2.2 + anamThin * 1.4, 0.0, 1.0));
        col = mix(col, coreCol, clamp(bulbCore * 1.25, 0.0, 1.0)) * lum;

        // Анти-бэндинговый дизеринг (плавно затухает в 0 на краю): полностью убирает 8-битные кольца в тёмных переходах!
        float dither = (ign(gl_FragCoord.xy) - 0.5) * (1.35 / 255.0);
        col = max(vec3(0.0), col + dither * smoothstep(0.0, 0.018, lum));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

function createFinishBannerTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#181e26';
  ctx.fillRect(0, 0, 512, 128);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 3; col++) {
      ctx.fillStyle = (row + col) % 2 === 0 ? '#eef2f6' : '#181e26';
      ctx.fillRect(col * 32, row * 32, 32, 32);
      ctx.fillRect(512 - (col + 1) * 32, row * 32, 32, 32);
    }
  }
  ctx.fillStyle = '#ff9c42';
  ctx.font = '800 44px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('ФИНИШ', 256, 52);
  ctx.fillStyle = '#dce6f0';
  ctx.font = '600 22px "Segoe UI", Arial, sans-serif';
  ctx.fillText('2500 М · СПРИНТ', 256, 94);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Атмосферное динамическое зимнее небо (Рассвет → День → Закат → Сумерки → Звёздная ночь в тумане) */
function createDaylightFogSky(sunDir: THREE.Vector3): THREE.Mesh {
  const geo = new THREE.SphereGeometry(290, 28, 18);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uHorizon: { value: new THREE.Color(0xc2d0de) },
      uMidSky: { value: new THREE.Color(0x9fb3c7) },
      uZenith: { value: new THREE.Color(0x6e87a1) },
      uCloudCol: { value: new THREE.Color(0xdce6f0) },
      uSunDir: { value: sunDir.clone().normalize() },
      uSunCol: { value: new THREE.Color(0xfff1d6) },
      uSunGlow: { value: 1.0 },
      uNightFactor: { value: 0.0 },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uHorizon;
      uniform vec3 uMidSky;
      uniform vec3 uZenith;
      uniform vec3 uCloudCol;
      uniform vec3 uSunDir;
      uniform vec3 uSunCol;
      uniform float uSunGlow;
      uniform float uNightFactor;
      varying vec3 vDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 col = mix(uHorizon, uMidSky, smoothstep(0.0, 0.26, h));
        col = mix(col, uZenith, smoothstep(0.20, 0.85, h));

        // Мягкая слоистая зимняя облачность (подкрашивается на рассвете/закате и темнеет ночью)
        if (d.y > 0.03) {
          vec2 uv = d.xz / (d.y + 0.18) * 1.4;
          float n = noise(uv) * 0.6 + noise(uv * 2.3 + 4.1) * 0.4;
          float cloudMask = smoothstep(0.03, 0.25, d.y) * smoothstep(0.85, 0.25, d.y);
          col = mix(col, uCloudCol, smoothstep(0.42, 0.78, n) * cloudMask * mix(0.45, 0.22, uNightFactor));
        }

        // Деликатные редкие звёзды в глубоком тёмном ночном небе сквозь морозную дымку
        if (uNightFactor > 0.30 && d.y > 0.16) {
          vec2 starUv = floor(d.xz / (d.y + 0.12) * 185.0);
          float s = hash(starUv);
          float star = smoothstep(0.9965, 0.9997, s) * smoothstep(0.16, 0.48, d.y) * smoothstep(0.30, 0.88, uNightFactor);
          col += vec3(0.68, 0.78, 0.94) * star * 0.36;
        }

        // Солнце (или холодная зимняя луна ночью) в туманной дымке
        float sunAmt = max(dot(d, uSunDir), 0.0);
        float halo = pow(sunAmt, 6.0) * 0.28 + pow(sunAmt, 36.0) * 0.44 + pow(sunAmt, 260.0) * 0.95;
        col += uSunCol * halo * uSunGlow;

        // Плавная дымка у линии горизонта
        col = mix(uHorizon, col, smoothstep(-0.02, 0.14, d.y));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

/**
 * Кольцевой буфер динамических следов от 4 шин (Skidmarks / Snow Ruts)
 * Оставляет тёмные вмятые колеи на снегу и жирные полосы в заносе и сугробах!
 */
class TireTrackSystem {
  public readonly mesh: THREE.Mesh;
  private readonly maxQuads = 1600;
  private readonly positions: Float32Array;
  private readonly alphas: Float32Array;
  private cursor = 0;
  private prevWheelPos: Array<THREE.Vector3 | null> = [null, null, null, null];
  private readonly geo: THREE.BufferGeometry;

  constructor() {
    this.positions = new Float32Array(this.maxQuads * 4 * 3);
    this.alphas = new Float32Array(this.maxQuads * 4);
    const indices = new Uint32Array(this.maxQuads * 6);
    for (let i = 0; i < this.maxQuads; i++) {
      const v = i * 4;
      const o = i * 6;
      indices[o] = v;
      indices[o + 1] = v + 1;
      indices[o + 2] = v + 2;
      indices[o + 3] = v + 1;
      indices[o + 4] = v + 3;
      indices[o + 5] = v + 2;
    }

    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1));
    this.geo.setIndex(new THREE.BufferAttribute(indices, 1));

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      side: THREE.DoubleSide,
      uniforms: {
        uColor: { value: new THREE.Color(0x283340) },
      },
      vertexShader: `
        attribute float aAlpha;
        varying float vAlpha;
        void main() {
          vAlpha = aAlpha;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        varying float vAlpha;
        void main() {
          if (vAlpha < 0.01) discard;
          gl_FragColor = vec4(uColor, vAlpha);
        }
      `,
    });

    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
  }

  public update(
    carPos: THREE.Vector3,
    carHeading: number,
    speedMs: number,
    driftIntensity: number,
    rearSlip: number,
    snowDepth: number,
    groundY: number,
  ): void {
    if (speedMs < 1.5) return;

    const fx = -Math.sin(carHeading);
    const fz = Math.cos(carHeading);
    const rx = -Math.cos(carHeading);
    const rz = -Math.sin(carHeading);

    // 4 колеса BMW M2: FL, FR, RL, RR
    const wheelOffsets = [
      { fwd: 1.32, right: -0.78, isRear: false },
      { fwd: 1.32, right: 0.78, isRear: false },
      { fwd: -1.37, right: -0.80, isRear: true },
      { fwd: -1.37, right: 0.80, isRear: true },
    ];

    let updated = false;
    for (let w = 0; w < 4; w++) {
      const wo = wheelOffsets[w];
      const wx = carPos.x + fx * wo.fwd + rx * wo.right;
      const wz = carPos.z + fz * wo.fwd + rz * wo.right;
      const wy = groundY + 0.038;
      const cur = new THREE.Vector3(wx, wy, wz);

      const prev = this.prevWheelPos[w];
      if (!prev) {
        this.prevWheelPos[w] = cur;
        continue;
      }

      const dist = cur.distanceTo(prev);
      if (dist > 4.5) {
        // Телепорт / перезапуск — сбрасываем ленту
        this.prevWheelPos[w] = cur;
        continue;
      }
      if (dist < 0.36) continue;

      // В глубоком сугробе (snowDepth > 0.25) плавно скрываем плоскую 2D-ленту, чтобы не перекрывала объёмную 3D-траншею в снегу!
      const flatFade = 1.0 - THREE.MathUtils.smoothstep(snowDepth, 0.22, 0.58);
      if (flatFade < 0.04) {
        this.prevWheelPos[w] = cur;
        continue;
      }

      const alphaBase =
        (wo.isRear
          ? Math.min(0.62, 0.14 + driftIntensity * 0.42 + rearSlip * 0.25 + snowDepth * 0.25)
          : Math.min(0.45, 0.10 + driftIntensity * 0.24 + snowDepth * 0.22)) * flatFade;

      // Перпендикуляр к направлению движения колеса
      const dx = (cur.x - prev.x) / dist;
      const dz = (cur.z - prev.z) / dist;
      const px = -dz;
      const pz = dx;
      const halfWidth = (wo.isRear ? 0.155 : 0.135) * (1 + snowDepth * 0.45);

      const q = this.cursor;
      const vBase = q * 4 * 3;
      const aBase = q * 4;

      // 0: prev-left, 1: prev-right, 2: cur-left, 3: cur-right
      this.positions[vBase] = prev.x - px * halfWidth;
      this.positions[vBase + 1] = prev.y;
      this.positions[vBase + 2] = prev.z - pz * halfWidth;

      this.positions[vBase + 3] = prev.x + px * halfWidth;
      this.positions[vBase + 4] = prev.y;
      this.positions[vBase + 5] = prev.z + pz * halfWidth;

      this.positions[vBase + 6] = cur.x - px * halfWidth;
      this.positions[vBase + 7] = cur.y;
      this.positions[vBase + 8] = cur.z - pz * halfWidth;

      this.positions[vBase + 9] = cur.x + px * halfWidth;
      this.positions[vBase + 10] = cur.y;
      this.positions[vBase + 11] = cur.z + pz * halfWidth;

      this.alphas[aBase] = alphaBase;
      this.alphas[aBase + 1] = alphaBase;
      this.alphas[aBase + 2] = alphaBase;
      this.alphas[aBase + 3] = alphaBase;

      this.cursor = (this.cursor + 1) % this.maxQuads;
      this.prevWheelPos[w] = cur;
      updated = true;
    }

    if (updated) {
      (this.geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (this.geo.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  public dispose(): void {
    this.geo.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/**
 * Система реальной 3D-деформации снега (в стиле Red Dead Redemption 2 / SnowRunner):
 * - Скользящая высокоточная карта высот 512×512 (56×56 м вокруг авто, 10.9 см/тексель)
 * - Канал R = глубина продавленной траншеи от всех 4 колёс + днища/бампера (опускает 3D-вершины снега вниз до -34 см!)
 * - Канал G = вытолкнутые наружу валики рыхлого снега по краям каждой колеи (поднимает 3D-вершины вверх до +16 см!)
 * - Режим смешивания 'lighten' гарантирует чистые глубокие колеи без затирания следов при повторном проезде!
 */
class SnowDeformationSystem {
  public readonly tex: THREE.CanvasTexture;
  public readonly origin = new THREE.Vector2(0, 0);
  public readonly worldSpan = 56.0;
  public readonly texSize = 512;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly backupCanvas: HTMLCanvasElement;
  private readonly backupCtx: CanvasRenderingContext2D;
  private prevPos: THREE.Vector3 | null = null;
  private dirty = false;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.texSize;
    this.canvas.height = this.texSize;
    this.ctx = this.canvas.getContext('2d')!;
    this.ctx.fillStyle = '#000000';
    this.ctx.fillRect(0, 0, this.texSize, this.texSize);

    this.backupCanvas = document.createElement('canvas');
    this.backupCanvas.width = this.texSize;
    this.backupCanvas.height = this.texSize;
    this.backupCtx = this.backupCanvas.getContext('2d')!;

    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.flipY = false; // Прямое соответствие (px, py) <-> UV (u, v) без инверсии Y!
    this.tex.minFilter = THREE.LinearFilter;
    this.tex.magFilter = THREE.LinearFilter;
    this.tex.wrapS = THREE.ClampToEdgeWrapping;
    this.tex.wrapT = THREE.ClampToEdgeWrapping;
  }

  private worldToPx(wx: number, wz: number): [number, number] {
    const px = ((wx - this.origin.x) / this.worldSpan + 0.5) * this.texSize;
    const py = ((wz - this.origin.y) / this.worldSpan + 0.5) * this.texSize;
    return [px, py];
  }

  private stampCircle(wx: number, wz: number, trenchRadM: number, rimRadM: number, depth: number, rimStr: number): void {
    const [px, py] = this.worldToPx(wx, wz);
    const pxPerM = this.texSize / this.worldSpan;
    const rTrench = trenchRadM * pxPerM;
    const rRim = rimRadM * pxPerM;
    if (px < -rRim || px > this.texSize + rRim || py < -rRim || py > this.texSize + rRim) return;

    const ctx = this.ctx;
    ctx.globalCompositeOperation = 'lighten';

    // 1) Вытолкнутый наружу валик рыхлого снега по краям траншеи (канал G)
    if (rimStr > 0.02) {
      const gVal = Math.min(255, Math.round(rimStr * 255));
      const gr = ctx.createRadialGradient(px, py, rTrench * 0.55, px, py, rRim);
      gr.addColorStop(0, `rgba(0, ${Math.round(gVal * 0.4)}, 0, 1)`);
      gr.addColorStop(0.45, `rgba(0, ${gVal}, 0, 1)`);
      gr.addColorStop(0.82, `rgba(0, ${Math.round(gVal * 0.55)}, 0, 1)`);
      gr.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = gr;
      ctx.beginPath();
      ctx.arc(px, py, rRim, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2) Глубокая продавленная колея (канал R)
    if (depth > 0.02) {
      const rVal = Math.min(255, Math.round(depth * 255));
      const gr = ctx.createRadialGradient(px, py, rTrench * 0.12, px, py, rTrench);
      gr.addColorStop(0, `rgba(${rVal}, 0, 0, 1)`);
      gr.addColorStop(0.62, `rgba(${Math.round(rVal * 0.88)}, 0, 0, 1)`);
      gr.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = gr;
      ctx.beginPath();
      ctx.arc(px, py, rTrench, 0, Math.PI * 2);
      ctx.fill();
    }
    this.dirty = true;
  }

  public update(
    carPos: THREE.Vector3,
    carHeading: number,
    driftIntensity: number,
    rearSlip: number,
    snowDepth: number,
  ): void {
    // 1) Если машина далеко уехала (телепорт / рестарт) — очищаем карту
    if (!this.prevPos || this.prevPos.distanceTo(carPos) > 10.0) {
      this.ctx.globalCompositeOperation = 'source-over';
      this.ctx.fillStyle = '#000000';
      this.ctx.fillRect(0, 0, this.texSize, this.texSize);
      this.origin.set(carPos.x, carPos.z);
      this.prevPos = carPos.clone();
      this.tex.needsUpdate = true;
      return;
    }

    // 2) Пиксельно-точное скольжение окна 56×56 м (шаг 4.375 м = ровно 40 px -> НОЛЬ размытия старых следов!)
    const shiftStepPx = 40;
    const shiftStepM = (shiftStepPx / this.texSize) * this.worldSpan; // 4.375 м
    const dxOrig = carPos.x - this.origin.x;
    const dzOrig = carPos.z - this.origin.y;
    if (Math.abs(dxOrig) >= shiftStepM || Math.abs(dzOrig) >= shiftStepM) {
      const stepsX = Math.trunc(dxOrig / shiftStepM);
      const stepsZ = Math.trunc(dzOrig / shiftStepM);
      const shiftPxX = stepsX * shiftStepPx;
      const shiftPxZ = stepsZ * shiftStepPx;

      this.backupCtx.globalCompositeOperation = 'source-over';
      this.backupCtx.clearRect(0, 0, this.texSize, this.texSize);
      this.backupCtx.drawImage(this.canvas, 0, 0);

      this.ctx.globalCompositeOperation = 'source-over';
      this.ctx.fillStyle = '#000000';
      this.ctx.fillRect(0, 0, this.texSize, this.texSize);
      this.ctx.drawImage(this.backupCanvas, -shiftPxX, -shiftPxZ);

      this.origin.x += stepsX * shiftStepM;
      this.origin.y += stepsZ * shiftStepM;
      this.dirty = true;
    }

    // 3) Непрерывная прорисовка глубоких 3D-траншей вдоль пути всех 4 колёс и днища/бампера в сугробах!
    const dist = this.prevPos.distanceTo(carPos);
    const shouldSpinDig = snowDepth > 0.08 && rearSlip > 0.25;
    if (dist < 0.14 && !shouldSpinDig) {
      if (this.dirty) {
        this.tex.needsUpdate = true;
        this.dirty = false;
      }
      return;
    }

    const fx = -Math.sin(carHeading);
    const fz = Math.cos(carHeading);
    const rx = -Math.cos(carHeading);
    const rz = -Math.sin(carHeading);

    const steps = Math.max(1, Math.min(18, Math.ceil(dist / 0.20)));
    const wheelOffsets = [
      { fwd: 1.38, right: -0.82, isRear: false },
      { fwd: 1.38, right: 0.82, isRear: false },
      { fwd: -1.44, right: -0.84, isRear: true },
      { fwd: -1.44, right: 0.84, isRear: true },
    ];

    const depthBoost = Math.min(1.0, 0.72 + snowDepth * 0.32 + driftIntensity * 0.18);
    const rimBoost = Math.min(1.0, 0.72 + snowDepth * 0.35 + driftIntensity * 0.25);

    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const cx = THREE.MathUtils.lerp(this.prevPos.x, carPos.x, t);
      const cz = THREE.MathUtils.lerp(this.prevPos.z, carPos.z, t);

      for (const wo of wheelOffsets) {
        const wx = cx + fx * wo.fwd + rx * wo.right;
        const wz = cz + fz * wo.fwd + rz * wo.right;
        // Глубокие широкие колеи от всех 4 колёс с пышными снежными отвалами!
        const extraW = wo.isRear ? driftIntensity * 0.18 + rearSlip * 0.10 : driftIntensity * 0.10;
        const tRad = (wo.isRear ? 0.44 : 0.40) + extraW;
        const rRad = tRad + 0.48 + snowDepth * 0.20;
        const wDepth = wo.isRear ? Math.min(1.0, depthBoost + rearSlip * 0.18) : depthBoost * 0.94;
        this.stampCircle(wx, wz, tRad, rRad, wDepth, rimBoost);
      }

      // Машина буквально ЗАРЫВАЕТСЯ и пробивает глубокий широкий пролом бампером, днищем и кормой прямо сквозь сугроб!
      if (snowDepth > 0.03) {
        const plowDepth = Math.min(1.0, 0.54 + snowDepth * 0.48);
        const plowRim = Math.min(1.0, 0.68 + snowDepth * 0.38);
        this.stampCircle(cx + fx * 1.50, cz + fz * 1.50, 1.06, 1.74, plowDepth, plowRim);
        this.stampCircle(cx, cz, 1.04, 1.70, plowDepth * 0.96, plowRim * 0.95);
        this.stampCircle(cx - fx * 1.38, cz - fz * 1.38, 1.00, 1.64, plowDepth * 0.92, plowRim * 0.90);
      }
    }

    this.prevPos.copy(carPos);
    if (this.dirty) {
      this.tex.needsUpdate = true;
      this.dirty = false;
    }
  }

  public dispose(): void {
    this.tex.dispose();
  }
}

export function buildFogWorld(scene: THREE.Scene, track: RallyTrack): FogWorld {
  const isAutumn = track.season === 'autumn';
  const isMountain = track.location === 'mountain';
  const isCoastal = track.location === 'coastal';
  const coastalHeadlands = isCoastal ? track.headlands : undefined;
  const coastalFeatures = isCoastal ? track.features : undefined;
  const evalH = (s: number, lat: number) =>
    evalCrossSectionHeight(s, lat, track.season, track.location, track.getFeatureAtS(s), false, coastalHeadlands, coastalFeatures);
  const evalHMesh = (s: number, lat: number) =>
    evalCrossSectionHeight(s, lat, track.season, track.location, track.getFeatureAtS(s), true, coastalHeadlands, coastalFeatures);
  const inBridgeOrTunnel = (s: number, pad = 6): boolean => {
    for (let fi = 0; fi < track.features.length; fi++) {
      const f = track.features[fi];
      if (s >= f.sStart - pad && s <= f.sEnd + pad) return true;
    }
    return false;
  };
  const isInCoastalViaduct = (sVal: number, pad = 0): boolean =>
    isCoastal && track.features.some((f) => f.kind === 'viaduct' && sVal >= f.sStart - pad && sVal <= f.sEnd + pad);

  const root = new THREE.Group();
  root.name = 'fog_rally_world';
  scene.add(root);

  // Очищаем старые коллайдеры деревьев
  track.treeColliders.length = 0;

  const fogColor = new THREE.Color(0xc2d0de);
  const fog = new THREE.FogExp2(fogColor.getHex(), 0.0112);
  scene.fog = fog;
  scene.background = fogColor;

  // Контрастное косое зимнее солнце под углом через лобовое и левое боковое окно:
  // даёт длинные тени от сосен, еловых лап и стоек кузова по всей дороге и ВНУТРИ салона!
  const sunDir = new THREE.Vector3(0.68, 0.44, 0.58).normalize();

  const skyMesh = createDaylightFogSky(sunDir);
  root.add(skyMesh);

  // ГЛУБОКИЕ ХОЛОДНЫЕ ТЕНИ + ЯРКОЕ ЗИМНЕЕ СОЛНЦЕ (отношение ~1:7 вместо плоского 1:1.7!):
  const hemi = new THREE.HemisphereLight(0x7ca2cc, 0x1d2938, 0.34);
  root.add(hemi);

  const sunLight = new THREE.DirectionalLight(0xffe4bc, 4.35);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 165;
  const shadowHalf = 22; // в режиме салона 1 тексель ≈ 2.1 см -> чёткие тени от веток, стоек и руля!
  sunLight.shadow.camera.left = -shadowHalf;
  sunLight.shadow.camera.right = shadowHalf;
  sunLight.shadow.camera.top = shadowHalf;
  sunLight.shadow.camera.bottom = -shadowHalf;
  sunLight.shadow.bias = -0.00025;
  sunLight.shadow.normalBias = 0.012;
  sunLight.shadow.radius = 1.6;
  sunLight.position.copy(sunDir).multiplyScalar(68);
  root.add(sunLight);
  root.add(sunLight.target);

  const samples = track.samples;
  const n = samples.length;

  // === 1. ПРОЕЗЖАЯ ЧАСТЬ (рельефная зимняя дорога с колеями и снежной гребёнкой, без «стекла») ===
  const roadPos: number[] = [];
  const roadUvs: number[] = [];
  const roadIdx: number[] = [];
  const roadCols = 13; // Повышенная поперечная детализация для 3D-колей, наплывов и неровностей полотна!

  for (let i = 0; i < n; i++) {
    const sp = samples[i];
    const featAtRoad = isMountain || isCoastal ? track.getFeatureAtS(sp.s) : null;
    const bridgeDip = featAtRoad?.kind === 'bridge' ? -0.18 : featAtRoad?.kind === 'viaduct' ? 0.03 : 0.0;
    const vCoord = isCoastal ? sp.s / 14.0 : isAutumn ? sp.s / 7.5 : sp.s / 12.0;
    for (let c = 0; c < roadCols; c++) {
      const u = c / (roadCols - 1); // 0..1
      const lat = (u * 2 - 1) * (ROAD_HALF_WIDTH + 0.28);
      const px = sp.pos.x + sp.right.x * lat;
      const pz = sp.pos.z + sp.right.z * lat;
      const py = sp.pos.y + evalH(sp.s, lat) + 0.015 + bridgeDip;
      roadPos.push(px, py, pz);
      roadUvs.push(u, vCoord);
    }
    if (i < n - 1) {
      for (let c = 0; c < roadCols - 1; c++) {
        const a = i * roadCols + c;
        const b = i * roadCols + c + 1;
        const d = (i + 1) * roadCols + c;
        const e = (i + 1) * roadCols + c + 1;
        roadIdx.push(a, b, d, b, e, d);
      }
    }
  }
  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
  roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUvs, 2));
  roadGeo.setIndex(roadIdx);
  roadGeo.computeVertexNormals();

  const coastalRoadTex = isCoastal ? createCoastalHighwayTextures(track.season) : null;
  const autumnRoadTex = isAutumn && !isCoastal ? createAutumnRoadTextures(!isMountain) : null;
  const winterRoadTex = isAutumn || isCoastal ? null : createWinterRoadTextures();
  const roadMat = isCoastal && coastalRoadTex
    ? new THREE.MeshStandardMaterial({
        map: coastalRoadTex.map,
        roughnessMap: coastalRoadTex.roughnessMap,
        bumpMap: coastalRoadTex.bumpMap,
        bumpScale: isAutumn ? 0.042 : 0.056,
        roughness: isAutumn ? 0.92 : 0.95,
        metalness: 0.03,
        envMapIntensity: isAutumn ? 0.56 : 0.34,
      })
    : isAutumn && autumnRoadTex
      ? new THREE.MeshStandardMaterial({
          map: autumnRoadTex.map,
          roughnessMap: autumnRoadTex.roughnessMap,
          normalMap: autumnRoadTex.normalMap,
          normalScale: new THREE.Vector2(0.75, 0.75),
          roughness: 0.96, // Естественный зернистый мокрый асфальт (без «белой пены» и повторяющихся пятен!)
          metalness: 0.03,
          envMapIntensity: 0.62,
        })
      : new THREE.MeshStandardMaterial({
          map: winterRoadTex!.map,
          roughnessMap: winterRoadTex!.roughnessMap,
          bumpMap: winterRoadTex!.bumpMap,
          bumpScale: 0.068,
          roughness: 0.96,
          metalness: 0.02,
          envMapIntensity: 0.30,
        });

  // Анимированная ветровая позёмка (зима) ИЛИ неповторяющаяся мировая карта сырости/луж по vRoadWorldPos.xz (осень!)
  const roadDriftUniforms = {
    uDriftTime: { value: 0.0 },
    uBlizzard: { value: 0.75 },
    uGust: { value: 0.65 },
    uRoadWetness: { value: 1.0 },
  };
  if (isAutumn) {
    roadMat.onBeforeCompile = (shader) => {
      shader.uniforms.uRoadWetness = roadDriftUniforms.uRoadWetness;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
        varying vec3 vAutRoadWPos;
        varying vec2 vAutRoadUv;
        `,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
        vAutRoadWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vAutRoadUv = uv;
        `,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
        uniform float uRoadWetness;
        varying vec3 vAutRoadWPos;
        varying vec2 vAutRoadUv;
        float arHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float arNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(arHash(i), arHash(i + vec2(1.0, 0.0)), f.x),
            mix(arHash(i + vec2(0.0, 1.0)), arHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        float arFbm(vec2 p) {
          return arNoise(p) * 0.56 + arNoise(p * 2.13 + vec2(13.7, 7.2)) * 0.30 + arNoise(p * 4.5 + vec2(4.1, 19.3)) * 0.14;
        }
        `,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
        // Неповторяющаяся мировая вариация сырости и износа асфальта (полностью убирает любую периодичность тайлов!)
        float wMacro = arFbm(vAutRoadWPos.xz * 0.055);
        float wPuddleN = arFbm(vAutRoadWPos.xz * 0.13 + vec2(31.4, 17.8));
        float roadInner = smoothstep(0.08, 0.22, vAutRoadUv.x) * smoothstep(0.92, 0.78, vAutRoadUv.x);
        float worldPuddle = smoothstep(0.66, 0.82, wPuddleN) * roadInner * uRoadWetness;
        diffuseColor.rgb *= mix(0.86, 1.08, wMacro);
        diffuseColor.rgb *= (1.0 - worldPuddle * 0.28);
        `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
        float wPuddleR = arFbm(vAutRoadWPos.xz * 0.13 + vec2(31.4, 17.8));
        float roadInnerR = smoothstep(0.08, 0.22, vAutRoadUv.x) * smoothstep(0.92, 0.78, vAutRoadUv.x);
        float pSmooth = smoothstep(0.66, 0.82, wPuddleR) * roadInnerR * uRoadWetness;
        // Плавный естественный переход в гладкую влажную плёнку редких неповторяющихся луж (в сухую погоду на серпантине — сухой асфальт!)
        roughnessFactor = mix(roughnessFactor, 0.18, pSmooth * 0.88);
        `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
        if (pSmooth > 0.01) {
          normal = normalize(mix(normal, nonPerturbedNormal, pSmooth * 0.88));
        }
        `,
        );
    };
  } else {
    roadMat.onBeforeCompile = (shader) => {
      shader.uniforms.uDriftTime = roadDriftUniforms.uDriftTime;
      shader.uniforms.uBlizzard = roadDriftUniforms.uBlizzard;
      shader.uniforms.uGust = roadDriftUniforms.uGust;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
        varying vec2 vRoadDriftUv;
        varying vec3 vRoadWorldPos;
        `,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
        vRoadDriftUv = uv;
        vRoadWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        `,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
        uniform float uDriftTime;
        uniform float uBlizzard;
        uniform float uGust;
        varying vec2 vRoadDriftUv;
        varying vec3 vRoadWorldPos;
        float rdHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float rdNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(rdHash(i), rdHash(i + vec2(1.0, 0.0)), f.x),
            mix(rdHash(i + vec2(0.0, 1.0)), rdHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        `,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
        if (uBlizzard > 0.02) {
          // Двухслойные вытянутые по ветру шелковистые языки и «змеи» позёмки, бегущие поперёк и наискосок дороги!
          float tFast = uDriftTime * (1.85 + uBlizzard * 1.45);
          vec2 p1 = vec2(vRoadDriftUv.x * 2.4 - tFast, vRoadDriftUv.y * 5.2 + vRoadDriftUv.x * 1.65 - tFast * 0.22);
          vec2 p2 = vec2(vRoadDriftUv.x * 4.8 - tFast * 1.48 + 3.7, vRoadDriftUv.y * 10.5 + vRoadDriftUv.x * 2.8 - tFast * 0.35);
          float w1 = rdNoise(p1 + vec2(0.0, sin(vRoadDriftUv.x * 5.5 + uDriftTime * 1.4) * 0.35));
          float w2 = rdNoise(p2);
          // Волновые порывы-полосы вдоль трассы (позёмка идёт живыми языками, а не ровной плёнкой!)
          float patchWave = rdNoise(vec2(vRoadDriftUv.x * 0.85 - uDriftTime * 0.55, vRoadDriftUv.y * 1.15));
          float ribbons = smoothstep(0.50, 0.88, w1 * 0.62 + w2 * 0.38) * smoothstep(0.32, 0.80, patchWave);
          float driftAmt = ribbons * uBlizzard * (0.35 + uGust * 0.65) * 0.20;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.96, 1.0), clamp(driftAmt, 0.0, 0.24));
        }
        `,
        );
    };
  }
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  root.add(roadMesh);

  // === 2. РЕЛЬЕФНЫЕ 3D-СУГРОБЫ С РЕАЛЬНОЙ 3D-ДЕФОРМАЦИЕЙ (ТЕССЕЛЯЦИЯ + VERTEX DISPLACEMENT КАК В RDR2!) ===
  const snowDeform = new SnowDeformationSystem();

  // Внутренняя плотная деформируемая зона сугробов (шаг 0.30..0.48 м поперёк и ~0.67 м вдоль -> настоящие 3D-траншеи!)
  const innerBankSteps: number[] = [
    ROAD_HALF_WIDTH - 0.18,
    ROAD_HALF_WIDTH + 0.12,
    ROAD_HALF_WIDTH + 0.44,
    ROAD_HALF_WIDTH + 0.76,
    ROAD_HALF_WIDTH + 1.08,
    ROAD_HALF_WIDTH + 1.42,
    ROAD_HALF_WIDTH + 1.78,
    ROAD_HALF_WIDTH + 2.16,
    ROAD_HALF_WIDTH + 2.56,
    ROAD_HALF_WIDTH + 2.98,
    ROAD_HALF_WIDTH + 3.42,
    ROAD_HALF_WIDTH + 3.90,
    ROAD_HALF_WIDTH + 4.42,
    ROAD_HALF_WIDTH + 4.98,
    ROAD_HALF_WIDTH + 5.60,
    ROAD_HALF_WIDTH + 6.30,
    ROAD_HALF_WIDTH + 7.10,
    ROAD_HALF_WIDTH + 8.00,
    ROAD_HALF_WIDTH + 9.00,
    ROAD_HALF_WIDTH + 10.20,
  ];
  // Внешние дальние лесные холмы (экономичная сетка — машина туда за деревья уже не доедет)
  const outerBankSteps: number[] = [
    ROAD_HALF_WIDTH + 10.20,
    ROAD_HALF_WIDTH + 14.5,
    ROAD_HALF_WIDTH + 22.0,
    ROAD_HALF_WIDTH + 34.0,
    ROAD_HALF_WIDTH + 52.0,
    ROAD_HALF_WIDTH + 74.0,
    ROAD_HALF_WIDTH + 98.0,
  ];

  const mountainRockTex = isMountain ? createMountainRockTextures(track.season) : null;
  const coastalCliffTex = isCoastal ? createCoastalCliffTextures(track.season) : null;
  const rockOrCliffTex = mountainRockTex ?? coastalCliffTex;
  const snowTex = isAutumn ? createAutumnGroundTextures() : createSnowGroundTextures();
  const snowMatOuter = (isMountain || isCoastal) && rockOrCliffTex
    ? new THREE.MeshStandardMaterial({
        map: rockOrCliffTex.map,
        bumpMap: rockOrCliffTex.bumpMap,
        bumpScale: 0.14,
        normalMap: rockOrCliffTex.normalMap,
        normalScale: new THREE.Vector2(isCoastal ? 1.65 : 1.75, isCoastal ? 1.65 : 1.75),
        roughnessMap: rockOrCliffTex.roughnessMap,
        vertexColors: true,
        roughness: 0.94,
        metalness: 0.02,
        envMapIntensity: isCoastal ? 0.22 : 0.18,
      })
    : new THREE.MeshStandardMaterial({
        map: snowTex.map,
        bumpMap: snowTex.bumpMap,
        bumpScale: isAutumn ? 0.085 : 0.115,
        vertexColors: true,
        roughness: isAutumn ? 0.88 : 0.95,
        metalness: isAutumn ? 0.03 : 0.01,
        envMapIntensity: isAutumn ? 0.22 : 0.10,
      });

  // Материал ближних обочин (в горах и на побережье — слоистая скала с normalMap, пляжным песком/травой или снегом; в лесу — сугробы / осенняя листва!)
  const snowMat = (isMountain || isCoastal) && rockOrCliffTex
    ? new THREE.MeshStandardMaterial({
        map: rockOrCliffTex.map,
        bumpMap: rockOrCliffTex.bumpMap,
        bumpScale: 0.14,
        normalMap: rockOrCliffTex.normalMap,
        normalScale: new THREE.Vector2(isCoastal ? 1.65 : 1.75, isCoastal ? 1.65 : 1.75),
        roughnessMap: rockOrCliffTex.roughnessMap,
        vertexColors: true,
        roughness: 0.92,
        metalness: 0.02,
        envMapIntensity: isCoastal ? 0.24 : 0.20,
      })
    : new THREE.MeshStandardMaterial({
        map: snowTex.map,
        bumpMap: snowTex.bumpMap,
        bumpScale: isAutumn ? 0.085 : 0.115,
        vertexColors: true,
        roughness: isAutumn ? 0.86 : 0.94,
        metalness: isAutumn ? 0.03 : 0.01,
        envMapIntensity: isAutumn ? 0.25 : 0.10,
      });

  const deformUniforms = {
    uDeformMap: { value: snowDeform.tex },
    uDeformOrigin: { value: snowDeform.origin },
    uDeformSpan: { value: snowDeform.worldSpan },
    uDeformTexel: { value: 1.0 / snowDeform.texSize },
    uDeformWorldTexel: { value: snowDeform.worldSpan / snowDeform.texSize },
  };

  if (isMountain || isCoastal) {
    // В горах и на побережье: на пологих плечах лежит альпийская/прибрежная трава (лето), золотистый песок у воды или чистый снег (зима)
    const applyCliffSurfaceBlend = (m: THREE.MeshStandardMaterial) => {
      m.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>
            varying float vCliffNormY;
            varying vec3 vCliffWPos;
            `,
          )
          .replace(
            '#include <beginnormal_vertex>',
            `#include <beginnormal_vertex>
            vCliffNormY = normalize(mat3(modelMatrix) * objectNormal).y;
            `,
          )
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            vCliffWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
            `,
          );
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
            varying float vCliffNormY;
            varying vec3 vCliffWPos;
            float clHash(vec2 p) {
              return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
            }
            float clNoise(vec2 p) {
              vec2 i = floor(p);
              vec2 f = fract(p);
              f = f * f * (3.0 - 2.0 * f);
              return mix(
                mix(clHash(i), clHash(i + vec2(1.0, 0.0)), f.x),
                mix(clHash(i + vec2(0.0, 1.0)), clHash(i + vec2(1.0, 1.0)), f.x),
                f.y
              );
            }
            float clFbm(vec2 p) {
              return clNoise(p) * 0.56 + clNoise(p * 2.13 + vec2(7.3, 19.1)) * 0.30 + clNoise(p * 4.5 + vec2(2.7, 11.4)) * 0.14;
            }
            ${
              isCoastal
                ? isAutumn
                  ? `float coastalSmoothMask(float ny, float wy) {
              float gm = smoothstep(0.58, 0.84, ny) * smoothstep(2.2, 4.6, wy);
              float sm = (1.0 - smoothstep(1.9, 3.6, wy)) * smoothstep(0.42, 0.74, ny);
              return clamp(gm + sm, 0.0, 1.0);
            }`
                  : `float coastalSmoothMask(float ny, float wy) {
              float sc = smoothstep(0.50, 0.78, ny) * smoothstep(0.55, 1.75, wy);
              float ws = (1.0 - smoothstep(-0.1, 0.75, wy)) * smoothstep(0.38, 0.75, ny);
              return clamp(sc + ws * 0.7, 0.0, 1.0);
            }`
                : ''
            }
            `,
          )
          .replace(
            '#include <color_fragment>',
            isCoastal
              ? (isAutumn
                ? `#include <color_fragment>
            float patchN = clFbm(vCliffWPos.xz * 0.16);
            float fineN = clNoise(vCliffWPos.xz * 0.85);
            float grassMask = smoothstep(0.58, 0.84, vCliffNormY) * smoothstep(2.2, 4.6, vCliffWPos.y);
            vec3 emeraldCol = vec3(0.22, 0.38, 0.17);
            vec3 oliveCol = vec3(0.36, 0.44, 0.20);
            vec3 turfCol = mix(emeraldCol, oliveCol, clamp(patchN * 0.85 + fineN * 0.25, 0.0, 1.0));
            diffuseColor.rgb = mix(diffuseColor.rgb, turfCol, grassMask * 0.90);
            float sandMask = (1.0 - smoothstep(1.9, 3.6, vCliffWPos.y)) * smoothstep(0.42, 0.74, vCliffNormY);
            float wetMask = 1.0 - smoothstep(0.12, 1.05, vCliffWPos.y);
            vec3 drySand = vec3(0.76, 0.69, 0.54) * (0.92 + fineN * 0.14);
            vec3 wetSand = vec3(0.38, 0.34, 0.27);
            vec3 beachCol = mix(drySand, wetSand, wetMask * 0.86);
            diffuseColor.rgb = mix(diffuseColor.rgb, beachCol, sandMask * 0.92);
            `
                : `#include <color_fragment>
            float snowCap = smoothstep(0.50, 0.78, vCliffNormY) * smoothstep(0.55, 1.75, vCliffWPos.y);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.89, 0.96), snowCap * 0.90);
            float wetShingle = (1.0 - smoothstep(-0.1, 0.75, vCliffWPos.y)) * smoothstep(0.38, 0.75, vCliffNormY);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.22, 0.25, 0.28), wetShingle * 0.78);
            `)
              : (isAutumn
                ? `#include <color_fragment>
            float grassMask = smoothstep(0.52, 0.78, vCliffNormY);
            float patchN = clFbm(vCliffWPos.xz * 0.16);
            float fineN = clNoise(vCliffWPos.xz * 0.85);
            vec3 mossCol = vec3(0.24, 0.33, 0.16);
            vec3 dryGrassCol = vec3(0.38, 0.39, 0.21);
            vec3 turfCol = mix(mossCol, dryGrassCol, clamp(patchN * 0.85 + fineN * 0.25, 0.0, 1.0));
            diffuseColor.rgb = mix(diffuseColor.rgb, turfCol, grassMask * 0.88);
            `
                : `#include <color_fragment>
            float snowCap = smoothstep(0.50, 0.78, vCliffNormY);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.89, 0.96), snowCap * 0.88);
            `),
          );
        if (isCoastal) {
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <normal_fragment_maps>',
            `vec3 baseGeoNorm = normal;
            #include <normal_fragment_maps>
            normal = normalize(mix(normal, baseGeoNorm, coastalSmoothMask(vCliffNormY, vCliffWPos.y) * 0.90));`,
          );
        }
      };
    };
    applyCliffSurfaceBlend(snowMat);
    applyCliffSurfaceBlend(snowMatOuter);
  } else if (!isAutumn && !isMountain && !isCoastal) {
    snowMat.onBeforeCompile = (shader) => {
    shader.uniforms.uDeformMap = deformUniforms.uDeformMap;
    shader.uniforms.uDeformOrigin = deformUniforms.uDeformOrigin;
    shader.uniforms.uDeformSpan = deformUniforms.uDeformSpan;
    shader.uniforms.uDeformTexel = deformUniforms.uDeformTexel;
    shader.uniforms.uDeformWorldTexel = deformUniforms.uDeformWorldTexel;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uDeformMap;
        uniform vec2 uDeformOrigin;
        uniform float uDeformSpan;
        varying vec3 vSnowWorldPos;
        varying vec2 vDeformUv;
        varying float vDeformIn;
        `,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 wPosPre = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vec2 dUv = (wPosPre.xz - uDeformOrigin) / uDeformSpan + 0.5;
        float dIn = smoothstep(0.01, 0.05, dUv.x) * smoothstep(0.99, 0.95, dUv.x)
                  * smoothstep(0.01, 0.05, dUv.y) * smoothstep(0.99, 0.95, dUv.y);
        vec4 dTap = texture2D(uDeformMap, clamp(dUv, 0.0, 1.0)) * dIn;
        float dTrench = dTap.r;
        float dRim = max(0.0, dTap.g - dTap.r * 1.15);
        // Глубокое физическое продавливание 3D-вершин сугроба (-68 см вниз в проломе, +25 см вверх на снежных отвалах!)
        transformed.y += -dTrench * 0.68 + dRim * 0.25;
        vSnowWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vDeformUv = dUv;
        vDeformIn = dIn;
        `,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uDeformMap;
        uniform float uDeformTexel;
        uniform float uDeformWorldTexel;
        varying vec3 vSnowWorldPos;
        varying vec2 vDeformUv;
        varying float vDeformIn;
        float evalSnowDisp(vec2 uv) {
          vec4 t = texture2D(uDeformMap, clamp(uv, 0.0, 1.0));
          float tr = t.r;
          float rm = max(0.0, t.g - t.r * 1.15);
          return -tr * 0.68 + rm * 0.25;
        }
        `,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec4 fDeformTap = texture2D(uDeformMap, clamp(vDeformUv, 0.0, 1.0)) * vDeformIn;
        float fTrench = fDeformTap.r;
        float fRim = max(0.0, fDeformTap.g - fDeformTap.r * 1.15);
        // Глубокая холодно-синяя тень (AO) и уплотнённый примятый снег внутри пробитого пролома!
        float aoAmt = smoothstep(0.04, 0.82, fTrench);
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.46, 0.58, 0.75), aoAmt * 0.90);
        // Лёгкая протекторная рябь и крошка на дне глубокой колеи
        float treadWave = sin(vSnowWorldPos.x * 16.0 + vSnowWorldPos.z * 16.0) * 0.045;
        diffuseColor.rgb *= (1.0 + treadWave * aoAmt);
        // Свежий взрыхлённый белый снег на вытолкнутых боковых валиках
        diffuseColor.rgb += vec3(0.09, 0.10, 0.11) * smoothstep(0.05, 0.72, fRim);
        `,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (vDeformIn > 0.01) {
          float hL = evalSnowDisp(vDeformUv - vec2(uDeformTexel, 0.0));
          float hR = evalSnowDisp(vDeformUv + vec2(uDeformTexel, 0.0));
          float hU = evalSnowDisp(vDeformUv - vec2(0.0, uDeformTexel));
          float hD = evalSnowDisp(vDeformUv + vec2(0.0, uDeformTexel));
          float dhdx = (hR - hL) / (2.0 * uDeformWorldTexel);
          float dhdz = (hD - hU) / (2.0 * uDeformWorldTexel);
          float slopeMag = clamp(length(vec2(dhdx, dhdz)) * 2.2, 0.0, 1.0) * vDeformIn;
          if (slopeMag > 0.01) {
            // Точная 3D-нормаль отвесной стенки снежной траншеи: одна сторона ярко освещена, другая в глубокой тени!
            vec3 wNorm = normalize(vec3(-dhdx * 1.85, 1.0, -dhdz * 1.85));
            vec3 vNorm = normalize((viewMatrix * vec4(wNorm, 0.0)).xyz);
            normal = normalize(mix(normal, vNorm, slopeMag * 0.92));
          }
        }
        `,
      )
      .replace(
        '#include <dithering_fragment>',
        `
        vec2 cell = floor(vSnowWorldPos.xz * 7.5);
        float spark = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
        float glit = step(0.988, spark) * 0.18 * smoothstep(0.35, 0.85, gl_FragColor.r);
        gl_FragColor.rgb += vec3(0.95, 0.98, 1.0) * glit;
        #include <dithering_fragment>
        `,
      );
    };
  }

  // Строим плотную сетку ближних обочин/сугробов
  const buildSnowStrip = (stepsLat: number[], subSegs: number, mat: THREE.Material) => {
    for (const side of [-1, 1] as const) {
      const cols = stepsLat.length;
      const totalRows = (n - 1) * subSegs + 1;
      const pos = new Float32Array(totalRows * cols * 3);
      const uvs = new Float32Array(totalRows * cols * 2);
      const colors = new Float32Array(totalRows * cols * 3);
      const idx = new Uint32Array((totalRows - 1) * (cols - 1) * 6);

      let pOff = 0;
      let uOff = 0;
      let cOff = 0;

      for (let i = 0; i < n; i++) {
        const subMax = i < n - 1 ? subSegs : 1;
        const a = samples[i];
        const b = i < n - 1 ? samples[i + 1] : a;
        for (let sub = 0; sub < subMax; sub++) {
          const t = sub / subSegs;
          const spS = a.s + (b.s - a.s) * t;
          const spX = a.pos.x + (b.pos.x - a.pos.x) * t;
          const spY = a.pos.y + (b.pos.y - a.pos.y) * t;
          const spZ = a.pos.z + (b.pos.z - a.pos.z) * t;
          const rx = a.right.x + (b.right.x - a.right.x) * t;
          const rz = a.right.z + (b.right.z - a.right.z) * t;
          const rLen = Math.hypot(rx, rz) || 1;
          const nrx = rx / rLen;
          const nrz = rz / rLen;

          let arcDist = 0;
          let prevLat = stepsLat[0];
          let prevH = evalHMesh(spS, side * stepsLat[0]);
          for (let c = 0; c < cols; c++) {
            const lat = side * stepsLat[c];
            const px = spX + nrx * lat;
            const pz = spZ + nrz * lat;
            const hRel = evalHMesh(spS, lat);
            const py = spY + hRel;
            pos[pOff++] = px;
            pos[pOff++] = py;
            pos[pOff++] = pz;
            if (c > 0) {
              arcDist += Math.hypot(stepsLat[c] - prevLat, hRel - prevH);
              prevLat = stepsLat[c];
              prevH = hRel;
            }
            if (isMountain || isCoastal) {
              // Горизонтальная ориентация пластов вдоль дороги без вертикального растяжения трещин
              uvs[uOff++] = spS / 8.5;
              uvs[uOff++] = arcDist / 8.5;
            } else {
              uvs[uOff++] = stepsLat[c] / 10.0;
              uvs[uOff++] = spS / 10.0;
            }

            const microShade = Math.sin(spS * 0.27 + stepsLat[c] * 0.65) * ((isMountain || isCoastal) ? 0.09 : 0.04);
            const shade = (isMountain || isCoastal)
              ? THREE.MathUtils.clamp(0.78 + Math.min(0.22, Math.max(-0.14, hRel * 0.08)) + microShade, 0.64, 1.04)
              : THREE.MathUtils.clamp(0.80 + hRel * 0.15 + microShade, 0.72, 1.04);
            if (isAutumn) {
              colors[cOff++] = shade * 0.98;
              colors[cOff++] = shade * 0.93;
              colors[cOff++] = shade * 0.86;
            } else {
              colors[cOff++] = shade * 0.93;
              colors[cOff++] = shade * 0.97;
              colors[cOff++] = Math.min(1.03, shade * 1.04);
            }
          }
        }
      }

      let iOff = 0;
      for (let r = 0; r < totalRows - 1; r++) {
        for (let c = 0; c < cols - 1; c++) {
          const v0 = r * cols + c;
          const v1 = v0 + 1;
          const v2 = (r + 1) * cols + c;
          const v3 = v2 + 1;
          if (side === 1) {
            idx[iOff++] = v0; idx[iOff++] = v1; idx[iOff++] = v2;
            idx[iOff++] = v1; idx[iOff++] = v3; idx[iOff++] = v2;
          } else {
            idx[iOff++] = v0; idx[iOff++] = v2; idx[iOff++] = v1;
            idx[iOff++] = v1; idx[iOff++] = v2; idx[iOff++] = v3;
          }
        }
      }

      const bGeo = new THREE.BufferGeometry();
      bGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      bGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      bGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      bGeo.setIndex(new THREE.BufferAttribute(idx, 1));
      bGeo.computeVertexNormals();
      const bankMesh = new THREE.Mesh(bGeo, mat);
      bankMesh.receiveShadow = true;
      root.add(bankMesh);
    }
  };

  buildSnowStrip(innerBankSteps, track.mode === 'sprint' ? 3 : 2, snowMat);
  buildSnowStrip(outerBankSteps, 1, snowMatOuter);

  // Для горного серпантина собираем 3D-хребты, деревянные мосты, водопады, скальные тоннели и металлические отбойники
  const mountainStructures = isMountain
    ? buildMountainStructures(track, mountainRockTex ?? undefined)
    : null;
  if (mountainStructures) {
    root.add(mountainStructures.group);
  }

  // Для прибрежной трассы собираем 3D-океан с прибоем, эстакады, каменные парапеты, морские скалы, маяки и домики (Bob GLB)
  const coastalStructures = isCoastal
    ? buildCoastalStructures(track, coastalCliffTex ?? undefined)
    : null;
  if (coastalStructures) {
    root.add(coastalStructures.group);
  }
  const coastalHouseFootprints = coastalStructures?.houseFootprints ?? [];
  const isNearCoastalHouse = (tx: number, tz: number, pad = 1.5): boolean => {
    for (let hi = 0; hi < coastalHouseFootprints.length; hi++) {
      const fp = coastalHouseFootprints[hi];
      if (Math.hypot(tx - fp.x, tz - fp.z) < fp.radius + pad) return true;
    }
    return false;
  };

  // === 3. НАСТОЯЩИЙ ТРЁХЪЯРУСНЫЙ СЕВЕРНЫЙ ЛЕС (МАЧТОВЫЕ СОСНЫ + АЖУРНЫЕ ЕЛИ + ПРУТИКИ-ПОДЛЕСОК) ===
  let rngState = (track.seed ^ 0x5f3759df) >>> 0;
  const nextRand = () => {
    rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
    return rngState / 4294967296;
  };

  interface ObjTransform {
    x: number;
    y: number;
    z: number;
    sx: number;
    sy: number;
    sz: number;
    rx: number;
    ry: number;
    rz: number;
  }

  const spruceNearTransforms: ObjTransform[] = [];
  const tallPineNearTransforms: ObjTransform[] = [];
  const spruceFarTransforms: ObjTransform[] = [];
  const tallPineFarTransforms: ObjTransform[] = [];

  interface ShrubState extends ObjTransform {
    broken: boolean;
    crushProgress: number;
    bendAxisX: number;
    bendAxisZ: number;
  }
  const shrubStates: ShrubState[] = [];
  const autumnLeafBushStates: ShrubState[] = [];
  const autumnSmallSpruceTransforms: ObjTransform[] = [];
  const autumnBareBushStates: ShrubState[] = [];

  // Плотный многоярусный северный лес: 5 глубоких эшелонов от обочины (+3.4 м) до самого туманного горизонта (+72 м)!
  const forestBands: Array<{ minD: number; maxD: number; prob: number; countMax: number; far: boolean }> = [
    { minD: 3.4, maxD: 8.6, prob: 0.88, countMax: 1, far: false },
    { minD: 9.0, maxD: 16.5, prob: 0.92, countMax: 2, far: false },
    { minD: 17.0, maxD: 27.5, prob: 0.90, countMax: 2, far: true },
    { minD: 28.0, maxD: 45.0, prob: 0.94, countMax: 2, far: true },
    { minD: 46.0, maxD: 70.0, prob: 0.92, countMax: 2, far: true },
  ];

  const isInMountainBridge = (sVal: number, pad: number) =>
    isMountain && track.features.some((f) => f.kind === 'bridge' && sVal >= f.sStart - pad && sVal <= f.sEnd + pad);
  const isInMountainTunnel = (sVal: number, pad: number) =>
    isMountain && track.features.some((f) => f.kind === 'tunnel' && sVal >= f.sStart - pad && sVal <= f.sEnd + pad);

  for (let i = 3; i < n - 4; i += 2) {
    const sp = samples[i];
    const forestWave = 0.72 + 0.28 * Math.sin(sp.s * 0.017 + 1.2);

    for (const side of [-1, 1] as const) {
      // На мостах оставляем свободным водопад на левой скале (side === -1) и просвет вдоль перил
      const nearBridgeLeft = isInMountainBridge(sp.s, 12) && side === -1;
      const nearBridgeRight = isInMountainBridge(sp.s, 11) && side === 1;
      const nearTunnel = isInMountainTunnel(sp.s, 5);
      const nearViaduct = isInCoastalViaduct(sp.s, 10);
      const coveHere = isCoastal ? evalCoastalCoveFactor(sp.s) : 0;
      if (nearBridgeLeft) continue;

      for (let b = 0; b < forestBands.length; b++) {
        const band = forestBands[b];
        if (isCoastal && side === 1) {
          // Со стороны океана оставляем панорамный вид полностью открытым (никаких высоких деревьев перед морем и маяками!)
          continue;
        } else {
          const bandProb = isMountain
            ? (side === 1 ? Math.max(0.84, band.prob * 0.96) : band.prob * (b === 0 ? 0.80 : 0.90))
            : isCoastal
              ? band.prob * (b === 0 ? 0.82 : 0.94)
              : band.prob * (b === 0 ? 1.0 : forestWave + 0.22);
          if (nextRand() > bandProb) continue;
        }
        const nInBand = !(isCoastal && side === 1) && band.countMax === 2 && nextRand() < 0.56 ? 2 : 1;

        for (let k = 0; k < nInBand; k++) {
          let bandMinD = band.minD;
          let bandMaxD = band.maxD;
          if (isMountain) {
            if (side === 1 && b === 0) {
              // На правом обрыве деревья растут прямо из крутого склона за отбойником (отступ 3.8 м — ветки не пролезают сквозь W-балку!)
              bandMinD = 3.8;
              bandMaxD = 8.6;
            } else if (side === -1 && b === 0) {
              // На левой скале оставляем видимой голую 3D-скалу у дороги (0..4.6 м), а выше — плотный горный лес!
              bandMinD = 4.6;
              bandMaxD = 9.4;
            }
          } else if (isCoastal) {
            if (side === -1 && b === 0) {
              bandMinD = coveHere < 0.45 ? 4.6 : 3.8;
              bandMaxD = 9.4;
            } else if (side === 1) {
              bandMinD = 4.8;
              bandMaxD = 9.5;
            }
          }
          const dist = ROAD_HALF_WIDTH + bandMinD + nextRand() * Math.max(1.0, bandMaxD - bandMinD);
          if (nearBridgeRight && dist < ROAD_HALF_WIDTH + 4.5) continue;
          if (nearTunnel && dist < ROAD_HALF_WIDTH + 8.5) continue;
          if (isCoastal && nearViaduct && side === -1 && dist < ROAD_HALF_WIDTH + 15.5) continue;

          const jitterS = (nextRand() - 0.5) * 6.0;
          const lat = side * dist;
          const tx = sp.pos.x + sp.right.x * lat + sp.tangent.x * jitterS;
          const tz = sp.pos.z + sp.right.z * lat + sp.tangent.z * jitterS;
          if (isCoastal && isNearCoastalHouse(tx, tz, 1.5)) continue;
          const ty = sp.pos.y + evalHMesh(sp.s, lat) - (isMountain || isCoastal ? 0.35 : 0.30);
          if (isCoastal && side === 1 && ty <= SEA_LEVEL_Y + 2.6) continue;

          const tiltX = (nextRand() - 0.5) * 0.06;
          const tiltZ = (nextRand() - 0.5) * 0.06;
          const ravineBoost = isMountain && side === 1 && b <= 1 ? 1.18 : 1.0;
          const farScaleBoost = (band.far ? 1.18 : 1.0) * ravineBoost;

          // ~38% — высокие мачтовые сосны с толстыми стволами в коре, ~62% — пушистые ажурные ели
          if (nextRand() < (isCoastal && side === 1 ? 0.80 : 0.38)) {
            const sy = (0.85 + nextRand() * 0.55) * farScaleBoost;
            const sx = sy * (0.86 + nextRand() * 0.28);
            const tr: ObjTransform = {
              x: tx,
              y: ty,
              z: tz,
              sx,
              sy,
              sz: sx,
              rx: tiltX,
              ry: nextRand() * Math.PI * 2,
              rz: tiltZ,
            };
            if (band.far) tallPineFarTransforms.push(tr);
            else tallPineNearTransforms.push(tr);

            // Реальный твёрдый ствол-коллайдер для ВСЕХ деревьев в пределах 16.5 м от дороги (в горах деревья за отбойником/на скале!)
            if (!isMountain && !(isCoastal && side === -1 && coveHere < 0.45) && dist < ROAD_HALF_WIDTH + 16.5) {
              track.treeColliders.push({ x: tx, z: tz, radius: 0.42 * sx });
            }
          } else {
            const sy = (0.58 + nextRand() * 0.96) * farScaleBoost;
            const sx = sy * (0.88 + nextRand() * 0.28);
            const tr: ObjTransform = {
              x: tx,
              y: ty,
              z: tz,
              sx,
              sy,
              sz: sx,
              rx: tiltX,
              ry: nextRand() * Math.PI * 2,
              rz: tiltZ,
            };
            if (band.far) spruceFarTransforms.push(tr);
            else spruceNearTransforms.push(tr);

            if (!isMountain && !(isCoastal && side === -1 && coveHere < 0.45) && dist < ROAD_HALF_WIDTH + 16.5) {
              track.treeColliders.push({ x: tx, z: tz, radius: 0.35 * sx });
            }
          }
        }
      }

      // Придорожный ломкий кустарник (в горах — на уступах и у подножия левой скалы + сразу за отбойником на правой обочине!)
      if (isCoastal) {
        if (!isAutumn && !nearViaduct) {
          if (side === -1 && nextRand() < 0.48) {
            const bDist = ROAD_HALF_WIDTH + 2.45 + nextRand() * 4.5;
            const bLat = -bDist;
            const sJ = Math.max(0, Math.min(track.totalLength, sp.s + (nextRand() - 0.5) * 3.2));
            const spJ = track.sampleAtS(sJ);
            const bx = spJ.pos.x + spJ.right.x * bLat;
            const bz = spJ.pos.z + spJ.right.z * bLat;
            if (!isNearCoastalHouse(bx, bz, 0.8)) {
              const by = spJ.pos.y + evalHMesh(sJ, bLat) - 0.22;
              const bs = 0.62 + nextRand() * 0.58;
              shrubStates.push({
                x: bx, y: by, z: bz,
                sx: bs, sy: bs * (0.78 + nextRand() * 0.36), sz: bs,
                rx: (nextRand() - 0.5) * 0.14, ry: nextRand() * Math.PI * 2, rz: (nextRand() - 0.5) * 0.14,
                broken: false, crushProgress: 0, bendAxisX: 0, bendAxisZ: 1,
              });
            }
          } else if (side === 1 && nextRand() < 0.24) {
            const bDist = ROAD_HALF_WIDTH + 2.6 + nextRand() * 4.5;
            const bLat = bDist;
            const sJ = Math.max(0, Math.min(track.totalLength, sp.s + (nextRand() - 0.5) * 3.2));
            const spJ = track.sampleAtS(sJ);
            const bx = spJ.pos.x + spJ.right.x * bLat;
            const bz = spJ.pos.z + spJ.right.z * bLat;
            const by = spJ.pos.y + evalHMesh(sJ, bLat) - 0.22;
            if (by > SEA_LEVEL_Y + 1.8) {
              const bs = 0.54 + nextRand() * 0.45;
              shrubStates.push({
                x: bx, y: by, z: bz,
                sx: bs, sy: bs * (0.70 + nextRand() * 0.32), sz: bs,
                rx: (nextRand() - 0.5) * 0.12, ry: nextRand() * Math.PI * 2, rz: (nextRand() - 0.5) * 0.12,
                broken: false, crushProgress: 0, bendAxisX: 0, bendAxisZ: 1,
              });
            }
          }
        }
      } else if (isMountain) {
        if (!inBridgeOrTunnel(sp.s, 7)) {
          if (side === -1 && nextRand() < 0.58) {
            const inPocket = nextRand() < 0.45;
            const bDist = inPocket
              ? ROAD_HALF_WIDTH + 1.15 + nextRand() * 0.95
              : ROAD_HALF_WIDTH + 4.4 + nextRand() * 8.0;
            const bLat = -bDist;
            const bx = sp.pos.x + sp.right.x * bLat + sp.tangent.x * (nextRand() - 0.5) * 3.8;
            const bz = sp.pos.z + sp.right.z * bLat + sp.tangent.z * (nextRand() - 0.5) * 3.8;
            const by = sp.pos.y + evalHMesh(sp.s, bLat) - 0.14;
            const bs = inPocket ? 0.55 + nextRand() * 0.40 : 0.68 + nextRand() * 0.72;
            shrubStates.push({
              x: bx, y: by, z: bz,
              sx: bs, sy: bs * (0.80 + nextRand() * 0.40), sz: bs,
              rx: (nextRand() - 0.5) * 0.14, ry: nextRand() * Math.PI * 2, rz: (nextRand() - 0.5) * 0.14,
              broken: false, crushProgress: 0, bendAxisX: 0, bendAxisZ: 1,
            });
          } else if (side === 1 && nextRand() < 0.52) {
            const bDist = ROAD_HALF_WIDTH + 1.95 + nextRand() * 4.2;
            const bLat = bDist;
            const bx = sp.pos.x + sp.right.x * bLat + sp.tangent.x * (nextRand() - 0.5) * 3.8;
            const bz = sp.pos.z + sp.right.z * bLat + sp.tangent.z * (nextRand() - 0.5) * 3.8;
            const by = sp.pos.y + evalHMesh(sp.s, bLat) - 0.14;
            const bs = 0.65 + nextRand() * 0.68;
            shrubStates.push({
              x: bx, y: by, z: bz,
              sx: bs, sy: bs * (0.82 + nextRand() * 0.38), sz: bs,
              rx: (nextRand() - 0.5) * 0.12, ry: nextRand() * Math.PI * 2, rz: (nextRand() - 0.5) * 0.12,
              broken: false, crushProgress: 0, bendAxisX: 0, bendAxisZ: 1,
            });
          }
        }
      } else if (nextRand() < (isAutumn ? 0.58 : 0.72)) {
        const bDist = ROAD_HALF_WIDTH + 1.35 + nextRand() * 5.2;
        const bLat = side * bDist;
        const bx = sp.pos.x + sp.right.x * bLat + sp.tangent.x * (nextRand() - 0.5) * 3.8;
        const bz = sp.pos.z + sp.right.z * bLat + sp.tangent.z * (nextRand() - 0.5) * 3.8;
        const by = sp.pos.y + evalH(sp.s, bLat) - 0.14;
        const bs = 0.68 + nextRand() * 0.85;
        shrubStates.push({
          x: bx,
          y: by,
          z: bz,
          sx: bs,
          sy: bs * (0.80 + nextRand() * 0.45),
          sz: bs,
          rx: (nextRand() - 0.5) * 0.14,
          ry: nextRand() * Math.PI * 2,
          rz: (nextRand() - 0.5) * 0.14,
          broken: false,
          crushProgress: 0,
          bendAxisX: 0,
          bendAxisZ: 1,
        });
      }

      // Осенью: естественный, живой микс разного подлеска за обочиной (в горах — на обеих сторонах вне мостов и тоннелей!):
      // 1) кусты с мелкой жёлто-зеленоватой листвой, 2) мелкие зелёные ёлочки (2.0..3.6 м), 3) уже облетевшие голые кусты!
      if (isAutumn && !(isMountain && inBridgeOrTunnel(sp.s, 7)) && !(isCoastal && (nearViaduct || side === 1))) {
        const underCount = isMountain ? (nextRand() < 0.65 ? 2 : 1) : (nextRand() < 0.72 ? 2 : 1);
        for (let uc = 0; uc < underCount; uc++) {
          let uDist: number;
          if (isCoastal) {
            uDist = ROAD_HALF_WIDTH + 2.55 + Math.pow(nextRand(), 1.1) * 15.5;
          } else if (isMountain) {
            if (side === -1) {
              uDist = nextRand() < 0.36
                ? ROAD_HALF_WIDTH + 1.15 + nextRand() * 0.95
                : ROAD_HALF_WIDTH + 4.4 + nextRand() * 15.6;
            } else {
              uDist = ROAD_HALF_WIDTH + 1.95 + Math.pow(nextRand(), 1.15) * 14.5;
            }
          } else {
            uDist = ROAD_HALF_WIDTH + 1.9 + Math.pow(nextRand(), 1.1) * 19.0;
          }
          const uLat = side * uDist;
          const sJ = isCoastal
            ? Math.max(0, Math.min(track.totalLength, sp.s + (nextRand() - 0.5) * 3.6))
            : sp.s;
          const spJ = isCoastal ? track.sampleAtS(sJ) : sp;
          const ux = isCoastal
            ? spJ.pos.x + spJ.right.x * uLat
            : sp.pos.x + sp.right.x * uLat + sp.tangent.x * (nextRand() - 0.5) * 5.2;
          const uz = isCoastal
            ? spJ.pos.z + spJ.right.z * uLat
            : sp.pos.z + sp.right.z * uLat + sp.tangent.z * (nextRand() - 0.5) * 5.2;
          if (isCoastal && isNearCoastalHouse(ux, uz, 1.0)) continue;
          const uy = isCoastal
            ? spJ.pos.y + evalHMesh(sJ, uLat) - 0.22
            : (isMountain ? sp.pos.y + evalHMesh(sp.s, uLat) : sp.pos.y + evalH(sp.s, uLat)) - 0.14;
          const kindRoll = nextRand();
          const toeScale = isMountain && side === -1 && uDist < ROAD_HALF_WIDTH + 2.5 ? 0.68 : 1.0;
          if (kindRoll < (isCoastal ? 0.62 : 0.48)) {
            // Куст с мелкой жёлто-зеленоватой листвой (живой ломкий лесной кустарник 1.0..1.7 м)
            const us = (0.95 + nextRand() * 0.85) * toeScale;
            autumnLeafBushStates.push({
              x: ux,
              y: uy,
              z: uz,
              sx: us,
              sy: us * (0.85 + nextRand() * 0.42),
              sz: us,
              rx: (nextRand() - 0.5) * 0.12,
              ry: nextRand() * Math.PI * 2,
              rz: (nextRand() - 0.5) * 0.12,
              broken: false,
              crushProgress: 0,
              bendAxisX: 0,
              bendAxisZ: 1,
            });
          } else if (isCoastal || kindRoll < 0.82) {
            // Мелкая пушистая зелёная ёлочка-молодняк (высота ~2.2..3.8 м — отлично читается на склоне!)
            const spScale = (0.24 + nextRand() * 0.18) * ((isMountain || isCoastal) ? 1.15 * toeScale : 1.0);
            autumnSmallSpruceTransforms.push({
              x: ux,
              y: uy - 0.08,
              z: uz,
              sx: spScale * (0.95 + nextRand() * 0.28),
              sy: spScale,
              sz: spScale * (0.95 + nextRand() * 0.28),
              rx: (nextRand() - 0.5) * 0.06,
              ry: nextRand() * Math.PI * 2,
              rz: (nextRand() - 0.5) * 0.06,
            });
          } else {
            // Уже голый ломкий осенний куст-ветки (не для летнего побережья!)
            const bs = (0.80 + nextRand() * 0.95) * toeScale;
            autumnBareBushStates.push({
              x: ux,
              y: uy,
              z: uz,
              sx: bs,
              sy: bs * (0.85 + nextRand() * 0.46),
              sz: bs,
              rx: (nextRand() - 0.5) * 0.14,
              ry: nextRand() * Math.PI * 2,
              rz: (nextRand() - 0.5) * 0.14,
              broken: false,
              crushProgress: 0,
              bendAxisX: 0,
              bendAxisZ: 1,
            });
          }
        }
      }
    }
  }

  // На горном серпантине высаживаем сосны и ели прямо на скальных гребнях поверх тоннелей (как на референсах 5 и 6!)
  if (isMountain) {
    for (const f of track.features) {
      if (f.kind !== 'tunnel') continue;
      for (let s = f.sStart + 1.5; s <= f.sEnd - 1.5; s += 3.6) {
        const sp = track.sampleAtS(s);
        const endDist = Math.min(s - (f.sStart - 1.0), (f.sEnd + 1.0) - s);
        const endU = THREE.MathUtils.clamp(endDist / 8.0, 0, 1);
        const capLift = endU * endU * (3 - 2 * endU);
        const treesPerRow = 2 + (nextRand() < 0.5 ? 1 : 0);
        for (let k = 0; k < treesPerRow; k++) {
          const lat = -16.5 + nextRand() * 20.5;
          const archR = ROAD_HALF_WIDTH + 0.86 + 1.35;
          const archY = Math.sqrt(Math.max(0, 1 - Math.min(1, Math.pow(lat / archR, 2)))) * 6.55;
          const inlandY = lat < -7.8 ? 16.5 + ((-lat - 7.8) / 12.2) * 6.5 : 13.8 - Math.max(0, lat) * 0.48;
          const yTop = Math.max(archY + 0.4, archY + (Math.max(archY, inlandY) - archY) * capLift) - 0.65;
          const tx = sp.pos.x + sp.right.x * lat + sp.tangent.x * (nextRand() - 0.5) * 2.2;
          const tz = sp.pos.z + sp.right.z * lat + sp.tangent.z * (nextRand() - 0.5) * 2.2;
          const sy = 0.62 + nextRand() * 0.68;
          const sx = sy * (0.86 + nextRand() * 0.24);
          const tr: ObjTransform = {
            x: tx,
            y: sp.pos.y + Math.max(7.2, Math.min(19.5, yTop)),
            z: tz,
            sx,
            sy,
            sz: sx,
            rx: (nextRand() - 0.5) * 0.06,
            ry: nextRand() * Math.PI * 2,
            rz: (nextRand() - 0.5) * 0.06,
          };
          if (nextRand() < 0.4) tallPineNearTransforms.push(tr);
          else spruceNearTransforms.push(tr);
        }
      }
    }
  }

  const barkTex = createPineBarkTextures();
  const barkMat = new THREE.MeshStandardMaterial({
    map: barkTex.map,
    bumpMap: barkTex.bumpMap,
    bumpScale: 0.095,
    roughness: 0.95,
    metalness: 0.01,
    envMapIntensity: 0.14,
  });

  const boughTex = isAutumn ? createAutumnCanopyLeafTexture() : createSpruceBoughTexture();
  const boughMat = new THREE.MeshStandardMaterial({
    map: boughTex,
    vertexColors: true,
    alphaTest: isAutumn ? 0.30 : 0.28,
    roughness: isAutumn ? 0.78 : 0.92,
    metalness: 0.01,
    envMapIntensity: isAutumn ? 0.22 : 0.15,
    side: THREE.DoubleSide,
  });
  if (!isAutumn) {
    applyVolumetricConiferShading(boughMat);
  }

  // Ажурный ДВУСТОРОННИЙ depth-материал, чтобы КАЖДАЯ ветка/крона отбрасывала резкую тень на дорогу и в салон!
  const boughDepthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: boughTex,
    alphaTest: isAutumn ? 0.30 : 0.26,
    side: THREE.DoubleSide,
  });

  const shrubMat = new THREE.MeshStandardMaterial({
    color: isAutumn ? 0x6b3216 : 0x33271e,
    roughness: isAutumn ? 0.85 : 0.95,
    metalness: 0.01,
    envMapIntensity: 0.14,
  });

  const dummy = new THREE.Object3D();
  const populateIM = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    list: ObjTransform[],
    cast: boolean,
    receive: boolean,
    customDepth?: THREE.Material,
  ) => {
    const im = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
    im.castShadow = cast;
    im.receiveShadow = receive;
    if (customDepth) im.customDepthMaterial = customDepth;
    for (let i = 0; i < list.length; i++) {
      const tr = list[i];
      dummy.position.set(tr.x, tr.y, tr.z);
      dummy.rotation.set(tr.rx, tr.ry, tr.rz);
      dummy.scale.set(tr.sx, tr.sy, tr.sz);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    }
    if (list.length === 0) im.visible = false;
    root.add(im);
    return im;
  };

  if (isAutumn && (isMountain || isCoastal)) {
    // Альпийский/прибрежный лес (лето/осень): ~78..86% тёмно-зелёных хвойных + ~14..22% оливково-золотых лиственных деревьев!
    const coniferRatio = isCoastal ? 0.86 : 0.78;
    const splitList = (src: ObjTransform[]) => {
      const green: ObjTransform[] = [];
      const autumn: ObjTransform[] = [];
      for (let i = 0; i < src.length; i++) {
        if (nextRand() < coniferRatio) green.push(src[i]);
        else autumn.push(src[i]);
      }
      return { green, autumn };
    };
    const spNear = splitList(spruceNearTransforms);
    const spFar = splitList(spruceFarTransforms);
    const tpNear = splitList(tallPineNearTransforms);
    const tpFar = splitList(tallPineFarTransforms);

    const alpineConiferTex = createGreenSpruceBoughTexture();
    const alpineConiferMat = new THREE.MeshStandardMaterial({
      map: alpineConiferTex,
      vertexColors: true,
      alphaTest: 0.28,
      roughness: 0.86,
      metalness: 0.01,
      envMapIntensity: 0.18,
      side: THREE.DoubleSide,
    });
    applyVolumetricConiferShading(alpineConiferMat);
    const alpineConiferDepth = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      map: alpineConiferTex,
      alphaTest: 0.28,
      side: THREE.DoubleSide,
    });

    const alpineDeciduousTex = createAutumnBushLeafTexture();
    const alpineDeciduousMat = new THREE.MeshStandardMaterial({
      map: alpineDeciduousTex,
      vertexColors: true,
      alphaTest: 0.30,
      roughness: 0.80,
      metalness: 0.01,
      envMapIntensity: 0.20,
      side: THREE.DoubleSide,
    });
    const alpineDeciduousDepth = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      map: alpineDeciduousTex,
      alphaTest: 0.30,
      side: THREE.DoubleSide,
    });

    const spruce = createReal3DSpruce(false);
    const spruceFar = createReal3DSpruce(true);
    populateIM(spruce.trunkGeo, barkMat, spNear.green, true, true);
    populateIM(spruce.boughsGeo, alpineConiferMat, spNear.green, true, true, alpineConiferDepth);
    populateIM(spruceFar.trunkGeo, barkMat, spFar.green, false, false);
    populateIM(spruceFar.boughsGeo, alpineConiferMat, spFar.green, false, false);

    const tallPine = createReal3DTallPine(false);
    const tallPineFar = createReal3DTallPine(true);
    populateIM(tallPine.trunkGeo, barkMat, tpNear.green, true, true);
    populateIM(tallPine.boughsGeo, alpineConiferMat, tpNear.green, true, true, alpineConiferDepth);
    populateIM(tallPineFar.trunkGeo, barkMat, tpFar.green, false, false);
    populateIM(tallPineFar.boughsGeo, alpineConiferMat, tpFar.green, false, false);

    const maple = createReal3DAutumnTree('maple');
    populateIM(maple.trunkGeo, barkMat, spNear.autumn, true, true);
    populateIM(maple.foliageGeo, alpineDeciduousMat, spNear.autumn, true, true, alpineDeciduousDepth);
    populateIM(maple.trunkGeo, barkMat, spFar.autumn, false, false);
    populateIM(maple.foliageGeo, alpineDeciduousMat, spFar.autumn, false, false);

    const tallOak = createReal3DAutumnTree('tallOak');
    populateIM(tallOak.trunkGeo, barkMat, tpNear.autumn, true, true);
    populateIM(tallOak.foliageGeo, alpineDeciduousMat, tpNear.autumn, true, true, alpineDeciduousDepth);
    populateIM(tallOak.trunkGeo, barkMat, tpFar.autumn, false, false);
    populateIM(tallOak.foliageGeo, alpineDeciduousMat, tpFar.autumn, false, false);
  } else if (isAutumn) {
    // Осенний лиственный лес: пышные оранжево-красные и багряные клёны и дубы!
    const maple = createReal3DAutumnTree('maple');
    populateIM(maple.trunkGeo, barkMat, spruceNearTransforms, true, true);
    populateIM(maple.foliageGeo, boughMat, spruceNearTransforms, true, true, boughDepthMat);
    populateIM(maple.trunkGeo, barkMat, spruceFarTransforms, false, false);
    populateIM(maple.foliageGeo, boughMat, spruceFarTransforms, false, false);

    const tallOak = createReal3DAutumnTree('tallOak');
    populateIM(tallOak.trunkGeo, barkMat, tallPineNearTransforms, true, true);
    populateIM(tallOak.foliageGeo, boughMat, tallPineNearTransforms, true, true, boughDepthMat);
    populateIM(tallOak.trunkGeo, barkMat, tallPineFarTransforms, false, false);
    populateIM(tallOak.foliageGeo, boughMat, tallPineFarTransforms, false, false);
  } else {
    const spruce = createReal3DSpruce(false);
    const spruceFar = createReal3DSpruce(true);
    // Ближние ряды леса используют объёмную геометрию и отбрасывают тени; дальние — лёгкий LOD!
    populateIM(spruce.trunkGeo, barkMat, spruceNearTransforms, true, true);
    populateIM(spruce.boughsGeo, boughMat, spruceNearTransforms, true, true, boughDepthMat);
    populateIM(spruceFar.trunkGeo, barkMat, spruceFarTransforms, false, false);
    populateIM(spruceFar.boughsGeo, boughMat, spruceFarTransforms, false, false);

    const tallPine = createReal3DTallPine(false);
    const tallPineFar = createReal3DTallPine(true);
    populateIM(tallPine.trunkGeo, barkMat, tallPineNearTransforms, true, true);
    populateIM(tallPine.boughsGeo, boughMat, tallPineNearTransforms, true, true, boughDepthMat);
    populateIM(tallPineFar.trunkGeo, barkMat, tallPineFarTransforms, false, false);
    populateIM(tallPineFar.boughsGeo, boughMat, tallPineFarTransforms, false, false);
  }

  const bareShrubGeo = createWinterShrubGeometry();
  const imShrubs = populateIM(bareShrubGeo, shrubMat, shrubStates, true, false);
  const breakableBushLayers: Array<{ mesh: THREE.InstancedMesh; states: ShrubState[]; radius: number }> = [
    { mesh: imShrubs, states: shrubStates, radius: 1.35 },
  ];

  if (isAutumn) {
    // 1) Кусты с мелкой жёлто-зеленоватой листвой (своя отдельная текстура кустарника, ломкие с хрустом веток!)
    if (autumnLeafBushStates.length > 0) {
      const bushTex = createAutumnBushLeafTexture();
      const bushMat = new THREE.MeshStandardMaterial({
        map: bushTex,
        vertexColors: true,
        alphaTest: 0.30,
        roughness: 0.82,
        metalness: 0.01,
        envMapIntensity: 0.20,
        side: THREE.DoubleSide,
      });
      const bushDepthMat = new THREE.MeshDepthMaterial({
        depthPacking: THREE.RGBADepthPacking,
        map: bushTex,
        alphaTest: 0.30,
        side: THREE.DoubleSide,
      });
      const leafBushGeo = createAutumnLeafyShrubGeometry();
      const imLeafBushes = populateIM(leafBushGeo, bushMat, autumnLeafBushStates, true, true, bushDepthMat);
      breakableBushLayers.push({ mesh: imLeafBushes, states: autumnLeafBushStates, radius: 1.48 });
    }
    // 2) Мелкие пушистые тёмно-зелёные ёлочки (молодняк ели БЕЗ снега!)
    if (autumnSmallSpruceTransforms.length > 0) {
      const greenSpruceTex = createGreenSpruceBoughTexture();
      const greenSpruceMat = new THREE.MeshStandardMaterial({
        map: greenSpruceTex,
        vertexColors: true,
        alphaTest: 0.28,
        roughness: 0.86,
        metalness: 0.01,
        envMapIntensity: 0.18,
        side: THREE.DoubleSide,
      });
      applyVolumetricConiferShading(greenSpruceMat);
      const greenSpruceDepth = new THREE.MeshDepthMaterial({
        depthPacking: THREE.RGBADepthPacking,
        map: greenSpruceTex,
        alphaTest: 0.28,
        side: THREE.DoubleSide,
      });
      const smallSpruce = createReal3DSpruce(false);
      populateIM(smallSpruce.trunkGeo, barkMat, autumnSmallSpruceTransforms, true, true);
      populateIM(smallSpruce.boughsGeo, greenSpruceMat, autumnSmallSpruceTransforms, true, true, greenSpruceDepth);
    }
    // 3) Уже голые осенние кусты в глубине за обочиной (также ломкие с хрустом веток!)
    if (autumnBareBushStates.length > 0) {
      const imBareBushes = populateIM(bareShrubGeo, shrubMat, autumnBareBushStates, false, false);
      breakableBushLayers.push({ mesh: imBareBushes, states: autumnBareBushStates, radius: 1.38 });
    }
  }

  // Осколки сломанных веток/прутиков при наезде на кустарник (инстансный пул частиц)
  const twigDebrisCount = 120;
  const twigDebrisGeo = new THREE.CylinderGeometry(0.008, 0.02, 0.58, 4);
  const imTwigDebris = new THREE.InstancedMesh(twigDebrisGeo, shrubMat, twigDebrisCount);
  imTwigDebris.frustumCulled = false;
  interface DebrisPiece {
    active: boolean;
    pos: THREE.Vector3;
    vel: THREE.Vector3;
    rot: THREE.Euler;
    angVel: THREE.Vector3;
    groundY: number;
    life: number;
  }
  const twigDebris: DebrisPiece[] = [];
  for (let i = 0; i < twigDebrisCount; i++) {
    twigDebris.push({
      active: false,
      pos: new THREE.Vector3(0, -999, 0),
      vel: new THREE.Vector3(),
      rot: new THREE.Euler(),
      angVel: new THREE.Vector3(),
      groundY: -999,
      life: 0,
    });
    dummy.position.set(0, -999, 0);
    dummy.scale.set(0.001, 0.001, 0.001);
    dummy.updateMatrix();
    imTwigDebris.setMatrixAt(i, dummy.matrix);
  }
  root.add(imTwigDebris);
  let twigCursor = 0;

  // Глубокие контактные тени (AO) прямо на снегу ПОД КРОНОЙ каждой ели и сосны (перекрывают рассеянный свет неба!)
  const canopyShadowGeo = new THREE.PlaneGeometry(1, 1);
  canopyShadowGeo.rotateX(-Math.PI / 2);
  const canopyShadowMat = new THREE.MeshBasicMaterial({
    map: createCanopyShadowTexture(),
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const totalCanopies = spruceNearTransforms.length + tallPineNearTransforms.length;
  const imCanopyShadows = new THREE.InstancedMesh(canopyShadowGeo, canopyShadowMat, Math.max(1, totalCanopies));
  imCanopyShadows.renderOrder = 1;
  let csIdx = 0;
  for (const tr of spruceNearTransforms) {
    // Нижние лапы ели накрывают ~5.8 м диаметра -> плотная глубокая тень прямо под кроной!
    const rad = 5.9 * tr.sx;
    dummy.position.set(tr.x, tr.y + 0.36, tr.z);
    dummy.rotation.set(0, tr.ry, 0);
    dummy.scale.set(rad, 1, rad);
    dummy.updateMatrix();
    imCanopyShadows.setMatrixAt(csIdx++, dummy.matrix);
  }
  for (const tr of tallPineNearTransforms) {
    // Под высокими соснами — чуть более мягкая и широкая тень кроны вокруг ствола
    const rad = 4.6 * tr.sx;
    dummy.position.set(tr.x, tr.y + 0.34, tr.z);
    dummy.rotation.set(0, tr.ry, 0);
    dummy.scale.set(rad, 1, rad);
    dummy.updateMatrix();
    imCanopyShadows.setMatrixAt(csIdx++, dummy.matrix);
  }
  root.add(imCanopyShadows);

  // === 4. СБИВАЕМЫЕ СИГНАЛЬНЫЕ СТОЛБИКИ СО СВЕТООТРАЖАТЕЛЯМИ ===
  interface PostState {
    x: number;
    y: number;
    z: number;
    heading: number;
    knocked: boolean;
    active: boolean;
    pos: THREE.Vector3;
    vel: THREE.Vector3;
    rot: THREE.Euler;
    angVel: THREE.Vector3;
  }
  const postStates: PostState[] = [];
  for (let i = 6; i < n - 4; i += 14) {
    const sp = samples[i];
    if ((isMountain || isCoastal) && inBridgeOrTunnel(sp.s, 4)) continue;
    for (const side of [-1, 1] as const) {
      if ((isMountain || isCoastal) && side === 1 && track.hasGuardrailAtS(sp.s)) continue;
      const lat = isMountain && side === 1
        ? MOUNTAIN_GUARDRAIL_LAT + 0.35
        : isCoastal && side === 1
          ? COASTAL_PARAPET_LAT + 0.35
          : side * (ROAD_HALF_WIDTH + 0.55);
      const px = sp.pos.x + sp.right.x * lat;
      const py = isMountain || isCoastal ? sp.pos.y : sp.pos.y + evalH(sp.s, lat);
      const pz = sp.pos.z + sp.right.z * lat;
      postStates.push({
        x: px,
        y: py,
        z: pz,
        heading: sp.heading,
        knocked: false,
        active: false,
        pos: new THREE.Vector3(px, py + 0.44, pz),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(0, -sp.heading, 0),
        angVel: new THREE.Vector3(),
      });
    }
  }
  const imPosts = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.11, 0.92, 0.05),
    new THREE.MeshStandardMaterial({ color: 0xe4ebf2, roughness: 0.6 }),
    postStates.length,
  );
  imPosts.castShadow = true;
  imPosts.receiveShadow = true;
  const imRefl = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.12, 0.14, 0.06),
    new THREE.MeshStandardMaterial({
      color: 0xff3b2f,
      emissive: 0xd9261c,
      emissiveIntensity: 1.15,
      roughness: 0.25,
    }),
    postStates.length,
  );
  imRefl.castShadow = true;
  const reflLocalOff = new THREE.Vector3(0, 0.28, 0);
  const tmpQuat = new THREE.Quaternion();
  const tmpVec = new THREE.Vector3();
  const updatePostMatrices = (idx: number) => {
    const p = postStates[idx];
    dummy.position.copy(p.pos);
    dummy.rotation.copy(p.rot);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    imPosts.setMatrixAt(idx, dummy.matrix);

    tmpQuat.setFromEuler(p.rot);
    tmpVec.copy(reflLocalOff).applyQuaternion(tmpQuat).add(p.pos);
    dummy.position.copy(tmpVec);
    dummy.rotation.copy(p.rot);
    dummy.updateMatrix();
    imRefl.setMatrixAt(idx, dummy.matrix);
  };
  for (let i = 0; i < postStates.length; i++) {
    updatePostMatrices(i);
  }
  root.add(imPosts, imRefl);

  // === 5. РЕДКИЕ ПРИДОРОЖНЫЕ ФОНАРИ (С НЕОСВЕЩЁННЫМИ ЛЕСНЫМИ ПРОЛЁТАМИ И ЧЕРЕДОВАНИЕМ ЯНТАРЬ ДНаТ / ХОЛОДНЫЙ LED!) ===
  const lampList: Array<{
    x: number;
    y: number;
    z: number;
    side: number;
    heading: number;
    idx: number;
    isWarm: boolean;
  }> = [];
  // Переменный шаг между столбами (от ~85 м до ~185 м!), чтобы на трассе чередовались освещённые зоны и глухие тёмные перегоны!
  const lampGapPattern = [42, 68, 52, 86, 46, 74, 58, 92];
  const lampWarmPattern = [false, true, true, false, true, false, true, true, false];
  let lampStepIdx = 0;
  for (let i = 20; i < n - 12; ) {
    const sp = samples[i];
    if ((isMountain || isCoastal) && inBridgeOrTunnel(sp.s, 8)) {
      i += 12;
      continue;
    }
    const side = isMountain || isCoastal ? -1 : 1;
    const lat = side * (isMountain ? ROAD_HALF_WIDTH + 0.78 : isCoastal ? ROAD_HALF_WIDTH + 0.90 : ROAD_HALF_WIDTH + 2.35);
    const lx = sp.pos.x + sp.right.x * lat;
    const lz = sp.pos.z + sp.right.z * lat;
    lampList.push({
      x: lx,
      y: isMountain || isCoastal ? sp.pos.y - 0.05 : sp.pos.y + evalH(sp.s, lat),
      z: lz,
      side,
      heading: sp.heading,
      idx: i,
      isWarm: lampWarmPattern[lampStepIdx % lampWarmPattern.length],
    });
    // Стальные столбы фонарей — тоже твёрдые препятствия!
    track.treeColliders.push({ x: lx, z: lz, radius: 0.24 });
    i += lampGapPattern[lampStepIdx % lampGapPattern.length];
    lampStepIdx++;
  }

  const poleGeo = new THREE.CylinderGeometry(0.08, 0.125, 7.8, 7);
  const armGeo = new THREE.BoxGeometry(2.4, 0.085, 0.085);
  const headGeo = new THREE.BoxGeometry(0.68, 0.11, 0.26); // 3D-плафон светильника на конце кронштейна!
  const lensGeo = new THREE.PlaneGeometry(0.54, 0.18);
  lensGeo.rotateX(Math.PI / 2); // Светящееся стекло смотрит СТРОГО ВНИЗ!

  const poleMat = new THREE.MeshStandardMaterial({ color: 0x353c46, roughness: 0.85, metalness: 0.35 });
  const lampLensMat = new THREE.MeshStandardMaterial({
    color: 0x262c34,
    emissive: 0xffecd2,
    emissiveIntensity: 0.0,
    roughness: 0.25,
    side: THREE.DoubleSide,
  });

  const imPoles = new THREE.InstancedMesh(poleGeo, poleMat, lampList.length);
  const imArms = new THREE.InstancedMesh(armGeo, poleMat, lampList.length);
  const imHeads = new THREE.InstancedMesh(headGeo, poleMat, lampList.length);
  const imLenses = new THREE.InstancedMesh(lensGeo, lampLensMat, lampList.length);
  imPoles.castShadow = true;
  imPoles.receiveShadow = true;
  imArms.castShadow = true;
  imHeads.castShadow = true;

  const lampGlowGeo = new THREE.PlaneGeometry(1, 1);
  const lampGlowBaseMat = createSmoothLampGlowMaterial();

  const lampSprites: Array<{
    sprite: THREE.Mesh;
    mat: THREE.ShaderMaterial;
    basePos: THREE.Vector3;
    groundY: number;
    spotColor: THREE.Color;
    tintColor: THREE.Color;
    isWarm: boolean;
  }> = [];
  const wirePoints: THREE.Vector3[] = [];
  const warmGlowTint = new THREE.Color(0xff9a34); // Сочный янтарно-оранжевый натриевый ДНаТ (~2300K)
  const warmSpotTint = new THREE.Color(0xffa442);
  const coolGlowTint = new THREE.Color(0xd8ecff); // Холодный морозный LED/ДРЛ (~5800K)
  const coolSpotTint = new THREE.Color(0xe6f2ff);

  for (let i = 0; i < lampList.length; i++) {
    const lp = lampList[i];
    const sp = samples[lp.idx];
    dummy.rotation.set(0, -lp.heading, 0);
    dummy.scale.set(1, 1, 1);
    dummy.position.set(lp.x, lp.y + 3.8, lp.z);
    dummy.updateMatrix();
    imPoles.setMatrixAt(i, dummy.matrix);

    const armCx = lp.x - sp.right.x * (lp.side * 1.1);
    const armCz = lp.z - sp.right.z * (lp.side * 1.1);
    dummy.position.set(armCx, lp.y + 7.55, armCz);
    dummy.updateMatrix();
    imArms.setMatrixAt(i, dummy.matrix);

    const bulbX = lp.x - sp.right.x * (lp.side * 2.25);
    const bulbZ = lp.z - sp.right.z * (lp.side * 2.25);
    const bulbY = lp.y + 7.48;
    const roadGroundY = sp.pos.y + evalH(sp.s, lp.side * (ROAD_HALF_WIDTH + 0.1));

    // Плафон-козырёк сверху (перекрывает свет вверх!) и светящаяся линза строго снизу
    dummy.position.set(bulbX, bulbY + 0.04, bulbZ);
    dummy.updateMatrix();
    imHeads.setMatrixAt(i, dummy.matrix);

    dummy.position.set(bulbX, bulbY - 0.025, bulbZ);
    dummy.updateMatrix();
    imLenses.setMatrixAt(i, dummy.matrix);

    const bulbPos = new THREE.Vector3(bulbX, bulbY - 0.08, bulbZ);
    const glowMatInst = lampGlowBaseMat.clone();
    const tintColor = (lp.isWarm ? warmGlowTint : coolGlowTint).clone();
    const spotColor = (lp.isWarm ? warmSpotTint : coolSpotTint).clone();
    glowMatInst.uniforms.uTint.value.copy(tintColor);
    const sprite = new THREE.Mesh(lampGlowGeo, glowMatInst);
    sprite.position.copy(bulbPos);
    sprite.frustumCulled = false;
    sprite.renderOrder = 4;
    sprite.visible = false;
    root.add(sprite);
    lampSprites.push({
      sprite,
      mat: glowMatInst,
      basePos: bulbPos,
      groundY: roadGroundY,
      spotColor,
      tintColor,
      isWarm: lp.isWarm,
    });

    const topPos = new THREE.Vector3(lp.x, lp.y + 7.15, lp.z);
    if (i > 0) {
      const prevLp = lampList[i - 1];
      const prevTop = new THREE.Vector3(prevLp.x, prevLp.y + 7.15, prevLp.z);
      // Провод тянем только если соседние столбы относительно недалеко (в длинных тёмных перегонах проводов нет!)
      if (prevTop.distanceTo(topPos) < 115) {
        for (let s = 0; s < 6; s++) {
          const t0 = s / 6;
          const t1 = (s + 1) / 6;
          const p0 = prevTop.clone().lerp(topPos, t0);
          const p1 = prevTop.clone().lerp(topPos, t1);
          p0.y -= Math.sin(t0 * Math.PI) * 1.15;
          p1.y -= Math.sin(t1 * Math.PI) * 1.15;
          wirePoints.push(p0, p1);
        }
      }
    }
  }
  root.add(imPoles, imArms, imHeads, imLenses);

  if (wirePoints.length > 0) {
    const wireGeo = new THREE.BufferGeometry().setFromPoints(wirePoints);
    const wireLine = new THREE.LineSegments(
      wireGeo,
      new THREE.LineBasicMaterial({ color: 0x262d36, transparent: true, opacity: 0.68 }),
    );
    root.add(wireLine);
  }

  // === 6. СБИВАЕМЫЕ ЖЁЛТО-ЧЁРНЫЕ ЩИТЫ-ШЕВРОНЫ НА КРУТЫХ ПОВОРОТАХ ===
  const chevRightMat = new THREE.MeshStandardMaterial({
    map: createChevronTexture(true),
    roughness: 0.45,
    emissive: 0x3b2a04,
    emissiveIntensity: 0.4,
  });
  const chevLeftMat = new THREE.MeshStandardMaterial({
    map: createChevronTexture(false),
    roughness: 0.45,
    emissive: 0x3b2a04,
    emissiveIntensity: 0.4,
  });
  const chevGeo = new THREE.BoxGeometry(1.55, 0.72, 0.07);
  const chevLegGeo = new THREE.CylinderGeometry(0.04, 0.04, 1.4, 6);

  interface SignState {
    group: THREE.Group;
    x: number;
    z: number;
    groundY: number;
    knocked: boolean;
    active: boolean;
    vel: THREE.Vector3;
    angVel: THREE.Vector3;
  }
  const signStates: SignState[] = [];

  for (let i = 10; i < n - 10; i += 7) {
    const sp = samples[i];
    if ((isMountain || isCoastal) && inBridgeOrTunnel(sp.s, 6)) continue;
    if (Math.abs(sp.curvature) > 0.013) {
      const turnRight = sp.curvature > 0;
      const outerSide = turnRight ? -1 : 1;
      const lat = isMountain
        ? outerSide * (outerSide === 1 ? MOUNTAIN_GUARDRAIL_LAT + 0.35 : ROAD_HALF_WIDTH + 0.75)
        : isCoastal
          ? outerSide * (outerSide === 1 ? COASTAL_PARAPET_LAT + 0.35 : ROAD_HALF_WIDTH + 0.80)
          : outerSide * (ROAD_HALF_WIDTH + 1.45);
      const sx = sp.pos.x + sp.right.x * lat;
      const sz = sp.pos.z + sp.right.z * lat;
      const gY = isMountain || isCoastal ? sp.pos.y : sp.pos.y + evalH(sp.s, lat);
      const sy = gY + 1.1;

      const signGroup = new THREE.Group();
      signGroup.position.set(sx, sy, sz);
      signGroup.lookAt(
        sx - sp.tangent.x * 12 + sp.right.x * (-outerSide * 3),
        sy,
        sz - sp.tangent.z * 12 + sp.right.z * (-outerSide * 3),
      );
      const board = new THREE.Mesh(chevGeo, turnRight ? chevRightMat : chevLeftMat);
      board.castShadow = true;
      board.receiveShadow = true;
      signGroup.add(board);
      const leg = new THREE.Mesh(chevLegGeo, poleMat);
      leg.position.y = -0.85;
      leg.castShadow = true;
      leg.receiveShadow = true;
      signGroup.add(leg);
      root.add(signGroup);

      signStates.push({
        group: signGroup,
        x: sx,
        z: sz,
        groundY: gY,
        knocked: false,
        active: false,
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
      });
    }
  }

  let brokenShrubCount = 0;
  let knockedPostCount = 0;
  let knockedSignCount = 0;

  // === 7. ФИНИШНАЯ АРКА (Спринт 2500 м) ===
  if (track.mode === 'sprint') {
    const fin = track.sampleAtS(SPRINT_DISTANCE);
    const archGroup = new THREE.Group();
    archGroup.position.copy(fin.pos);
    archGroup.rotation.y = -fin.heading;

    const colMat = new THREE.MeshStandardMaterial({ color: 0x202730, roughness: 0.5 });
    for (const sx of [-(ROAD_HALF_WIDTH + 0.9), ROAD_HALF_WIDTH + 0.9]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.45, 5.8, 0.45), colMat);
      pillar.position.set(sx, 2.9, 0);
      pillar.castShadow = true;
      archGroup.add(pillar);
    }
    const banner = new THREE.Mesh(
      new THREE.BoxGeometry((ROAD_HALF_WIDTH + 1.2) * 2, 1.35, 0.35),
      new THREE.MeshStandardMaterial({ map: createFinishBannerTexture(), roughness: 0.4 }),
    );
    banner.position.set(0, 5.2, 0);
    banner.castShadow = true;
    archGroup.add(banner);
    root.add(archGroup);
  }

  // === 8. ДИНАМИЧЕСКИЕ СЛЕДЫ ШИН НА СНЕГУ ===
  const tireTracks = new TireTrackSystem();
  root.add(tireTracks.mesh);

  // === 9. СНЕГОПАД (ОТ ЛЁГКОГО СНЕЖКА ДО ГУСТЫХ КРУПНЫХ ХЛОПЬЕВ НА 100%) + ПОРЫВЫ ПУРГИ ===
  const snowCount = 4200;
  const snowPositions = new Float32Array(snowCount * 3);
  const snowSeeds = new Float32Array(snowCount * 2); // x = размер снежинки (мелкие + 35% крупных пушистых хлопьев!), y = порог видимости (0..1)
  const snowBox = { x: 42, y: 15, z: 48 };
  for (let i = 0; i < snowCount; i++) {
    snowPositions[i * 3] = (Math.random() - 0.5) * snowBox.x;
    snowPositions[i * 3 + 1] = Math.random() * snowBox.y;
    snowPositions[i * 3 + 2] = (Math.random() - 0.5) * snowBox.z;
    // 65% мелкие/средние снежинки (0.6..1.35) + 35% настоящие крупные пушистые хлопья (1.5..2.55)
    const isFlake = Math.random() < 0.35;
    snowSeeds[i * 2] = isFlake ? 1.50 + Math.random() * 1.05 : 0.60 + Math.random() * 0.78;
    snowSeeds[i * 2 + 1] = i / snowCount; // равномерная плотность от 0% до 100% снегопада!
  }
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPositions, 3));
  snowGeo.setAttribute('aSeed', new THREE.BufferAttribute(snowSeeds, 2));
  const snowTexSprite = createSnowflakeTexture();
  const snowPointsMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uMap: { value: snowTexSprite },
      uColor: { value: new THREE.Color(0xffffff) },
      uOpacity: { value: 0.80 },
      uSnowIntensity: { value: 0.75 },
      uCarPos: { value: new THREE.Vector3() },
      uCarFwd: { value: new THREE.Vector3(0, 0, 1) },
      uCarRight: { value: new THREE.Vector3(-1, 0, 0) },
      uFogColor: { value: fog.color.clone() },
      uFogDensity: { value: fog.density },
      uNightFactor: { value: 0.0 },
      uHeadlights: { value: 1.0 },
      uBlizzard: { value: 0.75 },
      uSpeedNorm: { value: 0.0 },
      uLampPos0: { value: new THREE.Vector3(0, -100, 0) },
      uLampPos1: { value: new THREE.Vector3(0, -100, 0) },
      uLampCol0: { value: new THREE.Color(0xffb45c) },
      uLampCol1: { value: new THREE.Color(0xd8ecff) },
      uLampPower: { value: 0.0 },
    },
    vertexShader: `
      attribute vec2 aSeed;
      uniform float uSnowIntensity;
      uniform vec3 uCarPos;
      uniform vec3 uCarFwd;
      uniform vec3 uCarRight;
      uniform float uFogDensity;
      uniform float uNightFactor;
      uniform float uHeadlights;
      uniform float uSpeedNorm;
      uniform vec3 uLampPos0;
      uniform vec3 uLampPos1;
      uniform vec3 uLampCol0;
      uniform vec3 uLampCol1;
      uniform float uLampPower;
      varying float vAlpha;
      varying float vFogFactor;
      varying float vBeamGlow;
      varying vec3 vLampTint;
      varying float vIsBig;
      varying float vNearBokeh;
      varying vec2 vBlurDir;
      void main() {
        // Плавное масштабирование количества снежинок от 0% до 100% снегопада!
        float densityVis = smoothstep(aSeed.y - 0.06, aSeed.y + 0.02, uSnowIntensity);
        if (densityVis < 0.01) {
          vAlpha = 0.0;
          gl_PointSize = 0.0;
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }

        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vec3 rel = position - uCarPos;
        float lx = abs(dot(rel, uCarRight));
        float ly = rel.y;
        float lz = dot(rel, uCarFwd);

        // Защитная 3D-капсула кузова и салона BMW M4: ни одна снежинка НЕ пролетает сквозь стекло в лицо!
        float outX = smoothstep(1.22, 1.62, lx);
        float outY = smoothstep(1.62, 2.08, ly);
        float outZ = max(smoothstep(2.45, 3.05, lz), smoothstep(-2.60, -3.15, lz));
        float outsideCar = clamp(max(max(outX, outY), outZ), 0.0, 1.0);

        float viewDist = max(0.01, -mv.z);
        float nearCam = smoothstep(1.10, 2.10, viewDist);
        vAlpha = outsideCar * nearCam * densityVis;

        // Ночная подсветка падающего снега в луче фар BMW и под двумя ближайшими разноцветными фонарями!
        float inFront = smoothstep(1.6, 5.0, lz) * smoothstep(42.0, 6.0, lz);
        float beamCone = smoothstep(max(2.9, lz * 0.46), 0.4, lx) * smoothstep(4.8, 0.8, abs(ly - 1.3));
        float headLit = inFront * beamCone * uNightFactor * uHeadlights;
        float l0 = smoothstep(22.0, 2.5, length(position - uLampPos0)) * uLampPower;
        float l1 = smoothstep(22.0, 2.5, length(position - uLampPos1)) * uLampPower;
        float lampMax = max(l0, l1);
        vBeamGlow = clamp(headLit * 1.1 + lampMax * 0.95, 0.0, 1.25);
        vec3 nearLampColor = l0 >= l1 ? uLampCol0 : uLampCol1;
        vLampTint = mix(vec3(1.0, 0.96, 0.90), nearLampColor, clamp(lampMax * 1.25, 0.0, 0.95));

        vFogFactor = 1.0 - exp(-uFogDensity * uFogDensity * viewDist * viewDist);
        vIsBig = smoothstep(1.3, 2.2, aSeed.x);
        // Эффект глубины резкости (боке + motion blur) для ближних снежинок у стоек и за боковыми стёклами на скорости!
        vNearBokeh = smoothstep(6.2, 2.2, viewDist) * (0.35 + uSpeedNorm * 0.65);

        vec4 clipPos = projectionMatrix * mv;
        gl_Position = clipPos;
        vec2 ndc = clipPos.xy / max(0.001, clipPos.w);
        float ndcLen = length(ndc);
        vBlurDir = ndcLen > 0.04 ? (ndc / ndcLen) : vec2(0.85, 0.52);

        // Ближние хлопья на скорости крупнее (эффект расфокусированного боке до 23 px, как в «−34°»!)
        float intensitySizeMul = mix(0.65, 1.25, uSnowIntensity);
        float bokehSizeMul = 1.0 + vNearBokeh * (0.45 + uSpeedNorm * 0.72);
        gl_PointSize = vAlpha > 0.01 ? clamp((46.0 * aSeed.x * intensitySizeMul * bokehSizeMul) / viewDist, 1.6, 23.0) : 0.0;
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform vec3 uFogColor;
      uniform float uNightFactor;
      uniform float uBlizzard;
      uniform float uSpeedNorm;
      varying float vAlpha;
      varying float vFogFactor;
      varying float vBeamGlow;
      varying vec3 vLampTint;
      varying float vIsBig;
      varying float vNearBokeh;
      varying vec2 vBlurDir;
      void main() {
        if (vAlpha < 0.01) discard;
        vec2 uv = gl_PointCoord - 0.5;
        // Радиальный motion blur на скорости (ближние хлопья вытягиваются в мягкие овалы вдоль полёта мимо машины!)
        float speedStretch = 1.0 + vNearBokeh * uSpeedNorm * 1.45 + uBlizzard * mix(0.45, 0.14, vIsBig);
        vec2 dir = normalize(mix(vec2(0.88, 0.47), vec2(vBlurDir.x, -vBlurDir.y), clamp(vNearBokeh * uSpeedNorm * 1.35, 0.0, 0.92)));
        vec2 perp = vec2(-dir.y, dir.x);
        vec2 rotUv = vec2(dot(uv, dir) / speedStretch, dot(uv, perp) * mix(1.0, 1.35, vNearBokeh * uSpeedNorm));
        float dist = length(rotUv) * 2.0;
        // Ближние боке-хлопья имеют более мягкий расфокусированный край!
        float softDot = smoothstep(1.0, mix(0.18, 0.04, vNearBokeh), dist);
        if (softDot < 0.02) discard;

        // Ночью снег отчётливо виден (0.45× базово), а в свете фар и под цветными фонарями ярко переливается!
        float nightVis = mix(1.0, 0.44 + vBeamGlow * 0.82, uNightFactor);
        float bokehFade = mix(1.0, 0.72, vNearBokeh);
        float a = softDot * min(0.95, uOpacity * nightVis + vBeamGlow * 0.35) * bokehFade * vAlpha;
        if (a < 0.01) discard;
        vec3 litCol = mix(uColor, vLampTint, clamp(vBeamGlow * 0.90, 0.0, 0.92));
        vec3 col = mix(litCol, uFogColor, clamp(vFogFactor * 0.68 * (1.0 - vBeamGlow * 0.45), 0.0, 0.82));
        gl_FragColor = vec4(col, a);
      }
    `,
  });
  const snowPoints = new THREE.Points(snowGeo, snowPointsMat);
  snowPoints.frustumCulled = false;
  root.add(snowPoints);

  // === 9A-2. БЛИЖНИЕ КРУПНЫЕ РАСФОКУСИРОВАННЫЕ ХЛОПЬЯ СНЕГА С MOTION BLUR ПО КРАЯМ ЭКРАНА НА СКОРОСТИ (БОКЕ КАК В «−34°»!) ===
  const bokehCount = 460;
  const bokehPos = new Float32Array(bokehCount * 3);
  const bokehSeeds = new Float32Array(bokehCount * 2); // x = размер боке-хлопка, y = порог плотности
  const bokehBox = { x: 12.5, y: 4.8, z: 14.5 };
  for (let i = 0; i < bokehCount; i++) {
    bokehPos[i * 3] = (Math.random() - 0.5) * bokehBox.x;
    bokehPos[i * 3 + 1] = 0.2 + Math.random() * bokehBox.y;
    bokehPos[i * 3 + 2] = (Math.random() - 0.5) * bokehBox.z;
    bokehSeeds[i * 2] = 0.75 + Math.random() * 1.15;
    bokehSeeds[i * 2 + 1] = i / bokehCount;
  }
  const bokehGeo = new THREE.BufferGeometry();
  bokehGeo.setAttribute('position', new THREE.BufferAttribute(bokehPos, 3));
  bokehGeo.setAttribute('aSeed', new THREE.BufferAttribute(bokehSeeds, 2));
  const bokehMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uColor: { value: new THREE.Color(0xffffff) },
      uSnowIntensity: { value: 0.75 },
      uSpeedNorm: { value: 0.0 },
      uViewportScale: { value: 1.0 },
      uCarPos: { value: new THREE.Vector3() },
      uCarFwd: { value: new THREE.Vector3(0, 0, 1) },
      uCarRight: { value: new THREE.Vector3(-1, 0, 0) },
      uNightFactor: { value: 0.0 },
      uHeadlights: { value: 1.0 },
      uLampPos0: { value: new THREE.Vector3(0, -100, 0) },
      uLampPos1: { value: new THREE.Vector3(0, -100, 0) },
      uLampCol0: { value: new THREE.Color(0xff9a34) },
      uLampCol1: { value: new THREE.Color(0xd8ecff) },
      uLampPower: { value: 0.0 },
    },
    vertexShader: `
      attribute vec2 aSeed;
      uniform float uSnowIntensity;
      uniform float uSpeedNorm;
      uniform float uViewportScale;
      uniform vec3 uCarPos;
      uniform vec3 uCarFwd;
      uniform vec3 uCarRight;
      uniform float uNightFactor;
      uniform float uHeadlights;
      uniform vec3 uLampPos0;
      uniform vec3 uLampPos1;
      uniform vec3 uLampCol0;
      uniform vec3 uLampCol1;
      uniform float uLampPower;
      varying float vAlpha;
      varying vec3 vTint;
      varying vec2 vBlurDir;
      varying float vStretch;
      void main() {
        float densityVis = smoothstep(aSeed.y - 0.08, aSeed.y + 0.04, uSnowIntensity);
        // Боке-хлопья ярко раскрываются на скорости (45..130 км/ч) и держатся в основном у боковых краёв кадра и за боковым стеклом!
        float speedVis = smoothstep(0.28, 0.85, uSpeedNorm);
        if (densityVis < 0.01 || speedVis < 0.01) {
          vAlpha = 0.0;
          gl_PointSize = 0.0;
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }

        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vec3 rel = position - uCarPos;
        float lx = abs(dot(rel, uCarRight));
        float ly = rel.y;
        float lz = dot(rel, uCarFwd);

        // Строгая защита салона BMW M4: боке-хлопья пролетают ТОЛЬКО снаружи за стёклами!
        float outX = smoothstep(1.26, 1.66, lx);
        float outY = smoothstep(1.66, 2.12, ly);
        float outZ = max(smoothstep(2.45, 3.05, lz), smoothstep(-2.60, -3.15, lz));
        float outsideCar = clamp(max(max(outX, outY), outZ), 0.0, 1.0);

        float viewDist = max(0.01, -mv.z);
        float nearFade = smoothstep(1.35, 2.25, viewDist) * smoothstep(8.2, 3.2, viewDist);

        vec4 clipPos = projectionMatrix * mv;
        gl_Position = clipPos;
        vec2 ndc = clipPos.xy / max(0.001, clipPos.w);
        float ndcDist = length(ndc);
        // Концентрируем крупные расфокусированные хлопья по краям кадра и у бокового окна (не загораживая центр дороги!)
        float edgeFocus = smoothstep(0.18, 0.60, ndcDist);
        vBlurDir = ndcDist > 0.04 ? (ndc / ndcDist) : vec2(0.86, 0.50);
        vStretch = 1.45 + uSpeedNorm * 2.15 * edgeFocus;

        // Подсветка в луче фар и в цвете ближайших фонарей (янтарные под ДНаТ, серебристые под LED!)
        float inFront = smoothstep(1.2, 4.2, lz) * smoothstep(14.0, 2.0, lz);
        float beamLit = inFront * smoothstep(5.5, 1.0, lx) * uNightFactor * uHeadlights;
        float l0 = smoothstep(32.0, 3.0, length(position - uLampPos0)) * uLampPower;
        float l1 = smoothstep(32.0, 3.0, length(position - uLampPos1)) * uLampPower;
        float lampMax = max(l0, l1);
        vec3 nearLampCol = l0 >= l1 ? uLampCol0 : uLampCol1;
        float litAmt = clamp(beamLit * 1.0 + lampMax * 1.25, 0.0, 1.25);
        vTint = mix(vec3(0.75, 0.82, 0.92), mix(vec3(1.0, 0.97, 0.92), nearLampCol, clamp(lampMax * 1.3, 0.0, 0.95)), clamp(litAmt, 0.0, 1.0));

        float nightVis = mix(0.72, 0.44 + litAmt * 0.78, uNightFactor);
        vAlpha = outsideCar * nearFade * edgeFocus * densityVis * speedVis * nightVis * 0.74;

        // Крупные расфокусированные овалы (масштабируются под 1080p и 3440×1440!)
        float basePx = (145.0 * aSeed.x * uViewportScale) / viewDist;
        gl_PointSize = vAlpha > 0.01 ? clamp(basePx, 12.0 * uViewportScale, 68.0 * uViewportScale) : 0.0;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      varying float vAlpha;
      varying vec3 vTint;
      varying vec2 vBlurDir;
      varying float vStretch;
      void main() {
        if (vAlpha < 0.01) discard;
        vec2 uv = gl_PointCoord - 0.5;
        vec2 dir = normalize(vec2(vBlurDir.x, -vBlurDir.y));
        vec2 perp = vec2(-dir.y, dir.x);
        // Вытянутый мягкий расфокусированный овал с motion blur вдоль траектории пролёта мимо окна!
        vec2 rUv = vec2(dot(uv, dir), dot(uv, perp) * vStretch);
        float d = length(rUv) * 2.0;
        float softBokeh = pow(smoothstep(1.0, 0.06, d), 1.35);
        if (softBokeh < 0.015) discard;
        gl_FragColor = vec4(uColor * vTint, softBokeh * vAlpha);
      }
    `,
  });
  const nearBokehPoints = new THREE.Points(bokehGeo, bokehMat);
  nearBokehPoints.frustumCulled = false;
  nearBokehPoints.renderOrder = 3;
  root.add(nearBokehPoints);

  // === 9B. ОБЪЁМНАЯ 3D-ПОЗЁМКА: 3800 МЕЛКИХ ЧАСТИЦ ЛЕТЯЩЕЙ СНЕЖНОЙ ПЫЛИ ВДОЛЬ ДОРОГИ (1.2..5.5 PX, БЕЗ БЕЛЫХ ШАРОВ!) ===
  const driftCount = 3800;
  const driftPos = new Float32Array(driftCount * 3);
  const driftMeta = new Float32Array(driftCount * 3); // x = высота над дорогой (0.04..0.75), y = фаза, z = размер/скорость
  const driftBox = { x: 34, z: 44 };
  for (let i = 0; i < driftCount; i++) {
    driftPos[i * 3] = (Math.random() - 0.5) * driftBox.x;
    driftPos[i * 3 + 1] = 0.15;
    driftPos[i * 3 + 2] = (Math.random() - 0.5) * driftBox.z;
    // Большая часть снежной пыли несётся совсем низко у дороги (4..38 см), часть закручивается до 75 см
    const hBias = Math.pow(Math.random(), 2.1);
    driftMeta[i * 3] = 0.04 + hBias * 0.72;
    driftMeta[i * 3 + 1] = Math.random() * Math.PI * 2;
    driftMeta[i * 3 + 2] = 0.65 + Math.random() * 0.85;
  }
  const driftGeo = new THREE.BufferGeometry();
  driftGeo.setAttribute('position', new THREE.BufferAttribute(driftPos, 3));
  driftGeo.setAttribute('aSize', new THREE.BufferAttribute(driftMeta, 3));
  const driftStreakTex = createSnowDriftStreakTexture();
  const driftMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uMap: { value: driftStreakTex },
      uColor: { value: new THREE.Color(0xf0f6ff) },
      uOpacity: { value: 0.42 },
      uCarPos: { value: new THREE.Vector3() },
      uCarFwd: { value: new THREE.Vector3(0, 0, 1) },
      uCarRight: { value: new THREE.Vector3(-1, 0, 0) },
      uFogColor: { value: fog.color.clone() },
      uFogDensity: { value: fog.density },
      uNightFactor: { value: 0.0 },
      uHeadlights: { value: 1.0 },
    },
    vertexShader: `
      attribute vec3 aSize;
      uniform vec3 uCarPos;
      uniform vec3 uCarFwd;
      uniform vec3 uCarRight;
      uniform float uFogDensity;
      uniform float uNightFactor;
      uniform float uHeadlights;
      varying float vAlpha;
      varying float vFogFactor;
      varying float vBeamGlow;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vec3 rel = position - uCarPos;
        float lx = abs(dot(rel, uCarRight));
        float ly = rel.y;
        float lz = dot(rel, uCarFwd);

        // Защита салона и зеркал от пролёта пыли внутрь машины
        float outX = smoothstep(1.25, 1.72, lx);
        float outY = smoothstep(1.52, 1.98, ly);
        float outZ = max(smoothstep(2.40, 3.05, lz), smoothstep(-2.55, -3.20, lz));
        float outsideCar = clamp(max(max(outX, outY), outZ), 0.0, 1.0);

        float viewDist = max(0.01, -mv.z);
        float nearCam = smoothstep(1.45, 3.1, viewDist);
        float lowWeight = mix(1.0, 0.42, clamp(aSize.x / 0.76, 0.0, 1.0));
        vAlpha = outsideCar * nearCam * lowWeight;

        // Ночная подсветка летящей пыли позёмки в конусе фар BMW!
        float inFront = smoothstep(1.6, 5.0, lz) * smoothstep(34.0, 5.5, lz);
        float beamCone = smoothstep(max(2.4, lz * 0.42), 0.4, lx);
        vBeamGlow = inFront * beamCone * uNightFactor * uHeadlights;

        vFogFactor = 1.0 - exp(-uFogDensity * uFogDensity * viewDist * viewDist);

        gl_Position = projectionMatrix * mv;
        // Мелкие вытянутые пылинки позёмки (1.4..5.8 px — чистая снежная пыль, ZERO огромных шаров!)
        gl_PointSize = vAlpha > 0.01 ? clamp((34.0 * aSize.z) / viewDist, 1.4, 5.8) : 0.0;
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform vec3 uFogColor;
      uniform float uNightFactor;
      varying float vAlpha;
      varying float vFogFactor;
      varying float vBeamGlow;
      void main() {
        if (vAlpha < 0.01) discard;
        vec4 tex = texture2D(uMap, gl_PointCoord);
        float nightVis = mix(1.0, 0.24 + vBeamGlow * 0.95, uNightFactor);
        float a = tex.a * (uOpacity * nightVis + vBeamGlow * 0.36) * vAlpha;
        if (a < 0.01) discard;
        vec3 litCol = mix(uColor, vec3(1.0, 0.95, 0.86), clamp(vBeamGlow * 0.88, 0.0, 0.88));
        vec3 col = mix(litCol, uFogColor, clamp(vFogFactor * 0.78 * (1.0 - vBeamGlow * 0.45), 0.0, 0.88));
        gl_FragColor = vec4(col, a);
      }
    `,
  });
  const driftingSnowPoints = new THREE.Points(driftGeo, driftMat);
  driftingSnowPoints.frustumCulled = false;
  driftingSnowPoints.renderOrder = 2;
  root.add(driftingSnowPoints);

  // === 9C. ОБЪЁМНАЯ 3D-ЗАВЕСА ОБЛАКА СНЕЖНОЙ ПЫЛИ НАД ДОРОГОЙ (10 НЕПОДВИЖНЫХ ПО СЕТКЕ ТРАССЫ СРЕЗОВ — НОЛЬ МЕЛЬТЕШЕНИЯ НА СКОРОСТИ!) ===
  const sliceCount = 10;
  const sliceSpacingM = 6.2; // Фиксированный мировой шаг 6.2 м вдоль трассы — срезы НЕ скользят сквозь 3D-шум на скорости!
  const volumeUniforms = {
    uWindOffset: { value: new THREE.Vector3() },
    uBlizzard: { value: 0.75 },
    uGust: { value: 0.60 },
    uColor: { value: new THREE.Color(0xe6effa) },
    uFogColor: { value: fog.color.clone() },
    uFogDensity: { value: fog.density },
    uNightFactor: { value: 0.0 },
    uHeadlights: { value: 1.0 },
    uCarPos: { value: new THREE.Vector3() },
    uCarFwd: { value: new THREE.Vector3(0, 0, 1) },
    uCarRight: { value: new THREE.Vector3(-1, 0, 0) },
    uLampPos0: { value: new THREE.Vector3(0, -100, 0) },
    uLampPos1: { value: new THREE.Vector3(0, -100, 0) },
    uLampPos2: { value: new THREE.Vector3(0, -100, 0) },
    uLampCol0: { value: new THREE.Color(0xffa84c) },
    uLampCol1: { value: new THREE.Color(0xd8ecff) },
    uLampCol2: { value: new THREE.Color(0xffa84c) },
    uLampPower: { value: 0.0 },
  };

  const volumeSliceGeo = new THREE.PlaneGeometry(30.0, 5.4);
  const volumeSliceMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: volumeUniforms,
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWPos;
      varying float vViewDist;
      varying float vFacing;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWPos = wp.xyz;
        vec4 mv = viewMatrix * wp;
        vViewDist = max(0.01, -mv.z);
        vec3 vNorm = normalize(normalMatrix * normal);
        vec3 vDir = normalize(-mv.xyz);
        vFacing = abs(dot(vNorm, vDir));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uWindOffset;
      uniform float uBlizzard;
      uniform float uGust;
      uniform vec3 uColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uNightFactor;
      uniform float uHeadlights;
      uniform vec3 uCarPos;
      uniform vec3 uCarFwd;
      uniform vec3 uCarRight;
      uniform vec3 uLampPos0;
      uniform vec3 uLampPos1;
      uniform vec3 uLampPos2;
      uniform vec3 uLampCol0;
      uniform vec3 uLampCol1;
      uniform vec3 uLampCol2;
      uniform float uLampPower;
      varying vec2 vUv;
      varying vec3 vWPos;
      varying float vViewDist;
      varying float vFacing;

      float h31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      float noise3(vec3 p) {
        vec3 i = floor(p);
        vec3 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float n000 = h31(i + vec3(0.0, 0.0, 0.0));
        float n100 = h31(i + vec3(1.0, 0.0, 0.0));
        float n010 = h31(i + vec3(0.0, 1.0, 0.0));
        float n110 = h31(i + vec3(1.0, 1.0, 0.0));
        float n001 = h31(i + vec3(0.0, 0.0, 1.0));
        float n101 = h31(i + vec3(1.0, 0.0, 1.0));
        float n011 = h31(i + vec3(0.0, 1.0, 1.0));
        float n111 = h31(i + vec3(1.0, 1.0, 1.0));
        float nx00 = mix(n000, n100, f.x);
        float nx10 = mix(n010, n110, f.x);
        float nx01 = mix(n001, n101, f.x);
        float nx11 = mix(n011, n111, f.x);
        return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
      }

      float fbmDust(vec3 p) {
        float v = 0.0;
        v += 0.54 * noise3(p);
        v += 0.30 * noise3(p * 2.05 + vec3(11.3, 4.7, 7.1));
        v += 0.16 * noise3(p * 4.2 + vec3(3.1, 17.9, 2.3));
        return v;
      }

      void main() {
        if (uBlizzard < 0.04) discard;

        // Вертикальный профиль облака снежной пыли НАД дорогой:
        // плавно растворяется перед капотом (4.2..11 м) и в тумане вдали (62..26 м) — срезы абсолютно незаметны!
        float edgeX = smoothstep(0.0, 0.24, vUv.x) * smoothstep(1.0, 0.76, vUv.x);
        float botFade = smoothstep(0.0, 0.10, vUv.y);
        float topFade = pow(smoothstep(1.0, 0.18, vUv.y), 1.45);
        float faceFade = smoothstep(0.14, 0.55, vFacing);
        float nearFade = smoothstep(4.2, 11.0, vViewDist);
        float farFade = smoothstep(64.0, 26.0, vViewDist);
        float envelope = edgeX * botFade * topFade * faceFade * nearFade * farFade;
        if (envelope < 0.008) discard;

        // Единый ПЛАВНЫЙ МИРОВОЙ 3D-поток снежной пыли (использует интегрированный мировой uWindOffset — не зависит от руля!)
        vec3 pWorld = vWPos - uWindOffset;
        vec3 q = vec3(pWorld.x * 0.15, pWorld.y * 0.48, pWorld.z * 0.15);
        float cloud = fbmDust(q);
        float gustWave = noise3(vec3(pWorld.x * 0.052, pWorld.y * 0.09, pWorld.z * 0.052));
        float stormBoost = uBlizzard * uBlizzard;
        float density = smoothstep(0.36 - stormBoost * 0.09, 0.78 - stormBoost * 0.06, cloud) * smoothstep(0.22 - stormBoost * 0.08, 0.76, gustWave);
        if (density < 0.01) discard;

        // 3D-подсветка облака снежной пыли в луче двух фар BMW и под 3 ближайшими фонарями!
        vec3 rel = vWPos - uCarPos;
        float lx = abs(dot(rel, uCarRight));
        float ly = rel.y;
        float lz = dot(rel, uCarFwd);
        float inFront = smoothstep(2.5, 7.5, lz) * smoothstep(46.0, 9.0, lz);
        float beamCone = smoothstep(max(2.8, lz * 0.44), 0.35, lx) * smoothstep(3.8, 0.7, abs(ly - 1.0));
        float beamGlow = inFront * beamCone * uNightFactor * uHeadlights;

        float l0 = smoothstep(23.0, 2.5, length(vWPos - uLampPos0)) * uLampPower;
        float l1 = smoothstep(23.0, 2.5, length(vWPos - uLampPos1)) * uLampPower;
        float l2 = smoothstep(23.0, 2.5, length(vWPos - uLampPos2)) * uLampPower;
        float lampGlow = clamp(max(max(l0, l1), l2), 0.0, 1.0);
        vec3 lampTintSum = (uLampCol0 * l0 + uLampCol1 * l1 + uLampCol2 * l2) / max(0.001, l0 + l1 + l2);

        float nightLit = clamp(beamGlow * 1.15 + lampGlow * 1.05, 0.0, 1.35);
        float nightAlphaMul = mix(1.0, 0.20 + stormBoost * 0.14 + nightLit * 0.98, uNightFactor);

        // Нелинейное усиление к 100% («Шторм!»): на 75% — выразительная пурга, на 100% — мощнейший буран!
        float sliceStrength = mix(0.16, 0.31, stormBoost);
        float alpha = envelope * density * uBlizzard * (0.48 + uGust * 0.62) * sliceStrength * nightAlphaMul;
        if (alpha < 0.004) discard;

        vec3 dayCol = mix(uColor, uFogColor, 0.24);
        vec3 litTarget = mix(vec3(0.95, 0.96, 0.99), lampTintSum, clamp(lampGlow * 1.15, 0.0, 0.95));
        vec3 nightCol = mix(vec3(0.08, 0.11, 0.17), litTarget, clamp(nightLit, 0.0, 1.0));
        vec3 col = mix(dayCol, nightCol, uNightFactor);
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vViewDist * vViewDist);
        col = mix(col, uFogColor, clamp(fogFactor * 0.72 * (1.0 - nightLit * 0.42), 0.0, 0.84));
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.54));
      }
    `,
  });

  const blizzardVolumeGroup = new THREE.Group();
  const volumeSlices: THREE.Mesh[] = [];
  for (let i = 0; i < sliceCount; i++) {
    const m = new THREE.Mesh(volumeSliceGeo, volumeSliceMat);
    m.frustumCulled = false;
    m.renderOrder = 2;
    blizzardVolumeGroup.add(m);
    volumeSlices.push(m);
  }
  root.add(blizzardVolumeGroup);

  // Осенний дождь и 1650 физических жёлтых кленовых листьев (создаются только для осенней трассы!)
  let autumnRain: AutumnRainSystem | null = null;
  let autumnLeaves: AutumnLeavesSystem | null = null;
  if (isAutumn) {
    snowPoints.visible = false;
    nearBokehPoints.visible = false;
    driftingSnowPoints.visible = false;
    blizzardVolumeGroup.visible = false;
    autumnRain = createAutumnRainSystem();
    root.add(autumnRain.mesh);
    if (!isCoastal) {
      const tunnelCircles: Array<{ x: number; z: number; rSq: number }> = [];
      for (const f of track.features) {
        if (f.kind !== 'tunnel') continue;
        for (let ts = f.sStart - 2; ts <= f.sEnd + 2; ts += 10) {
          const spT = track.sampleAtS(Math.max(0, Math.min(track.totalLength, ts)));
          tunnelCircles.push({ x: spT.pos.x, z: spT.pos.z, rSq: 11.5 * 11.5 });
        }
      }
      const isInsideTunnelXZ = (x: number, z: number): boolean => {
        for (let ti = 0; ti < tunnelCircles.length; ti++) {
          const tc = tunnelCircles[ti];
          const dx = x - tc.x;
          const dz = z - tc.z;
          if (dx * dx + dz * dz < tc.rSq) return true;
        }
        return false;
      };
      autumnLeaves = createAutumnLeavesSystem(track, tunnelCircles.length > 0 ? isInsideTunnelXZ : undefined);
      root.add(autumnLeaves.mesh);
    }
  }
  const lampPosZero = new THREE.Vector3(0, -100, 0);
  const lampColZero = new THREE.Color(0xff9a34);

  let volumeTrackHint = 0;
  const worldWindOffset = new THREE.Vector3();
  const worldWindDir = new THREE.Vector3(0.93, 0.0, -0.37).normalize(); // Стабильный мировой северный ветер!

  let snowTime = 0;
  let windGust = 0.55;
  let baseFogDensity = fog.density;
  let nightFactor = 0;
  let lampBoost = 0.0;

  // 4 мягких направленных СТРОГО ВНИЗ прожектора SpotLight (максимально размытые края penumbra 1.0 — нежное освещение дороги без пересветов!)
  const pooledLampSpots: THREE.SpotLight[] = [];
  for (let i = 0; i < 4; i++) {
    const sl = new THREE.SpotLight(0xffebd2, 0, 36, Math.PI * 0.56, 1.0, 1.38);
    sl.position.set(0, -100, 0);
    sl.target.position.set(0, -108, 0);
    root.add(sl);
    root.add(sl.target);
    pooledLampSpots.push(sl);
  }

  // Ключевые точки атмосферы 24-часового цикла: фонари СТРОГО ВЫКЛЮЧЕНЫ утром и днём, загораются только в сумерках и ночью!
  interface TodKeyframe {
    h: number;
    sunAzDeg: number; // азимут светила (+90 = слева +X, 0 = спереди +Z, -90 = справа -X)
    sunElDeg: number; // высота светила над горизонтом в градусах
    sunCol: number;
    sunInt: number;
    hemiSky: number;
    hemiGnd: number;
    hemiInt: number;
    fog: number;
    midSky: number;
    zenith: number;
    cloud: number;
    sunDisc: number;
    sunGlow: number;
    envInt: number;
    night: number;
    lampInt: number;
    lampSpriteMul: number;
    snowTint: number;
  }

  const TOD_KEYS_WINTER: TodKeyframe[] = [
    {
      h: 0.0, sunAzDeg: 35, sunElDeg: 34, sunCol: 0x425d8a, sunInt: 0.11,
      hemiSky: 0x070c16, hemiGnd: 0x010205, hemiInt: 0.042,
      fog: 0x04070d, midSky: 0x02040a, zenith: 0x010204, cloud: 0x050912,
      sunDisc: 0x7b98c4, sunGlow: 0.10, envInt: 0.036, night: 1.0,
      lampInt: 82, lampSpriteMul: 0.96, snowTint: 0x5c687c,
    },
    {
      h: 5.2, sunAzDeg: -58, sunElDeg: 5, sunCol: 0x7388b8, sunInt: 0.42,
      hemiSky: 0x1a263e, hemiGnd: 0x070a12, hemiInt: 0.13,
      fog: 0x121926, midSky: 0x10182a, zenith: 0x050812, cloud: 0x1e283c,
      sunDisc: 0xffaa80, sunGlow: 0.42, envInt: 0.16, night: 0.82,
      lampInt: 54, lampSpriteMul: 0.78, snowTint: 0x8a98b0,
    },
    {
      h: 6.5, sunAzDeg: -52, sunElDeg: 11, sunCol: 0xff9d66, sunInt: 3.15,
      hemiSky: 0x9e8ba8, hemiGnd: 0x282330, hemiInt: 0.30,
      fog: 0xc9a398, midSky: 0x8a87a4, zenith: 0x3b4d70, cloud: 0xf2bfa8,
      sunDisc: 0xffc896, sunGlow: 1.45, envInt: 0.62, night: 0.28,
      lampInt: 0, lampSpriteMul: 0.0, snowTint: 0xffe4d6,
    },
    {
      h: 9.0, sunAzDeg: -26, sunElDeg: 21, sunCol: 0xffdfba, sunInt: 4.35,
      hemiSky: 0x7ba0cc, hemiGnd: 0x1b2738, hemiInt: 0.25,
      fog: 0xc7d2de, midSky: 0x99b1ca, zenith: 0x5c799c, cloud: 0xe6edf4,
      sunDisc: 0xffeed2, sunGlow: 1.05, envInt: 0.85, night: 0.05,
      lampInt: 0, lampSpriteMul: 0.0, snowTint: 0xfff8f0,
    },
    {
      h: 13.0, sunAzDeg: 49, sunElDeg: 26, sunCol: 0xffe4bc, sunInt: 4.75,
      hemiSky: 0x6f96c4, hemiGnd: 0x172230, hemiInt: 0.24,
      fog: 0xc2d0de, midSky: 0x9fb3c7, zenith: 0x6e87a1, cloud: 0xdce6f0,
      sunDisc: 0xfff1d6, sunGlow: 1.0, envInt: 0.96, night: 0.0,
      lampInt: 0, lampSpriteMul: 0.0, snowTint: 0xffffff,
    },
    {
      h: 16.8, sunAzDeg: 58, sunElDeg: 10, sunCol: 0xff823e, sunInt: 3.45,
      hemiSky: 0x8e7286, hemiGnd: 0x241d29, hemiInt: 0.29,
      fog: 0xc7896a, midSky: 0x7a6580, zenith: 0x2c3656, cloud: 0xf0a67c,
      sunDisc: 0xffae66, sunGlow: 1.65, envInt: 0.56, night: 0.34,
      lampInt: 0, lampSpriteMul: 0.0, snowTint: 0xffd7be,
    },
    {
      h: 18.8, sunAzDeg: 64, sunElDeg: 6, sunCol: 0x826ca8, sunInt: 0.48,
      hemiSky: 0x1c2842, hemiGnd: 0x080b14, hemiInt: 0.13,
      fog: 0x141b2c, midSky: 0x10182b, zenith: 0x050814, cloud: 0x202a42,
      sunDisc: 0xd88868, sunGlow: 0.44, envInt: 0.15, night: 0.82,
      lampInt: 56, lampSpriteMul: 0.80, snowTint: 0x8896b0,
    },
    {
      h: 21.0, sunAzDeg: 42, sunElDeg: 28, sunCol: 0x45608e, sunInt: 0.14,
      hemiSky: 0x080e1a, hemiGnd: 0x020306, hemiInt: 0.048,
      fog: 0x05080f, midSky: 0x03050c, zenith: 0x010205, cloud: 0x060a14,
      sunDisc: 0x7b98c4, sunGlow: 0.12, envInt: 0.042, night: 0.98,
      lampInt: 78, lampSpriteMul: 0.94, snowTint: 0x606c80,
    },
    {
      h: 24.0, sunAzDeg: 35, sunElDeg: 34, sunCol: 0x425d8a, sunInt: 0.11,
      hemiSky: 0x070c16, hemiGnd: 0x010205, hemiInt: 0.042,
      fog: 0x04070d, midSky: 0x02040a, zenith: 0x010204, cloud: 0x050912,
      sunDisc: 0x7b98c4, sunGlow: 0.10, envInt: 0.036, night: 1.0,
      lampInt: 82, lampSpriteMul: 0.96, snowTint: 0x5c687c,
    },
  ];

  // Осенняя дождливая палитра неба, тумана и света (тёпло-золотистый рассвет, серебристо-дождливый день, огненный закат, глубокая мокрая ночь!)
  const TOD_KEYS_AUTUMN: TodKeyframe[] = [
    {
      h: 0.0, sunAzDeg: 35, sunElDeg: 34, sunCol: 0x455a78, sunInt: 0.12,
      hemiSky: 0x080c14, hemiGnd: 0x030305, hemiInt: 0.052,
      fog: 0x05070b, midSky: 0x03050a, zenith: 0x010204, cloud: 0x060810,
      sunDisc: 0x7a90b0, sunGlow: 0.08, envInt: 0.045, night: 1.0,
      lampInt: 88, lampSpriteMul: 0.96, snowTint: 0x626c78,
    },
    {
      h: 5.2, sunAzDeg: -58, sunElDeg: 5, sunCol: 0x7e7898, sunInt: 0.44,
      hemiSky: 0x1e2536, hemiGnd: 0x0d0a09, hemiInt: 0.15,
      fog: 0x161922, midSky: 0x121824, zenith: 0x070a12, cloud: 0x242834,
      sunDisc: 0xffa470, sunGlow: 0.42, envInt: 0.18, night: 0.82,
      lampInt: 58, lampSpriteMul: 0.78, snowTint: 0x90949c,
    },
    {
      h: 6.5, sunAzDeg: -52, sunElDeg: 12, sunCol: 0xffa86a, sunInt: 3.15,
      hemiSky: 0x9fa3aa, hemiGnd: 0x3b2c20, hemiInt: 0.48,
      fog: 0xae9c90, midSky: 0x868894, zenith: 0x4a5568, cloud: 0xdcc0ae,
      sunDisc: 0xffc88c, sunGlow: 1.25, envInt: 0.76, night: 0.28,
      lampInt: 0, lampSpriteMul: 0.0, snowTint: 0xeadcd2,
    },
    {
      h: 9.0, sunAzDeg: -26, sunElDeg: 22, sunCol: 0xffdfb8, sunInt: 3.75,
      hemiSky: 0x9aa8b4, hemiGnd: 0x3c2e20, hemiInt: 0.56,
      fog: 0x9ba7ae, midSky: 0x81909c, zenith: 0x566878, cloud: 0xc8d2d8,
      sunDisc: 0xffe8c6, sunGlow: 0.85, envInt: 0.88, night: 0.05,
      lampInt: 0, lampSpriteMul: 0.0, snowTint: 0xe6ecee,
    },
    {
      h: 13.0, sunAzDeg: 49, sunElDeg: 27, sunCol: 0xffe4c4, sunInt: 3.95,
      hemiSky: 0x95a5b2, hemiGnd: 0x3d2e1e, hemiInt: 0.58,
      fog: 0x94a2aa, midSky: 0x7b8c98, zenith: 0x526575, cloud: 0xc2ccd4,
      sunDisc: 0xffedd4, sunGlow: 0.75, envInt: 0.94, night: 0.0,
      lampInt: 0, lampSpriteMul: 0.0, snowTint: 0xe8eef0,
    },
    {
      h: 16.8, sunAzDeg: 58, sunElDeg: 10, sunCol: 0xff7e36, sunInt: 3.35,
      hemiSky: 0x8e726a, hemiGnd: 0x382218, hemiInt: 0.44,
      fog: 0xb68266, midSky: 0x765e68, zenith: 0x32384c, cloud: 0xdf9c72,
      sunDisc: 0xffa658, sunGlow: 1.55, envInt: 0.64, night: 0.34,
      lampInt: 0, lampSpriteMul: 0.0, snowTint: 0xf0ccb4,
    },
    {
      h: 18.8, sunAzDeg: 64, sunElDeg: 6, sunCol: 0x806a94, sunInt: 0.48,
      hemiSky: 0x1d2638, hemiGnd: 0x0d0908, hemiInt: 0.16,
      fog: 0x151a26, midSky: 0x111724, zenith: 0x060912, cloud: 0x222838,
      sunDisc: 0xd48464, sunGlow: 0.42, envInt: 0.18, night: 0.82,
      lampInt: 60, lampSpriteMul: 0.80, snowTint: 0x8690a0,
    },
    {
      h: 21.0, sunAzDeg: 42, sunElDeg: 28, sunCol: 0x455a78, sunInt: 0.14,
      hemiSky: 0x090d16, hemiGnd: 0x030305, hemiInt: 0.058,
      fog: 0x06080d, midSky: 0x03050a, zenith: 0x010205, cloud: 0x070a12,
      sunDisc: 0x7a90b0, sunGlow: 0.10, envInt: 0.048, night: 0.98,
      lampInt: 84, lampSpriteMul: 0.94, snowTint: 0x626c78,
    },
    {
      h: 24.0, sunAzDeg: 35, sunElDeg: 34, sunCol: 0x455a78, sunInt: 0.12,
      hemiSky: 0x080c14, hemiGnd: 0x030305, hemiInt: 0.052,
      fog: 0x05070b, midSky: 0x03050a, zenith: 0x010204, cloud: 0x060810,
      sunDisc: 0x7a90b0, sunGlow: 0.08, envInt: 0.045, night: 1.0,
      lampInt: 88, lampSpriteMul: 0.96, snowTint: 0x626c78,
    },
  ];

  const TOD_KEYS = isAutumn ? TOD_KEYS_AUTUMN : TOD_KEYS_WINTER;

  const cA = new THREE.Color();
  const cB = new THREE.Color();
  const lerpCol = (hexA: number, hexB: number, t: number, out: THREE.Color) => {
    cA.setHex(hexA);
    cB.setHex(hexB);
    return out.copy(cA).lerp(cB, t);
  };

  let currentLampIntensity = 0;

  const applyTimeOfDay = (rawHour: number) => {
    const h = ((rawHour % 24) + 24) % 24;
    let k0 = TOD_KEYS[0];
    let k1 = TOD_KEYS[TOD_KEYS.length - 1];
    for (let i = 0; i < TOD_KEYS.length - 1; i++) {
      if (h >= TOD_KEYS[i].h && h <= TOD_KEYS[i + 1].h) {
        k0 = TOD_KEYS[i];
        k1 = TOD_KEYS[i + 1];
        break;
      }
    }
    const span = Math.max(0.001, k1.h - k0.h);
    const tLin = THREE.MathUtils.clamp((h - k0.h) / span, 0, 1);
    const t = tLin * tLin * (3 - 2 * tLin);

    const azRad = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(k0.sunAzDeg, k1.sunAzDeg, t));
    const elRad = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(k0.sunElDeg, k1.sunElDeg, t));
    const cosEl = Math.cos(elRad);
    sunDir.set(Math.sin(azRad) * cosEl, Math.sin(elRad), Math.cos(azRad) * cosEl).normalize();

    lerpCol(k0.sunCol, k1.sunCol, t, sunLight.color);
    sunLight.intensity = THREE.MathUtils.lerp(k0.sunInt, k1.sunInt, t);

    lerpCol(k0.hemiSky, k1.hemiSky, t, hemi.color);
    lerpCol(k0.hemiGnd, k1.hemiGnd, t, hemi.groundColor);
    hemi.intensity = THREE.MathUtils.lerp(k0.hemiInt, k1.hemiInt, t);

    lerpCol(k0.fog, k1.fog, t, fog.color);
    if (scene.background instanceof THREE.Color) {
      scene.background.copy(fog.color);
    }

    const skyMat = skyMesh.material as THREE.ShaderMaterial;
    skyMat.uniforms.uHorizon.value.copy(fog.color);
    lerpCol(k0.midSky, k1.midSky, t, skyMat.uniforms.uMidSky.value);
    lerpCol(k0.zenith, k1.zenith, t, skyMat.uniforms.uZenith.value);
    lerpCol(k0.cloud, k1.cloud, t, skyMat.uniforms.uCloudCol.value);
    skyMat.uniforms.uSunDir.value.copy(sunDir);
    lerpCol(k0.sunDisc, k1.sunDisc, t, skyMat.uniforms.uSunCol.value);
    skyMat.uniforms.uSunGlow.value = THREE.MathUtils.lerp(k0.sunGlow, k1.sunGlow, t);

    nightFactor = THREE.MathUtils.lerp(k0.night, k1.night, t);
    skyMat.uniforms.uNightFactor.value = nightFactor;
    // Глубокой ночью луна почти не даёт теней — отключаем солнечную shadow map ради высокого FPS с динамическими тенями от фар!
    sunLight.castShadow = nightFactor < 0.88;

    scene.environmentIntensity = THREE.MathUtils.lerp(k0.envInt, k1.envInt, t);
    currentLampIntensity = THREE.MathUtils.lerp(k0.lampInt, k1.lampInt, t);
    lampBoost = THREE.MathUtils.lerp(k0.lampSpriteMul, k1.lampSpriteMul, t);
    // Включаем линзы плафонов ТОЛЬКО в сумерках и ночью (днём/утром строго 0!)
    const lampsOnNow = lampBoost > 0.02;
    lampLensMat.emissiveIntensity = lampsOnNow ? lampBoost * 1.95 : 0.0;
    lerpCol(k0.snowTint, k1.snowTint, t, snowPointsMat.uniforms.uColor.value);
    snowPointsMat.uniforms.uFogColor.value.copy(fog.color);
    snowPointsMat.uniforms.uFogDensity.value = fog.density;
    snowPointsMat.uniforms.uNightFactor.value = nightFactor;
    driftMat.uniforms.uColor.value.copy(snowPointsMat.uniforms.uColor.value);
    driftMat.uniforms.uFogColor.value.copy(fog.color);
    driftMat.uniforms.uFogDensity.value = fog.density;
    driftMat.uniforms.uNightFactor.value = nightFactor;
    volumeUniforms.uColor.value.copy(snowPointsMat.uniforms.uColor.value);
    volumeUniforms.uFogColor.value.copy(fog.color);
    volumeUniforms.uFogDensity.value = fog.density;
    volumeUniforms.uNightFactor.value = nightFactor;
  };

  applyTimeOfDay(13.0);

  let lastEnvFactors: MountainEnvFactors = {
    tunnelFactor: 0,
    bridgeFactor: 0,
    waterfallProximity: 0,
    tunnelLampLight: 0,
  };
  let worldProjHint = 0;

  return {
    root,
    fog,
    skyMesh,
    sunLight,
    setTimeOfDay: applyTimeOfDay,
    getSunDir: () => sunDir.clone(),
    getNightFactor: () => nightFactor,
    getWindGust: () => windGust,
    getEnvironmentFactors: () => lastEnvFactors,
    getLampLightAt(pos: THREE.Vector3) {
      let best = lastEnvFactors.tunnelLampLight;
      if (lampBoost <= 0.02 || currentLampIntensity <= 0.5) return best;
      for (let k = 0; k < pooledLampSpots.length; k++) {
        const sl = pooledLampSpots[k];
        if (sl.intensity <= 0.5) continue;
        const dx = pos.x - sl.position.x;
        const dz = pos.z - sl.position.z;
        const dHoriz = Math.hypot(dx, dz);
        // Плавная широкая волна света фонаря на лобовом, каплях и разводах дворников (до 36 м — красиво ловит янтарь ещё на подъезде!)
        const atten = THREE.MathUtils.clamp(1.0 - dHoriz / 36.0, 0, 1);
        const lit = Math.pow(atten, 1.55) * Math.min(1, lampBoost);
        if (lit > best) best = lit;
      }
      return best;
    },
    getLampColorAt(pos: THREE.Vector3, out = new THREE.Color(0xfff0dc)) {
      let bestLit = 0;
      out.setHex(0xfff0dc);
      if (lastEnvFactors.tunnelLampLight > 0.05) {
        bestLit = lastEnvFactors.tunnelLampLight;
        out.setHex(0xffad4e);
      }
      if (lampBoost <= 0.02 || currentLampIntensity <= 0.5) {
        return out;
      }
      for (let k = 0; k < pooledLampSpots.length; k++) {
        const sl = pooledLampSpots[k];
        if (sl.intensity <= 0.5) continue;
        const dHoriz = Math.hypot(pos.x - sl.position.x, pos.z - sl.position.z);
        const atten = THREE.MathUtils.clamp(1.0 - dHoriz / 38.0, 0, 1);
        const lit = atten * atten;
        if (lit > bestLit) {
          bestLit = lit;
          out.copy(sl.color);
        }
      }
      return out;
    },
    setShadowFocus(cockpitMode: boolean) {
      const h = cockpitMode ? 22 : 30;
      sunLight.shadow.camera.left = -h;
      sunLight.shadow.camera.right = h;
      sunLight.shadow.camera.top = h;
      sunLight.shadow.camera.bottom = -h;
      sunLight.shadow.camera.updateProjectionMatrix();
    },
    update(
      carPos: THREE.Vector3,
      carSpeedMs: number,
      dt: number,
      snowIntensity: number,
      carHeading = 0,
      blizzardIntensity = 0.75,
      lightsOn = true,
    ) {
      skyMesh.position.copy(carPos);

      // Скользящая теневая камера солнца/луны (квантование 0.12 м для плавных и чётких теней прямо на торпеде и дороге!)
      const snap = 0.12;
      const cx = Math.round(carPos.x / snap) * snap;
      const cy = Math.round(carPos.y / snap) * snap;
      const cz = Math.round(carPos.z / snap) * snap;
      sunLight.target.position.set(cx, cy, cz);
      sunLight.position.set(
        cx + sunDir.x * 68,
        cy + sunDir.y * 68,
        cz + sunDir.z * 68,
      );
      sunLight.target.updateMatrixWorld();

      // Обновляем уличные фонари (вкл ТОЛЬКО в сумерках/ночью) и перекидываем 4 направленных ВНИЗ SpotLight на ближайшие столбы!
      const lampsActive = lampBoost > 0.02;
      const nearIdxs = [-1, -1, -1, -1];
      const nearDists = [Infinity, Infinity, Infinity, Infinity];

      for (let i = 0; i < lampSprites.length; i++) {
        const item = lampSprites[i];
        if (!lampsActive) {
          item.sprite.visible = false;
          continue;
        }
        const dist = item.basePos.distanceTo(carPos);
        // Дальние фонари красиво пробиваются сквозь густой ночной туман на дистанции до 250 м (как в «−34°»!)
        const fade = Math.exp(-fog.density * dist * 0.54);
        const op = Math.max(0, Math.min(0.94, fade * 0.90 * lampBoost));
        item.sprite.visible = op > 0.010 && dist < 260;
        if (item.sprite.visible) {
          item.mat.uniforms.uOpacity.value = op;
          item.mat.uniforms.uDistNorm.value = THREE.MathUtils.clamp((dist - 24) / 145, 0, 1);
        }

        // Сохраняем 4 ближайших к машине фонаря для направленных вниз SpotLight!
        for (let k = 0; k < 4; k++) {
          if (dist < nearDists[k]) {
            for (let m = 3; m > k; m--) {
              nearDists[m] = nearDists[m - 1];
              nearIdxs[m] = nearIdxs[m - 1];
            }
            nearDists[k] = dist;
            nearIdxs[k] = i;
            break;
          }
        }
      }

      for (let k = 0; k < pooledLampSpots.length; k++) {
        const sl = pooledLampSpots[k];
        const li = nearIdxs[k];
        if (lampsActive && li >= 0 && currentLampIntensity > 0.5) {
          const item = lampSprites[li];
          sl.color.copy(item.spotColor);
          sl.position.set(item.basePos.x, item.basePos.y - 0.08, item.basePos.z);
          // Светит СТРОГО ВНИЗ на участок трассы под фонарём (ноль света вверх!)
          sl.target.position.set(item.basePos.x, item.groundY, item.basePos.z);
          sl.target.updateMatrixWorld();
          sl.intensity = currentLampIntensity;
        } else {
          sl.intensity = 0;
        }
      }

      snowTime += dt;
      // Живые северные порывы ветра и метели (пурга дышит волнами!)
      const rawGust =
        0.46 +
        0.30 * Math.sin(snowTime * 0.44) +
        0.18 * Math.sin(snowTime * 1.13 + 1.4) +
        0.08 * Math.sin(snowTime * 2.45 + 0.5);
      windGust = THREE.MathUtils.clamp(rawGust, 0.14, 1.0);

      // Ночью туман чуть гуще (лес тонет во мгле на 50–65 м, а вдалеке пробиваются огни фонарей — как в «−34°»!),
      // а в шторм (ближе к 100%) снежная мгла (whiteout) ещё сильнее сгущается на порывах!
      const stormCurve = Math.pow(blizzardIntensity, 1.85);
      const nightFogMul = 1.0 + nightFactor * 0.34;
      const coastalAirMul = isCoastal ? (isAutumn ? 0.62 : 0.82) : 1.0;
      const effectiveFog =
        baseFogDensity * nightFogMul * coastalAirMul * (1.0 + blizzardIntensity * 0.18 + stormCurve * (0.52 + windGust * 0.68));
      fog.density = effectiveFog;

      // Обновляем анимированную позёмку (зимой) или влажность осеннего асфальта (на серпантине 0% дождя = сухой!)
      roadDriftUniforms.uDriftTime.value = snowTime;
      roadDriftUniforms.uBlizzard.value = blizzardIntensity;
      roadDriftUniforms.uGust.value = windGust;
      roadDriftUniforms.uRoadWetness.value = isMountain || isCoastal
        ? THREE.MathUtils.clamp(snowIntensity * 1.4, 0, 1)
        : 1.0;

      if (mountainStructures) {
        const pr = track.project(carPos, worldProjHint);
        worldProjHint = pr.index;
        lastEnvFactors = mountainStructures.update(carPos, pr.s, dt, nightFactor);
      } else if (coastalStructures) {
        const pr = track.project(carPos, worldProjHint);
        worldProjHint = pr.index;
        const skyMatNow = skyMesh.material as THREE.ShaderMaterial;
        lastEnvFactors = coastalStructures.update(
          carPos,
          pr.s,
          dt,
          nightFactor,
          fog.color,
          effectiveFog,
          sunDir,
          skyMatNow.uniforms.uHorizon.value,
        );
      }
      const inTunnelHide = lastEnvFactors.tunnelFactor > 0.55;
      const effectivePrecip = snowIntensity * (1.0 - lastEnvFactors.tunnelFactor);

      const fxCar = -Math.sin(carHeading);
      const fzCar = Math.cos(carHeading);
      const rxCar = -Math.cos(carHeading);
      const rzCar = -Math.sin(carHeading);
      const headFlag = lightsOn ? 1.0 : 0.0;

      // Плавное интегрирование единого мирового смещения ветра (на 100% — ураганные порывы до ~24 м/с!)
      const worldWindSpeed = 4.2 + blizzardIntensity * (6.2 + windGust * 6.8) + stormCurve * (5.5 + windGust * 5.2);
      worldWindOffset.addScaledVector(worldWindDir, worldWindSpeed * dt);

      // === ОСЕННЯЯ ПОГОДА: КОСОЙ ДОЖДЬ + 1650 ФИЗИЧЕСКИХ КЛЕНОВЫХ ЛИСТЬЕВ (БЕЗ СНЕГА!) ===
      if (isAutumn) {
        if (autumnRain) {
          const lp0 = lampsActive && nearIdxs[0] >= 0 ? lampSprites[nearIdxs[0]].basePos : lampPosZero;
          const lc0 = lampsActive && nearIdxs[0] >= 0 ? lampSprites[nearIdxs[0]].tintColor : lampColZero;
          const lp1 = lampsActive && nearIdxs[1] >= 0 ? lampSprites[nearIdxs[1]].basePos : lampPosZero;
          const lc1 = lampsActive && nearIdxs[1] >= 0 ? lampSprites[nearIdxs[1]].tintColor : lampColZero;
          autumnRain.update(
            carPos,
            fxCar,
            fzCar,
            rxCar,
            rzCar,
            carSpeedMs,
            effectivePrecip,
            worldWindDir.x,
            worldWindDir.z,
            worldWindSpeed,
            nightFactor,
            lightsOn,
            lampsActive ? lampBoost : 0,
            lp0,
            lc0,
            lp1,
            lc1,
            fog.color,
            effectiveFog,
            dt,
          );
        }
        if (autumnLeaves) {
          autumnLeaves.mesh.visible = lastEnvFactors.tunnelFactor < 0.65;
          autumnLeaves.update(
            carPos,
            fxCar,
            fzCar,
            rxCar,
            rzCar,
            carSpeedMs,
            worldWindDir.x,
            worldWindDir.z,
            blizzardIntensity,
            windGust,
            dt,
          );
        }
        return;
      }

      // 1) Снегопад (на 100% — густые крупные пушистые хлопья + ветер пурги; внутри тоннеля сухо!)
      const activeSnow = Math.max(effectivePrecip, blizzardIntensity * 0.35 * (1.0 - lastEnvFactors.tunnelFactor));
      snowPoints.visible = !inTunnelHide && activeSnow > 0.02;
      if (snowPoints.visible) {
        snowPointsMat.uniforms.uOpacity.value = Math.min(0.95, 0.35 + activeSnow * 0.58);
        snowPointsMat.uniforms.uSnowIntensity.value = activeSnow;
        snowPointsMat.uniforms.uCarPos.value.copy(carPos);
        snowPointsMat.uniforms.uCarFwd.value.set(fxCar, 0, fzCar);
        snowPointsMat.uniforms.uCarRight.value.set(rxCar, 0, rzCar);
        snowPointsMat.uniforms.uFogColor.value.copy(fog.color);
        snowPointsMat.uniforms.uFogDensity.value = effectiveFog;
        snowPointsMat.uniforms.uNightFactor.value = nightFactor;
        snowPointsMat.uniforms.uHeadlights.value = headFlag;
        snowPointsMat.uniforms.uBlizzard.value = blizzardIntensity;
        snowPointsMat.uniforms.uSpeedNorm.value = THREE.MathUtils.clamp((carSpeedMs * 3.6) / 110, 0, 1.35);
        if (lampsActive) {
          snowPointsMat.uniforms.uLampPower.value = lampBoost;
          if (nearIdxs[0] >= 0) {
            const it0 = lampSprites[nearIdxs[0]];
            snowPointsMat.uniforms.uLampPos0.value.copy(it0.basePos);
            snowPointsMat.uniforms.uLampPos0.value.y -= 3.5;
            snowPointsMat.uniforms.uLampCol0.value.copy(it0.tintColor);
          }
          if (nearIdxs[1] >= 0) {
            const it1 = lampSprites[nearIdxs[1]];
            snowPointsMat.uniforms.uLampPos1.value.copy(it1.basePos);
            snowPointsMat.uniforms.uLampPos1.value.y -= 3.5;
            snowPointsMat.uniforms.uLampCol1.value.copy(it1.tintColor);
          }
        } else {
          snowPointsMat.uniforms.uLampPower.value = 0;
        }

        const posAttr = snowGeo.getAttribute('position') as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        const fallSpeed = 2.6 + activeSnow * 2.2 + blizzardIntensity * 1.4;
        const airWindSpd = 1.6 + blizzardIntensity * (7.5 + windGust * 9.5) + stormCurve * (6.5 + windGust * 5.5);
        const windX = worldWindDir.x * airWindSpd;
        const windZ = worldWindDir.z * airWindSpd;

        for (let i = 0; i < snowCount; i++) {
          const swirl = Math.sin(snowTime * 2.1 + i * 0.37) * blizzardIntensity * 1.2;
          let x = arr[i * 3] + (windX + swirl * 0.4) * dt;
          let y = arr[i * 3 + 1] - (fallSpeed - swirl * 0.3) * dt;
          let z = arr[i * 3 + 2] + (windZ + swirl * 0.35) * dt;

          const dx = x - carPos.x;
          if (dx > snowBox.x * 0.5) x -= snowBox.x;
          else if (dx < -snowBox.x * 0.5) x += snowBox.x;

          const dy = y - carPos.y;
          if (dy < -1.5) y += snowBox.y;
          else if (dy > snowBox.y - 1.5) y -= snowBox.y;

          const dz = z - carPos.z;
          if (dz > snowBox.z * 0.5) z -= snowBox.z;
          else if (dz < -snowBox.z * 0.5) z += snowBox.z;

          arr[i * 3] = x;
          arr[i * 3 + 1] = y;
          arr[i * 3 + 2] = z;
        }
        posAttr.needsUpdate = true;
      }

      // 1B) Ближние крупные расфокусированные боке-хлопья снега с motion blur по краям кадра на скорости!
      nearBokehPoints.visible = !inTunnelHide && activeSnow > 0.04 && carSpeedMs > 7.5;
      if (nearBokehPoints.visible) {
        bokehMat.uniforms.uSnowIntensity.value = activeSnow;
        bokehMat.uniforms.uSpeedNorm.value = THREE.MathUtils.clamp((carSpeedMs * 3.6) / 110, 0, 1.4);
        bokehMat.uniforms.uViewportScale.value = Math.max(0.85, (window.innerHeight * (window.devicePixelRatio || 1)) / 900);
        bokehMat.uniforms.uCarPos.value.copy(carPos);
        bokehMat.uniforms.uCarFwd.value.set(fxCar, 0, fzCar);
        bokehMat.uniforms.uCarRight.value.set(rxCar, 0, rzCar);
        bokehMat.uniforms.uNightFactor.value = nightFactor;
        bokehMat.uniforms.uHeadlights.value = headFlag;
        bokehMat.uniforms.uLampPower.value = lampsActive ? lampBoost : 0;
        if (lampsActive) {
          if (nearIdxs[0] >= 0) {
            const it0 = lampSprites[nearIdxs[0]];
            bokehMat.uniforms.uLampPos0.value.copy(it0.basePos);
            bokehMat.uniforms.uLampPos0.value.y -= 3.5;
            bokehMat.uniforms.uLampCol0.value.copy(it0.tintColor);
          }
          if (nearIdxs[1] >= 0) {
            const it1 = lampSprites[nearIdxs[1]];
            bokehMat.uniforms.uLampPos1.value.copy(it1.basePos);
            bokehMat.uniforms.uLampPos1.value.y -= 3.5;
            bokehMat.uniforms.uLampCol1.value.copy(it1.tintColor);
          }
        }
        const bAttr = bokehGeo.getAttribute('position') as THREE.BufferAttribute;
        const bArr = bAttr.array as Float32Array;
        const bFall = 2.4 + activeSnow * 1.8;
        const bWindX = worldWindDir.x * (2.5 + blizzardIntensity * 7.5);
        const bWindZ = worldWindDir.z * (2.5 + blizzardIntensity * 7.5);
        for (let i = 0; i < bokehCount; i++) {
          let x = bArr[i * 3] + bWindX * dt;
          let y = bArr[i * 3 + 1] - bFall * dt;
          let z = bArr[i * 3 + 2] + bWindZ * dt;

          const dx = x - carPos.x;
          if (dx > bokehBox.x * 0.5) x -= bokehBox.x;
          else if (dx < -bokehBox.x * 0.5) x += bokehBox.x;

          const dy = y - carPos.y;
          if (dy < 0.0) y += bokehBox.y;
          else if (dy > bokehBox.y) y -= bokehBox.y;

          const dz = z - carPos.z;
          if (dz > bokehBox.z * 0.5) z -= bokehBox.z;
          else if (dz < -bokehBox.z * 0.5) z += bokehBox.z;

          bArr[i * 3] = x;
          bArr[i * 3 + 1] = y;
          bArr[i * 3 + 2] = z;
        }
        bAttr.needsUpdate = true;
      }

      // 2) Объёмная 3D-позёмка: мелкая летящая снежная пыль (на 100% — мощнейший плотный штормовой вихрь!)
      driftingSnowPoints.visible = !inTunnelHide && blizzardIntensity > 0.04;
      if (driftingSnowPoints.visible) {
        driftMat.uniforms.uOpacity.value = Math.min(0.92, blizzardIntensity * (0.36 + windGust * 0.36) + stormCurve * 0.28);
        driftMat.uniforms.uCarPos.value.copy(carPos);
        driftMat.uniforms.uCarFwd.value.set(fxCar, 0, fzCar);
        driftMat.uniforms.uCarRight.value.set(rxCar, 0, rzCar);
        driftMat.uniforms.uFogColor.value.copy(fog.color);
        driftMat.uniforms.uFogDensity.value = effectiveFog;
        driftMat.uniforms.uNightFactor.value = nightFactor;
        driftMat.uniforms.uHeadlights.value = headFlag;

        const dAttr = driftGeo.getAttribute('position') as THREE.BufferAttribute;
        const dArr = dAttr.array as Float32Array;
        const driftSpd = 9.0 + blizzardIntensity * (10.5 + windGust * 11.0) + stormCurve * (7.5 + windGust * 5.5);
        const dVxBase = worldWindDir.x * driftSpd;
        const dVzBase = worldWindDir.z * driftSpd;
        const heightLift = 1.0 + stormCurve * 0.85;

        for (let i = 0; i < driftCount; i++) {
          const hBase = driftMeta[i * 3] * heightLift;
          const ph = driftMeta[i * 3 + 1];
          const spdMul = driftMeta[i * 3 + 2];
          const wave = Math.sin(snowTime * (2.6 + stormCurve * 1.2) + ph);

          let x = dArr[i * 3] + dVxBase * spdMul * dt;
          let z = dArr[i * 3 + 2] + dVzBase * spdMul * dt;

          const dx = x - carPos.x;
          if (dx > driftBox.x * 0.5) x -= driftBox.x;
          else if (dx < -driftBox.x * 0.5) x += driftBox.x;

          const dz = z - carPos.z;
          if (dz > driftBox.z * 0.5) z -= driftBox.z;
          else if (dz < -driftBox.z * 0.5) z += driftBox.z;

          dArr[i * 3] = x;
          dArr[i * 3 + 1] = carPos.y + hBase + wave * (0.14 + stormCurve * 0.22) * blizzardIntensity;
          dArr[i * 3 + 2] = z;
        }
        dAttr.needsUpdate = true;
      }

      // 3) Объёмная 3D-завеса облака снежной пыли НАД дорогой:
      // 10 срезов стоят на ФИКСИРОВАННОЙ МИРОВОЙ СЕТКЕ трассы (шаг 6.2 м) — абсолютно плавно на любой скорости 0..180 км/ч!
      blizzardVolumeGroup.visible = !inTunnelHide && blizzardIntensity > 0.04;
      if (blizzardVolumeGroup.visible) {
        volumeUniforms.uWindOffset.value.copy(worldWindOffset);
        volumeUniforms.uBlizzard.value = blizzardIntensity;
        volumeUniforms.uGust.value = windGust;
        volumeUniforms.uCarPos.value.copy(carPos);
        volumeUniforms.uCarFwd.value.set(fxCar, 0, fzCar);
        volumeUniforms.uCarRight.value.set(rxCar, 0, rzCar);
        volumeUniforms.uFogColor.value.copy(fog.color);
        volumeUniforms.uFogDensity.value = effectiveFog;
        volumeUniforms.uNightFactor.value = nightFactor;
        volumeUniforms.uHeadlights.value = headFlag;

        // Передаём 3 ближайших горящих фонаря (с их реальным цветом ДНаТ/LED!) для 3D-подсветки облака снежной пыли!
        const lpTargets = [volumeUniforms.uLampPos0.value, volumeUniforms.uLampPos1.value, volumeUniforms.uLampPos2.value];
        const lcTargets = [volumeUniforms.uLampCol0.value, volumeUniforms.uLampCol1.value, volumeUniforms.uLampCol2.value];
        if (lampsActive) {
          volumeUniforms.uLampPower.value = lampBoost;
          for (let k = 0; k < 3; k++) {
            const li = nearIdxs[k];
            if (li >= 0) {
              const it = lampSprites[li];
              lpTargets[k].copy(it.basePos);
              lpTargets[k].y -= 4.8;
              lcTargets[k].copy(it.tintColor);
            } else {
              lpTargets[k].set(0, -100, 0);
            }
          }
        } else {
          volumeUniforms.uLampPower.value = 0;
        }

        // Квантуем позиции срезов по мировой сетке трассы (неподвижны на дороге — плавно исчезают перед капотом и переносятся вдаль!)
        const projVol = track.project(carPos, volumeTrackHint);
        volumeTrackHint = projVol.index;
        const firstSliceS = Math.ceil((projVol.s + 3.5) / sliceSpacingM) * sliceSpacingM;
        for (let i = 0; i < sliceCount; i++) {
          const sp = track.sampleAtS(firstSliceS + i * sliceSpacingM);
          const sl = volumeSlices[i];
          sl.position.set(sp.pos.x, sp.pos.y + 2.25, sp.pos.z);
          sl.rotation.set(0, -sp.heading, 0);
        }
      }
    },
    updateTireTracks(carPos, carHeading, speedMs, driftIntensity, rearSlip, snowDepth, groundY) {
      tireTracks.update(carPos, carHeading, speedMs, driftIntensity, rearSlip, snowDepth, groundY);
      if (!isAutumn && !isMountain && !isCoastal) {
        snowDeform.update(carPos, carHeading, driftIntensity, rearSlip, snowDepth);
      }
    },
    updateInteractions(carPos, carHeading, carVx, carVz, dt) {
      const fx = -Math.sin(carHeading);
      const fz = Math.cos(carHeading);
      const speed = Math.hypot(carVx, carVz);
      const hitDirX = speed > 0.8 ? carVx / speed : fx;
      const hitDirZ = speed > 0.8 ? carVz / speed : fz;

      // 3 точки вдоль корпуса BMW M4 (передний бампер, центр, корма) — сбиваем и в прямом ударе, и хвостом в заносе!
      const hullPts = [
        { x: carPos.x + fx * 1.72, z: carPos.z + fz * 1.72 },
        { x: carPos.x, z: carPos.z },
        { x: carPos.x - fx * 1.65, z: carPos.z - fz * 1.65 },
      ];

      let bestImpact = 0;
      let hitKind: 'shrub' | 'post' | 'sign' | null = null;
      let hitShrub = false;
      let hitPost = false;
      let hitSign = false;

      // 1) ВСЕ ЛОМКИЕ КУСТЫ (придорожные, осенние с листвой и голые — приминаются, ломаются с хрустом веток + летят прутики!)
      for (const layer of breakableBushLayers) {
        let layerDirty = false;
        const rSq = layer.radius * layer.radius;
        for (let i = 0; i < layer.states.length; i++) {
          const sh = layer.states[i];
          if (!sh.broken) {
            if (Math.abs(sh.x - carPos.x) > 4.4 || Math.abs(sh.z - carPos.z) > 4.4) continue;
            let hit = false;
            for (const hp of hullPts) {
              const dx = sh.x - hp.x;
              const dz = sh.z - hp.z;
              if (dx * dx + dz * dz < rSq) {
                hit = true;
                break;
              }
            }
            if (hit) {
              sh.broken = true;
              sh.crushProgress = 0.02;
              sh.bendAxisX = hitDirZ;
              sh.bendAxisZ = -hitDirX;
              brokenShrubCount++;
              hitShrub = true;
              if (0.24 > bestImpact) {
                bestImpact = 0.24;
                hitKind = 'shrub';
              }

              // Выбрасываем 12 сломанных веточек в воздух!
              const burst = 12;
              for (let k = 0; k < burst; k++) {
                const d = twigDebris[twigCursor];
                twigCursor = (twigCursor + 1) % twigDebrisCount;
                d.active = true;
                d.groundY = sh.y + 0.16;
                d.pos.set(
                  sh.x + (Math.random() - 0.5) * 0.5,
                  sh.y + 0.35 + Math.random() * 0.65,
                  sh.z + (Math.random() - 0.5) * 0.5,
                );
                const pushSpd = Math.max(3.5, speed * 0.72);
                d.vel.set(
                  hitDirX * pushSpd + (Math.random() - 0.5) * 5.2,
                  2.6 + Math.random() * 3.8 + Math.min(2.5, speed * 0.12),
                  hitDirZ * pushSpd + (Math.random() - 0.5) * 5.2,
                );
                d.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
                d.angVel.set(
                  (Math.random() - 0.5) * 14,
                  (Math.random() - 0.5) * 14,
                  (Math.random() - 0.5) * 14,
                );
                d.life = 2.6 + Math.random() * 1.2;
              }
            }
          }

          if (sh.broken && sh.crushProgress < 1.0) {
            sh.crushProgress = Math.min(1.0, sh.crushProgress + dt * 7.5);
            const p = sh.crushProgress;
            dummy.position.set(sh.x, sh.y - p * 0.12, sh.z);
            dummy.rotation.set(
              sh.rx + sh.bendAxisX * p * 1.32,
              sh.ry,
              sh.rz + sh.bendAxisZ * p * 1.32,
            );
            dummy.scale.set(sh.sx * (1 + p * 0.22), sh.sy * (1 - p * 0.80), sh.sz * (1 + p * 0.22));
            dummy.updateMatrix();
            layer.mesh.setMatrixAt(i, dummy.matrix);
            layerDirty = true;
          }
        }
        if (layerDirty) layer.mesh.instanceMatrix.needsUpdate = true;
      }

      // Обновление летящих веточек-щепок
      let twigsDirty = false;
      for (let i = 0; i < twigDebrisCount; i++) {
        const d = twigDebris[i];
        if (!d.active) continue;
        d.life -= dt;
        if (d.life <= 0) {
          d.active = false;
          dummy.position.set(0, -999, 0);
          dummy.scale.set(0.001, 0.001, 0.001);
          dummy.updateMatrix();
          imTwigDebris.setMatrixAt(i, dummy.matrix);
          twigsDirty = true;
          continue;
        }
        d.vel.y -= 13.5 * dt;
        d.pos.addScaledVector(d.vel, dt);
        d.rot.x += d.angVel.x * dt;
        d.rot.y += d.angVel.y * dt;
        d.rot.z += d.angVel.z * dt;
        if (d.pos.y < d.groundY) {
          d.pos.y = d.groundY;
          d.vel.y = Math.abs(d.vel.y) * 0.22;
          d.vel.x *= 0.65;
          d.vel.z *= 0.65;
          d.angVel.multiplyScalar(0.55);
        }
        dummy.position.copy(d.pos);
        dummy.rotation.copy(d.rot);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        imTwigDebris.setMatrixAt(i, dummy.matrix);
        twigsDirty = true;
      }
      if (twigsDirty) imTwigDebris.instanceMatrix.needsUpdate = true;

      // 2) СБИВАЕМЫЕ СИГНАЛЬНЫЕ СТОЛБИКИ (улетают по 3D-физике с кувырканием и отскоком!)
      let postsDirty = false;
      for (let i = 0; i < postStates.length; i++) {
        const ps = postStates[i];
        if (!ps.knocked) {
          if (Math.abs(ps.x - carPos.x) > 4.0 || Math.abs(ps.z - carPos.z) > 4.0) continue;
          let hit = false;
          let pushX = hitDirX;
          let pushZ = hitDirZ;
          for (const hp of hullPts) {
            const dx = ps.x - hp.x;
            const dz = ps.z - hp.z;
            if (dx * dx + dz * dz < 1.18 * 1.18) {
              hit = true;
              const d = Math.hypot(dx, dz) || 1;
              pushX = hitDirX * 0.72 + (dx / d) * 0.55;
              pushZ = hitDirZ * 0.72 + (dz / d) * 0.55;
              break;
            }
          }
          if (hit) {
            ps.knocked = true;
            ps.active = true;
            knockedPostCount++;
            const launch = Math.max(5.5, speed * 1.18);
            ps.vel.set(
              pushX * launch + (Math.random() - 0.5) * 2.4,
              3.4 + Math.min(4.8, speed * 0.22) + Math.random() * 1.4,
              pushZ * launch + (Math.random() - 0.5) * 2.4,
            );
            ps.angVel.set(
              (Math.random() - 0.5) * 14 + pushZ * 8,
              (Math.random() - 0.5) * 12,
              (Math.random() - 0.5) * 14 - pushX * 8,
            );
            hitPost = true;
            if (0.38 > bestImpact) {
              bestImpact = 0.38;
              hitKind = 'post';
            }
          }
        }

        if (ps.active) {
          ps.vel.y -= 15.2 * dt;
          ps.pos.addScaledVector(ps.vel, dt);
          ps.rot.x += ps.angVel.x * dt;
          ps.rot.y += ps.angVel.y * dt;
          ps.rot.z += ps.angVel.z * dt;

          const floorY = ps.y + 0.08;
          if (ps.pos.y < floorY) {
            ps.pos.y = floorY;
            ps.vel.y = Math.abs(ps.vel.y) * 0.30;
            ps.vel.x *= 0.68;
            ps.vel.z *= 0.68;
            ps.angVel.multiplyScalar(0.58);
            if (ps.vel.lengthSq() < 0.14 && ps.angVel.lengthSq() < 0.4) {
              ps.active = false;
              // Ложим столбик плашмя на снег
              ps.rot.x = Math.PI * 0.5;
            }
          }
          updatePostMatrices(i);
          postsDirty = true;
        }
      }
      if (postsDirty) {
        imPosts.instanceMatrix.needsUpdate = true;
        imRefl.instanceMatrix.needsUpdate = true;
      }

      // 3) СБИВАЕМЫЕ ЖЁЛТО-ЧЁРНЫЕ ЗНАКИ-ШЕВРОНЫ ПОВОРОТА (отлетают, крутятся и падают в сугроб!)
      for (let i = 0; i < signStates.length; i++) {
        const sg = signStates[i];
        if (!sg.knocked) {
          if (Math.abs(sg.x - carPos.x) > 4.4 || Math.abs(sg.z - carPos.z) > 4.4) continue;
          let hit = false;
          let pushX = hitDirX;
          let pushZ = hitDirZ;
          for (const hp of hullPts) {
            const dx = sg.x - hp.x;
            const dz = sg.z - hp.z;
            if (dx * dx + dz * dz < 1.42 * 1.42) {
              hit = true;
              const d = Math.hypot(dx, dz) || 1;
              pushX = hitDirX * 0.78 + (dx / d) * 0.45;
              pushZ = hitDirZ * 0.78 + (dz / d) * 0.45;
              break;
            }
          }
          if (hit) {
            sg.knocked = true;
            sg.active = true;
            knockedSignCount++;
            const launch = Math.max(4.8, speed * 1.05);
            sg.vel.set(
              pushX * launch + (Math.random() - 0.5) * 1.8,
              3.0 + Math.min(4.2, speed * 0.18) + Math.random() * 1.2,
              pushZ * launch + (Math.random() - 0.5) * 1.8,
            );
            sg.angVel.set(
              (Math.random() - 0.5) * 10 + pushZ * 6.5,
              (Math.random() - 0.5) * 9,
              (Math.random() - 0.5) * 10 - pushX * 6.5,
            );
            hitSign = true;
            if (0.56 > bestImpact) {
              bestImpact = 0.56;
              hitKind = 'sign';
            }
          }
        }

        if (sg.active) {
          sg.vel.y -= 15.5 * dt;
          sg.group.position.addScaledVector(sg.vel, dt);
          sg.group.rotation.x += sg.angVel.x * dt;
          sg.group.rotation.y += sg.angVel.y * dt;
          sg.group.rotation.z += sg.angVel.z * dt;

          const floorY = sg.groundY + 0.36;
          if (sg.group.position.y < floorY) {
            sg.group.position.y = floorY;
            sg.vel.y = Math.abs(sg.vel.y) * 0.26;
            sg.vel.x *= 0.64;
            sg.vel.z *= 0.64;
            sg.angVel.multiplyScalar(0.52);
            if (sg.vel.lengthSq() < 0.14 && sg.angVel.lengthSq() < 0.35) {
              sg.active = false;
            }
          }
        }
      }

      return { impact: bestImpact, kind: hitKind, hitShrub, hitPost, hitSign };
    },
    getInteractionStats() {
      return {
        brokenShrubs: brokenShrubCount,
        knockedPosts: knockedPostCount,
        knockedSigns: knockedSignCount,
        totalTreeColliders: track.treeColliders.length,
      };
    },
    setFogDensity(density: number) {
      baseFogDensity = density;
      fog.density = density;
      snowPointsMat.uniforms.uFogDensity.value = density;
      driftMat.uniforms.uFogDensity.value = density;
      volumeUniforms.uFogDensity.value = density;
    },
    setReflectionCaptureMode: (() => {
      let saved: {
        snow: boolean;
        bokeh: boolean;
        drift: boolean;
        vol: boolean;
        rain: boolean;
      } | null = null;
      return (capturing: boolean) => {
        if (capturing) {
          saved = {
            snow: snowPoints.visible,
            bokeh: nearBokehPoints.visible,
            drift: driftingSnowPoints.visible,
            vol: blizzardVolumeGroup.visible,
            rain: autumnRain?.mesh.visible ?? false,
          };
          snowPoints.visible = false;
          nearBokehPoints.visible = false;
          driftingSnowPoints.visible = false;
          blizzardVolumeGroup.visible = false;
          if (autumnRain) autumnRain.mesh.visible = false;
        } else if (saved) {
          snowPoints.visible = saved.snow;
          nearBokehPoints.visible = saved.bokeh;
          driftingSnowPoints.visible = saved.drift;
          blizzardVolumeGroup.visible = saved.vol;
          if (autumnRain) autumnRain.mesh.visible = saved.rain;
          saved = null;
        }
      };
    })(),
    dispose() {
      tireTracks.dispose();
      snowDeform.dispose();
      mountainStructures?.dispose();
      coastalStructures?.dispose();
      mountainRockTex?.map.dispose();
      mountainRockTex?.bumpMap.dispose();
      mountainRockTex?.normalMap.dispose();
      mountainRockTex?.roughnessMap.dispose();
      coastalCliffTex?.map.dispose();
      coastalCliffTex?.bumpMap.dispose();
      coastalCliffTex?.normalMap.dispose();
      coastalCliffTex?.roughnessMap.dispose();
      coastalRoadTex?.map.dispose();
      coastalRoadTex?.roughnessMap.dispose();
      coastalRoadTex?.bumpMap.dispose();
      autumnRain?.dispose();
      autumnLeaves?.dispose();
      scene.remove(root);
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh || obj instanceof THREE.Points) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material?.dispose();
        }
      });
    },
  };
}
