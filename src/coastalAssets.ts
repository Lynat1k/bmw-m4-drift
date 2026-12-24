import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { MountainEnvFactors } from './mountainAssets';
import {
  COASTAL_PARAPET_LAT,
  COASTAL_VIADUCT_RAIL_LAT,
  evalCoastalCoveFactor,
  evalCoastalViaductFactor,
  evalCrossSectionHeight,
  RallyTrack,
  ROAD_HALF_WIDTH,
  SEA_LEVEL_Y,
  Season,
} from './track';

export interface CoastalHouseFootprint {
  x: number;
  z: number;
  radius: number;
}

export interface CoastalStructuresController {
  group: THREE.Group;
  houseFootprints: CoastalHouseFootprint[];
  update: (
    carPos: THREE.Vector3,
    currentS: number,
    dt: number,
    nightFactor: number,
    fogColor: THREE.Color,
    fogDensity: number,
    sunDir: THREE.Vector3,
    skyHorizonCol: THREE.Color,
  ) => MountainEnvFactors;
  dispose: () => void;
}

function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

/** Процедурные бесшовные PBR-текстуры прибрежной скалы (золотистый песчаник летом / заснеженный гранит зимой) */
export function createCoastalCliffTextures(season: Season): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const isWinter = season === 'winter';
  const seedBase = isWinter ? 6217 : 3191;

  const hash2 = (ix: number, iy: number, seed: number): number => {
    let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const smoothstep = (e0: number, e1: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };
  const pNoise = (u: number, v: number, period: number, seed: number): number => {
    const x = u * period;
    const y = v * period;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = smooth(x - ix);
    const fy = smooth(y - iy);
    const x0 = ((ix % period) + period) % period;
    const x1 = (x0 + 1) % period;
    const y0 = ((iy % period) + period) % period;
    const y1 = (y0 + 1) % period;
    const a = hash2(x0, y0, seed);
    const b = hash2(x1, y0, seed);
    const c = hash2(x0, y1, seed);
    const d = hash2(x1, y1, seed);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
  const fbm = (u: number, v: number, seed: number) =>
    pNoise(u, v, 8, seed) * 0.52 +
    pNoise(u, v, 16, seed + 19) * 0.30 +
    pNoise(u, v, 32, seed + 43) * 0.18;

  const voronoi = (u: number, v: number, cxN: number, cyN: number, seed: number) => {
    const gx = u * cxN;
    const gy = v * cyN;
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const fx = gx - ix;
    const fy = gy - iy;
    let d1 = 99;
    let d2 = 99;
    let bestId = 0;
    for (let dy = -1; dy <= 1; dy++) {
      const cy = (((iy + dy) % cyN) + cyN) % cyN;
      for (let dx = -1; dx <= 1; dx++) {
        const cx = (((ix + dx) % cxN) + cxN) % cxN;
        const px = dx + 0.14 + hash2(cx, cy, seed) * 0.72 - fx;
        const py = dy + 0.14 + hash2(cx, cy, seed + 91) * 0.72 - fy;
        const d = Math.hypot(px, py);
        if (d < d1) {
          d2 = d1;
          d1 = d;
          bestId = hash2(cx, cy, seed + 223);
        } else if (d < d2) {
          d2 = d;
        }
      }
    }
    return { edge: d2 - d1, cellId: bestId };
  };

  const c = document.createElement('canvas'); c.width = size; c.height = size;
  const ctx = c.getContext('2d')!; const cImg = ctx.createImageData(size, size); const cd = cImg.data;
  const b = document.createElement('canvas'); b.width = size; b.height = size;
  const btx = b.getContext('2d')!; const bImg = btx.createImageData(size, size); const bd = bImg.data;
  const r = document.createElement('canvas'); r.width = size; r.height = size;
  const rtx = r.getContext('2d')!; const rImg = rtx.createImageData(size, size); const rd = rImg.data;
  const hBuf = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const off = idx * 4;
      const n1 = fbm(u, v, seedBase);
      const n2 = fbm(u + 0.41, v + 0.27, seedBase + 109);
      const nFine = pNoise(u, v, 64, seedBase + 313);
      const wu = u + (n1 - 0.5) * 0.11;
      const wv = v + (n2 - 0.5) * 0.11;
      const vc = voronoi(wu, wv, 6, 8, seedBase + 13);
      const vm = voronoi(wu + 0.21, wv + 0.37, 14, 18, seedBase + 57);
      const cEdge = smoothstep(0.0, 0.095, vc.edge);
      const mEdge = smoothstep(0.0, 0.075, vm.edge);
      const crevice = Math.min(1, cEdge * 0.65 + 0.35) * Math.min(1, mEdge * 0.55 + 0.45);
      const strata = smoothstep(0.18, 0.82, Math.sin((v * 10.0 + u * 1.2 + n1 * 1.5) * Math.PI * 2) * 0.5 + 0.5);
      const h = THREE.MathUtils.clamp(
        0.52 + (vc.cellId - 0.5) * 0.26 + (vm.cellId - 0.5) * 0.14 + (strata - 0.5) * 0.16 +
          (n1 - 0.5) * 0.20 + (nFine - 0.5) * 0.10 - (1 - cEdge) * 0.34 - (1 - mEdge) * 0.16,
        0.02,
        0.98,
      );
      hBuf[idx] = h;
      const grain = (nFine - 0.5) * 18;
      const warm = (vm.cellId - 0.5) * 20 + (n2 - 0.5) * 18;
      let rr: number; let gg: number; let bb: number;
      if (isWinter) {
        rr = 96 + vc.cellId * 42 + warm * 0.4 + strata * 10 + grain;
        gg = 104 + vc.cellId * 42 + warm * 0.45 + strata * 11 + grain;
        bb = 116 + vc.cellId * 44 + warm * 0.6 + strata * 13 + grain;
        const frost = smoothstep(0.66, 0.88, h) * smoothstep(0.40, 0.80, n2);
        rr += (218 - rr) * frost * 0.54;
        gg += (228 - gg) * frost * 0.54;
        bb += (242 - bb) * frost * 0.54;
      } else {
        // Тёплый золотисто-бурый прибрежный песчаник / гранит (как на референсе 3!)
        rr = 148 + vc.cellId * 42 + warm * 0.9 + strata * 14 + grain;
        gg = 128 + vc.cellId * 34 + warm * 0.65 + strata * 11 + grain;
        bb = 98 + vc.cellId * 28 + warm * 0.35 + strata * 7 + grain;
        const scrub = (1 - crevice) * smoothstep(0.48, 0.80, n2) * 0.65;
        rr += (74 - rr) * scrub;
        gg += (98 - gg) * scrub;
        bb += (48 - bb) * scrub;
      }
      const ao = 0.48 + 0.52 * crevice;
      cd[off] = Math.max(20, Math.min(248, Math.round(rr * ao)));
      cd[off + 1] = Math.max(20, Math.min(248, Math.round(gg * ao)));
      cd[off + 2] = Math.max(20, Math.min(248, Math.round(bb * ao)));
      cd[off + 3] = 255;
      const bv = Math.round(h * 255);
      bd[off] = bv; bd[off + 1] = bv; bd[off + 2] = bv; bd[off + 3] = 255;
      const rv = Math.round(THREE.MathUtils.clamp(212 + (1 - h) * 30 + (nFine - 0.5) * 24, 172, 248));
      rd[off] = rv; rd[off + 1] = rv; rd[off + 2] = rv; rd[off + 3] = 255;
    }
  }
  ctx.putImageData(cImg, 0, 0);
  btx.putImageData(bImg, 0, 0);
  rtx.putImageData(rImg, 0, 0);

  const nCanvas = document.createElement('canvas'); nCanvas.width = size; nCanvas.height = size;
  const ntx = nCanvas.getContext('2d')!; const nImg = ntx.createImageData(size, size); const nd = nImg.data;
  const strength = 2.8;
  for (let y = 0; y < size; y++) {
    const ym = ((y - 1 + size) % size) * size;
    const yc = y * size;
    const yp = ((y + 1) % size) * size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const gx = (hBuf[ym + xp] + 2 * hBuf[yc + xp] + hBuf[yp + xp] - (hBuf[ym + xm] + 2 * hBuf[yc + xm] + hBuf[yp + xm])) * strength;
      const gy = (hBuf[yp + xm] + 2 * hBuf[yp + x] + hBuf[yp + xp] - (hBuf[ym + xm] + 2 * hBuf[ym + x] + hBuf[ym + xp])) * strength;
      const invL = 1 / Math.hypot(gx, gy, 1);
      const off = (yc + x) * 4;
      nd[off] = Math.round((-gx * invL * 0.5 + 0.5) * 255);
      nd[off + 1] = Math.round((-gy * invL * 0.5 + 0.5) * 255);
      nd[off + 2] = Math.round((invL * 0.5 + 0.5) * 255);
      nd[off + 3] = 255;
    }
  }
  ntx.putImageData(nImg, 0, 0);

  const setup = (canvas: HTMLCanvasElement, isColor: boolean) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 1);
    tex.anisotropy = 8;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };
  return {
    map: setup(c, true),
    bumpMap: setup(b, false),
    normalMap: setup(nCanvas, false),
    roughnessMap: setup(r, false),
  };
}

/** Текстуры прибрежного шоссе: двойная жёлтая осевая + белые краевые линии (зимой — припорошённые снегом!) */
export function createCoastalHighwayTextures(season: Season): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const w = 512;
  const h = 512;
  const isWinter = season === 'winter';
  const rng = makeRng(isWinter ? 9182 : 4451);

  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d')!;
  const r = document.createElement('canvas'); r.width = w; r.height = h;
  const rtx = r.getContext('2d')!;
  const b = document.createElement('canvas'); b.width = w; b.height = h;
  const btx = b.getContext('2d')!;

  ctx.fillStyle = isWinter ? '#4a525c' : '#2f343b';
  ctx.fillRect(0, 0, w, h);
  rtx.fillStyle = isWinter ? '#cfcfcf' : '#b8b8b8';
  rtx.fillRect(0, 0, w, h);
  btx.fillStyle = '#808080';
  btx.fillRect(0, 0, w, h);

  // Зернистая фактура асфальта
  for (let i = 0; i < 16000; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const sz = 1 + rng() * 2.2;
    const lit = rng() < 0.5 ? 255 : 0;
    ctx.fillStyle = `rgba(${lit},${lit},${lit},${isWinter ? 0.05 : 0.075})`;
    ctx.fillRect(x, y, sz, sz);
    const bv = Math.round(92 + rng() * 72);
    btx.fillStyle = `rgb(${bv},${bv},${bv})`;
    btx.fillRect(x, y, sz, sz);
  }

  // Накатанные полосы движения (темнее и чуть глаже)
  for (const laneX of [0.24, 0.40, 0.60, 0.76]) {
    const g = ctx.createLinearGradient(w * (laneX - 0.06), 0, w * (laneX + 0.06), 0);
    g.addColorStop(0, 'rgba(18,20,24,0)');
    g.addColorStop(0.5, isWinter ? 'rgba(30,36,44,0.45)' : 'rgba(18,20,24,0.34)');
    g.addColorStop(1, 'rgba(18,20,24,0)');
    ctx.fillStyle = g;
    ctx.fillRect(w * (laneX - 0.06), 0, w * 0.12, h);

    const rg = rtx.createLinearGradient(w * (laneX - 0.06), 0, w * (laneX + 0.06), 0);
    rg.addColorStop(0, 'rgba(110,110,110,0)');
    rg.addColorStop(0.5, isWinter ? 'rgba(135,135,135,0.45)' : 'rgba(105,105,105,0.45)');
    rg.addColorStop(1, 'rgba(110,110,110,0)');
    rtx.fillStyle = rg;
    rtx.fillRect(w * (laneX - 0.06), 0, w * 0.12, h);
  }

  // Двойная жёлтая осевая линия (классика прибрежного шоссе — как на фото 3 и 4!)
  ctx.fillStyle = isWinter ? 'rgba(220, 178, 56, 0.68)' : '#eab328';
  ctx.fillRect(w * 0.5 - 12, 0, 7, h);
  ctx.fillRect(w * 0.5 + 5, 0, 7, h);

  // Сплошные белые краевые линии
  ctx.fillStyle = isWinter ? 'rgba(235, 240, 246, 0.72)' : '#e7ebef';
  ctx.fillRect(w * 0.075, 0, 9, h);
  ctx.fillRect(w * 0.925 - 9, 0, 9, h);

  // Зимой — припорошённые снегом края и середина между колеями
  if (isWinter) {
    const edgeL = ctx.createLinearGradient(0, 0, w * 0.17, 0);
    edgeL.addColorStop(0, 'rgba(222,232,244,0.88)');
    edgeL.addColorStop(0.65, 'rgba(218,228,240,0.38)');
    edgeL.addColorStop(1, 'rgba(218,228,240,0)');
    ctx.fillStyle = edgeL;
    ctx.fillRect(0, 0, w * 0.17, h);

    const edgeR = ctx.createLinearGradient(w, 0, w * 0.83, 0);
    edgeR.addColorStop(0, 'rgba(222,232,244,0.88)');
    edgeR.addColorStop(0.65, 'rgba(218,228,240,0.38)');
    edgeR.addColorStop(1, 'rgba(218,228,240,0)');
    ctx.fillStyle = edgeR;
    ctx.fillRect(w * 0.83, 0, w * 0.17, h);

    const midSnow = ctx.createLinearGradient(w * 0.44, 0, w * 0.56, 0);
    midSnow.addColorStop(0, 'rgba(222,232,244,0)');
    midSnow.addColorStop(0.5, 'rgba(218,228,240,0.34)');
    midSnow.addColorStop(1, 'rgba(222,232,244,0)');
    ctx.fillStyle = midSnow;
    ctx.fillRect(w * 0.44, 0, w * 0.12, h);
  }

  const setup = (canvas: HTMLCanvasElement, isColor: boolean) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 12;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };
  return {
    map: setup(c, true),
    roughnessMap: setup(r, false),
    bumpMap: setup(b, false),
  };
}

/** Текстура тёплой кладки прибрежного каменного парапета (как на референсе 3) */
function createStoneParapetTexture(isWinter: boolean): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d')!;
  const rng = makeRng(isWinter ? 5511 : 2287);

  ctx.fillStyle = isWinter ? '#555e68' : '#70604c';
  ctx.fillRect(0, 0, w, h);

  const rows = 5;
  const rowH = h / rows;
  for (let row = 0; row < rows; row++) {
    let x = (row % 2) * -36;
    while (x < w) {
      const bw = 54 + rng() * 48;
      const sh = isWinter ? Math.round(108 + rng() * 42) : Math.round(145 + rng() * 52);
      ctx.fillStyle = isWinter
        ? `rgb(${sh - 4}, ${sh + 2}, ${sh + 10})`
        : `rgb(${sh}, ${Math.round(sh * 0.85)}, ${Math.round(sh * 0.64)})`;
      ctx.fillRect(x + 3, row * rowH + 3, bw - 6, rowH - 6);
      // Лёгкая верхняя кромка камня
      ctx.fillStyle = isWinter ? 'rgba(220,232,245,0.22)' : 'rgba(248,224,182,0.22)';
      ctx.fillRect(x + 3, row * rowH + 3, bw - 6, 4);
      x += bw;
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Создаёт угловатую фасеточную скалу (для утёсов, морских скал-валунов sea stacks и камней на пляже) */
function createSeaRockGeometry(seed: number, isWinter: boolean): THREE.BufferGeometry {
  const rng = makeRng(seed);
  const raw = new THREE.IcosahedronGeometry(1.0, 2);
  const pos = raw.getAttribute('position') as THREE.BufferAttribute;
  const planes: Array<{ x: number; y: number; z: number; freq: number; phase: number; amp: number }> = [];
  for (let i = 0; i < 5; i++) {
    const th = rng() * Math.PI * 2;
    const ph = Math.acos(2 * rng() - 1);
    planes.push({
      x: Math.sin(ph) * Math.cos(th),
      y: Math.cos(ph),
      z: Math.sin(ph) * Math.sin(th),
      freq: 1.5 + rng() * 2.1,
      phase: rng() * Math.PI * 2,
      amp: 0.14 + rng() * 0.14,
    });
  }
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const len = Math.hypot(x, y, z) || 1;
    const nx = x / len; const ny = y / len; const nz = z / len;
    let d = 1.0;
    for (const pl of planes) {
      const dot = nx * pl.x + ny * pl.y + nz * pl.z;
      d += (1 - Math.abs(Math.sin(dot * pl.freq + pl.phase)) - 0.52) * pl.amp;
    }
    pos.setXYZ(i, nx * d, ny * d * 0.92, nz * d);
  }
  const geo = raw.index ? raw.toNonIndexed() : raw;
  if (geo !== raw) raw.dispose();
  geo.computeVertexNormals();
  const gp = geo.getAttribute('position') as THREE.BufferAttribute;
  const gn = geo.getAttribute('normal') as THREE.BufferAttribute;
  const colors = new Float32Array(gp.count * 3);
  const cRock = new THREE.Color(isWinter ? 0xedf2f8 : 0xf4eee4);
  const cDark = new THREE.Color(isWinter ? 0x9aa6b5 : 0x9e9282);
  const cTop = new THREE.Color(isWinter ? 0xffffff : 0x76944f);
  const tmp = new THREE.Color();
  for (let i = 0; i < gp.count; i++) {
    const ao = THREE.MathUtils.clamp((gp.getY(i) + 0.95) / 1.55, 0.38, 1.0);
    tmp.copy(cDark).lerp(cRock, ao);
    const tb = THREE.MathUtils.smoothstep(gn.getY(i), 0.52, 0.84);
    if (tb > 0.01) tmp.lerp(cTop, tb * (isWinter ? 0.85 : 0.45));
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/** Создаёт слоистые дальние прибрежные мысы ТОЛЬКО со стороны суши и впереди (правый океанский горизонт остаётся открытым!) */
function buildDistantCoastalHeadlands(isWinter: boolean): THREE.Group {
  const group = new THREE.Group();
  group.name = 'distant_coastal_headlands';
  const makeCapeArc = (
    radius: number,
    angStart: number,
    angEnd: number,
    segs: number,
    baseY: number,
    minH: number,
    maxH: number,
    seed: number,
    fogTint: number,
  ) => {
    const rng = makeRng(seed);
    const pos: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const cFog = new THREE.Color(fogTint);
    const cLow = new THREE.Color(isWinter ? 0x334555 : 0x26412f).lerp(cFog, 0.28);
    const cMid = new THREE.Color(isWinter ? 0x526274 : 0x455f42).lerp(cFog, 0.26);
    const cPeak = new THREE.Color(isWinter ? 0xeaf1f8 : 0x8d897f).lerp(cFog, 0.20);

    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const ang = THREE.MathUtils.lerp(angStart, angEnd, u);
      // Плавное сведение высоты к уровню моря на мысах впереди и сзади (чтобы мысы красиво уходили в океан!)
      const edgeTaper = Math.sin(u * Math.PI);
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const wave =
        0.52 +
        0.26 * Math.sin(u * Math.PI * 5.0 + seed * 0.1) +
        0.18 * Math.cos(u * Math.PI * 9.0 - seed * 0.2) +
        0.10 * (rng() - 0.5);
      const peakH = (minH + THREE.MathUtils.clamp(wave, 0, 1) * (maxH - minH)) * Math.pow(edgeTaper, 0.55);
      const rVar = radius + Math.sin(u * Math.PI * 6.0 + seed) * 16;

      pos.push(ca * (rVar - 18), baseY, sa * (rVar - 18));
      col.push(cLow.r, cLow.g, cLow.b);
      pos.push(ca * (rVar - 8), baseY + peakH * 0.55, sa * (rVar - 8));
      col.push(cMid.r, cMid.g, cMid.b);
      const pc = cMid.clone().lerp(cPeak, 0.52 + THREE.MathUtils.clamp(peakH / maxH, 0, 1) * 0.45);
      pos.push(ca * rVar, baseY + peakH, sa * rVar);
      col.push(pc.r, pc.g, pc.b);

      if (i < segs) {
        const v0 = i * 3;
        idx.push(v0, v0 + 3, v0 + 1, v0 + 1, v0 + 3, v0 + 4);
        idx.push(v0 + 1, v0 + 4, v0 + 2, v0 + 2, v0 + 4, v0 + 5);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.96,
      metalness: 0.0,
      side: THREE.DoubleSide,
      envMapIntensity: 0.14,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    return mesh;
  };
  // В нашей системе координат: +Z = вперёд (ang = +PI/2), +X = суша/горы (ang = 0), -X = открытый океан (ang = PI)!
  // Рисуем горные мысы в секторе [-1.15 .. +1.72] рад (от тыла через сушу до мыса далеко впереди, оставляя -X полностью свободным!)
  group.add(makeCapeArc(195, -1.25, 1.72, 48, -6, 36, 92, 3101, isWinter ? 0xaabccd : 0x9cb4c6));
  group.add(makeCapeArc(255, -1.35, 1.84, 52, -8, 48, 122, 5207, isWinter ? 0xbdcddc : 0xb2c5d4));
  return group;
}

/** Плавный радиальный ореол (без квадратных краёв) для фонаря морского маяка */
function createLanternGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const smoothstep = (e0: number, e1: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };
  for (let y = 0; y < size; y++) {
    const ny = (y / (size - 1)) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const nx = (x / (size - 1)) * 2 - 1;
      const r = Math.hypot(nx, ny);
      const gauss = Math.exp(-r * r * 5.2);
      const edge = smoothstep(1.0, 0.2, r);
      const a = Math.max(0, Math.min(1, gauss * edge));
      const off = (y * size + x) * 4;
      d[off] = 255;
      d[off + 1] = 246;
      d[off + 2] = 216;
      d[off + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Собирает все 3D-элементы «Прибрежной трассы»: океан с прибоем, скалы-валуны, эстакады, парапеты, маяки и домики (Bob GLB) */
export function buildCoastalStructures(
  track: RallyTrack,
  sharedCliffTex?: {
    map: THREE.CanvasTexture;
    bumpMap: THREE.CanvasTexture;
    normalMap: THREE.CanvasTexture;
    roughnessMap: THREE.CanvasTexture;
  },
): CoastalStructuresController {
  const group = new THREE.Group();
  group.name = 'coastal_structures_root';
  const isWinter = track.season === 'winter';
  const disposables: Array<{ dispose: () => void }> = [];
  const houseFootprints: CoastalHouseFootprint[] = [];
  let disposed = false;

  const ownsCliffTex = !sharedCliffTex;
  const cliffTex = sharedCliffTex ?? createCoastalCliffTextures(track.season);
  const parapetTex = createStoneParapetTexture(isWinter);
  if (ownsCliffTex) {
    disposables.push(cliffTex.map, cliffTex.bumpMap, cliffTex.normalMap, cliffTex.roughnessMap);
  }
  disposables.push(parapetTex);

  // 1) ДАЛЬНИЕ ПРИБРЕЖНЫЕ МЫСЫ (правый горизонт полностью открыт для океана!)
  const distantCapes = buildDistantCoastalHeadlands(isWinter);
  group.add(distantCapes);

  // 2) ЖИВОЙ 3D-ОКЕАН С ВОЛНАМИ, БИРЮЗОВЫМ МЕЛКОВОДЬЕМ, ПЕНОЙ ПРИБОЯ И СОЛНЕЧНОЙ ДОРОЖКОЙ
  // Заходит влево под эстакады (-18 м), чтобы под мостом всегда плескались волны без зазоров!
  const oceanLatSteps = [
    -18.0,
    -13.5,
    -9.0,
    -4.5,
    0.0,
    2.6,
    ROAD_HALF_WIDTH + 0.6,
    ROAD_HALF_WIDTH + 3.0,
    ROAD_HALF_WIDTH + 6.0,
    ROAD_HALF_WIDTH + 9.5,
    ROAD_HALF_WIDTH + 13.5,
    ROAD_HALF_WIDTH + 18.0,
    ROAD_HALF_WIDTH + 24.0,
    ROAD_HALF_WIDTH + 32.0,
    ROAD_HALF_WIDTH + 44.0,
    ROAD_HALF_WIDTH + 62.0,
    ROAD_HALF_WIDTH + 90.0,
    ROAD_HALF_WIDTH + 135.0,
    ROAD_HALF_WIDTH + 200.0,
    ROAD_HALF_WIDTH + 280.0,
    ROAD_HALF_WIDTH + 360.0,
  ];
  const oCols = oceanLatSteps.length;
  const oRowsS: number[] = [];
  for (let s = -160; s <= track.totalLength + 280; s += 8) oRowsS.push(s);
  const oRows = oRowsS.length;

  const oPos = new Float32Array(oRows * oCols * 3);
  const oDepth = new Float32Array(oRows * oCols);
  const oShore = new Float32Array(oRows * oCols);
  const oIdx = new Uint32Array((oRows - 1) * (oCols - 1) * 6);

  let op = 0;
  let od = 0;
  const sampleFirst = track.samples[0];
  const sampleLast = track.samples[track.samples.length - 1];
  for (let ri = 0; ri < oRows; ri++) {
    const rawS = oRowsS[ri];
    let spX: number; let spY: number; let spZ: number;
    let rx: number; let rz: number;
    let clampedS: number;
    if (rawS < 0) {
      spX = sampleFirst.pos.x + sampleFirst.tangent.x * rawS;
      spY = sampleFirst.pos.y;
      spZ = sampleFirst.pos.z + sampleFirst.tangent.z * rawS;
      rx = sampleFirst.right.x; rz = sampleFirst.right.z;
      clampedS = 0;
    } else if (rawS > track.totalLength) {
      const ext = rawS - track.totalLength;
      spX = sampleLast.pos.x + sampleLast.tangent.x * ext;
      spY = sampleLast.pos.y;
      spZ = sampleLast.pos.z + sampleLast.tangent.z * ext;
      rx = sampleLast.right.x; rz = sampleLast.right.z;
      clampedS = track.totalLength;
    } else {
      const sp = track.sampleAtS(rawS);
      spX = sp.pos.x; spY = sp.pos.y; spZ = sp.pos.z;
      rx = sp.right.x; rz = sp.right.z;
      clampedS = rawS;
    }
    const feat = track.getFeatureAtS(clampedS);
    for (let ci = 0; ci < oCols; ci++) {
      const lat = oceanLatSteps[ci];
      oPos[op++] = spX + rx * lat;
      oPos[op++] = SEA_LEVEL_Y;
      oPos[op++] = spZ + rz * lat;
      const tWorldY =
        spY +
        evalCrossSectionHeight(
          clampedS,
          lat,
          track.season,
          'coastal',
          feat,
          true,
          track.headlands,
          track.features,
        );
      oDepth[od] = Math.max(0, SEA_LEVEL_Y - tWorldY);
      oShore[od] = Math.max(0, lat - ROAD_HALF_WIDTH);
      od++;
    }
  }
  let oi = 0;
  for (let ri = 0; ri < oRows - 1; ri++) {
    for (let ci = 0; ci < oCols - 1; ci++) {
      const a = ri * oCols + ci;
      const b = a + 1;
      const c = (ri + 1) * oCols + ci;
      const d = c + 1;
      oIdx[oi++] = a; oIdx[oi++] = c; oIdx[oi++] = b;
      oIdx[oi++] = b; oIdx[oi++] = c; oIdx[oi++] = d;
    }
  }
  const oceanGeo = new THREE.BufferGeometry();
  oceanGeo.setAttribute('position', new THREE.BufferAttribute(oPos, 3));
  oceanGeo.setAttribute('aWaterDepth', new THREE.BufferAttribute(oDepth, 1));
  oceanGeo.setAttribute('aShoreDist', new THREE.BufferAttribute(oShore, 1));
  oceanGeo.setIndex(new THREE.BufferAttribute(oIdx, 1));

  const oceanUniforms = {
    uTime: { value: 0.0 },
    uWinter: { value: isWinter ? 1.0 : 0.0 },
    uNightFactor: { value: 0.0 },
    uSunDir: { value: new THREE.Vector3(0.6, 0.4, 0.5).normalize() },
    uSkyHorizon: { value: new THREE.Color(0xc2d8ea) },
    uFogColor: { value: new THREE.Color(0xc2d0de) },
    uFogDensity: { value: 0.008 },
  };
  const oceanMat = new THREE.ShaderMaterial({
    uniforms: oceanUniforms,
    transparent: false,
    side: THREE.DoubleSide,
    vertexShader: `
      attribute float aWaterDepth;
      attribute float aShoreDist;
      uniform float uTime;
      varying vec3 vWPos;
      varying vec3 vWNorm;
      varying float vDepth;
      varying float vShore;
      varying float vWaveCrest;

      void main() {
        vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
        float wMask = smoothstep(0.05, 2.6, aWaterDepth);

        // 3 направленные океанские волны (движение к берегу и наискосок вдоль мыса)
        float p1 = wp.x * 0.14 + wp.z * 0.05 + uTime * 1.45;
        float p2 = wp.x * 0.27 - wp.z * 0.16 + uTime * 1.95;
        float p3 = wp.x * 0.48 + wp.z * 0.31 + uTime * 2.55;

        float h1 = sin(p1) * 0.46;
        float h2 = sin(p2) * 0.24;
        float h3 = sin(p3) * 0.11;
        float waveH = (h1 + h2 + h3) * wMask;
        // Чуть опускаем самую кромку воды там, где глубина нулевая, чтобы исключить z-fighting с пляжем!
        float edgeDrop = (1.0 - smoothstep(0.0, 0.45, aWaterDepth)) * -0.06;
        wp.y += waveH + edgeDrop;

        float dhdx = (cos(p1) * 0.46 * 0.14 + cos(p2) * 0.24 * 0.27 + cos(p3) * 0.11 * 0.48) * wMask;
        float dhdz = (cos(p1) * 0.46 * 0.05 - cos(p2) * 0.24 * 0.16 + cos(p3) * 0.11 * 0.31) * wMask;
        vWNorm = normalize(vec3(-dhdx, 1.0, -dhdz));
        vWPos = wp;
        vDepth = aWaterDepth;
        vShore = aShoreDist;
        vWaveCrest = clamp((h1 + h2 + 0.30) * wMask, 0.0, 1.0);

        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uWinter;
      uniform float uNightFactor;
      uniform vec3 uSunDir;
      uniform vec3 uSkyHorizon;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec3 vWPos;
      varying vec3 vWNorm;
      varying float vDepth;
      varying float vShore;
      varying float vWaveCrest;

      float wHash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float wNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x),
          mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      float wFbm(vec2 p) {
        return wNoise(p) * 0.58 + wNoise(p * 2.17 + vec2(4.2, 9.7)) * 0.28 + wNoise(p * 4.6 + vec2(11.1, 3.3)) * 0.14;
      }

      void main() {
        // Тонкая водная рябь в фрагментном шейдере (без лишних вершин!)
        vec2 uv1 = vWPos.xz * 0.38 + vec2(uTime * 0.32, uTime * 0.14);
        vec2 uv2 = vWPos.xz * 0.85 + vec2(-uTime * 0.21, uTime * 0.28);
        float rn1 = wFbm(uv1);
        float rn2 = wFbm(uv2);
        vec3 ripple = vec3((rn1 - 0.5) * 0.24 + (rn2 - 0.5) * 0.16, 0.0, (rn2 - 0.5) * 0.24 - (rn1 - 0.5) * 0.16);
        vec3 N = normalize(vWNorm + ripple);
        vec3 V = normalize(cameraPosition - vWPos);
        vec3 L = normalize(uSunDir);

        // Палитра океана по глубине: бирюза у берега -> лазурь -> глубокий океанский кобальт (и северное море зимой)
        vec3 sShallow = vec3(0.08, 0.64, 0.62);
        vec3 sMid = vec3(0.04, 0.38, 0.58);
        vec3 sDeep = vec3(0.025, 0.14, 0.31);
        vec3 wShallow = vec3(0.18, 0.38, 0.46);
        vec3 wMid = vec3(0.08, 0.20, 0.32);
        vec3 wDeep = vec3(0.035, 0.09, 0.17);

        vec3 shallowC = mix(sShallow, wShallow, uWinter);
        vec3 midC = mix(sMid, wMid, uWinter);
        vec3 deepC = mix(sDeep, wDeep, uWinter);

        float tShallow = smoothstep(0.0, 3.8, vDepth);
        float tDeep = smoothstep(2.8, 13.0, vDepth);
        vec3 waterCol = mix(shallowC, midC, tShallow);
        waterCol = mix(waterCol, deepC, tDeep);

        // Потемнение воды ночью
        float lightScale = mix(1.0, 0.22, uNightFactor);
        waterCol *= lightScale;

        // Отражение неба (Schlick Fresnel — умеренное, чтобы на пологом угле сохранялась бирюза и кобальт!)
        float ndv = clamp(dot(N, V), 0.0, 1.0);
        float fresnel = 0.04 + 0.96 * pow(1.0 - ndv, 4.5);
        vec3 clearSkyTint = mix(vec3(0.24, 0.56, 0.82), vec3(0.32, 0.46, 0.62), uWinter);
        vec3 skyRef = mix(uSkyHorizon, clearSkyTint, 0.48 * (1.0 - uNightFactor)) * mix(0.96, 0.48, uNightFactor);
        vec3 col = mix(waterCol, skyRef, clamp(fresnel * 0.38, 0.0, 0.44));

        // Солнечная / лунная дорожка на волнах
        vec3 H = normalize(L + V);
        float specTight = pow(max(dot(N, H), 0.0), 190.0) * 1.45;
        float specWide = pow(max(dot(N, H), 0.0), 28.0) * 0.24;
        vec3 sunCol = mix(vec3(1.0, 0.95, 0.86), vec3(0.68, 0.80, 0.96), uNightFactor);
        col += sunCol * (specTight + specWide) * mix(1.0, 0.55, uNightFactor);

        // Живой белый прибой вдоль берега + набегающие пенные гребни!
        float foamNoise = wFbm(vWPos.xz * 0.42 + vec2(uTime * 0.22, -uTime * 0.08));
        float lace = wNoise(vWPos.xz * 1.45 + vec2(uTime * 0.16, uTime * 0.24));
        // Полоса прибойной пены прямо на кромке пляжа и скал
        float shoreBand = (1.0 - smoothstep(0.05, 1.35, vDepth)) * smoothstep(0.28, 0.72, foamNoise + lace * 0.42);
        // Две накатывающие линии бурунов к берегу
        float surfWave1 = pow(max(0.0, sin(vDepth * 3.8 + uTime * 2.15 + foamNoise * 3.4)), 6.0);
        float surfWave2 = pow(max(0.0, sin(vDepth * 5.6 + uTime * 2.85 - foamNoise * 2.8 + 1.5)), 7.0);
        float surfMask = smoothstep(0.15, 1.0, vDepth) * (1.0 - smoothstep(4.5, 10.5, vDepth));
        float waveBreakers = max(surfWave1, surfWave2 * 0.82) * surfMask * smoothstep(0.26, 0.72, foamNoise + 0.15);
        // Барашки на гребнях открытого океана
        float whitecaps = smoothstep(0.46, 0.86, vWaveCrest) * smoothstep(0.54, 0.84, rn1 + rn2 * 0.35) * 0.52;

        float foam = clamp(shoreBand * 0.95 + waveBreakers * 0.85 + whitecaps, 0.0, 1.0);
        vec3 foamCol = mix(vec3(0.92, 0.96, 0.98), vec3(0.32, 0.40, 0.50), uNightFactor);
        col = mix(col, foamCol, foam * 0.88);

        // Плавное слияние горизонта океана с туманом неба
        float dist = length(cameraPosition - vWPos);
        float fogAmt = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
        col = mix(col, uFogColor, clamp(fogAmt, 0.0, 1.0));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
  oceanMesh.name = 'coastal_ocean_mesh';
  oceanMesh.frustumCulled = false;
  oceanMesh.receiveShadow = false;
  group.add(oceanMesh);
  disposables.push(oceanGeo, oceanMat);

  // Материалы сооружений
  const concreteMat = new THREE.MeshStandardMaterial({
    color: isWinter ? 0x9aa2ab : 0xb8b4aa,
    roughness: 0.88,
    metalness: 0.04,
    envMapIntensity: 0.25,
  });
  const viaductRailMat = new THREE.MeshStandardMaterial({
    color: 0xc8d0d8,
    metalness: 0.72,
    roughness: 0.34,
    side: THREE.DoubleSide,
    envMapIntensity: 1.15,
  });
  const stoneParapetMat = new THREE.MeshStandardMaterial({
    map: parapetTex,
    roughness: 0.90,
    metalness: 0.02,
    side: THREE.DoubleSide,
    envMapIntensity: 0.22,
  });
  const postSteelMat = new THREE.MeshStandardMaterial({
    color: 0x67707a,
    metalness: 0.70,
    roughness: 0.46,
  });
  const reflRedMat = new THREE.MeshStandardMaterial({
    color: 0xff3b2f,
    emissive: 0xd92218,
    emissiveIntensity: 1.15,
    roughness: 0.25,
  });
  const cragRockMat = new THREE.MeshStandardMaterial({
    map: cliffTex.map,
    normalMap: cliffTex.normalMap,
    normalScale: new THREE.Vector2(1.45, 1.45),
    roughnessMap: cliffTex.roughnessMap,
    vertexColors: true,
    flatShading: true,
    roughness: 0.92,
    metalness: 0.02,
    envMapIntensity: 0.22,
  });
  disposables.push(concreteMat, viaductRailMat, stoneParapetMat, postSteelMat, reflRedMat, cragRockMat);

  // Анимированный шейдер белых колец пены вокруг морских скал и опор эстакад
  const foamRingTime = { value: 0.0 };
  const foamRingMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: foamRingTime,
      uNightFactor: { value: 0.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uNightFactor;
      varying vec2 vUv;
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float ang = atan(p.y, p.x);
        float wobble = sin(ang * 5.0 + uTime * 1.4) * 0.06 + cos(ang * 8.0 - uTime * 2.0) * 0.04;
        float pulse = sin(uTime * 1.8 + r * 7.0) * 0.5 + 0.5;
        float ring = smoothstep(0.95, 0.52, r + wobble) * smoothstep(0.28, 0.54, r + wobble);
        float outerRing = smoothstep(1.0, 0.78, r + wobble * 1.2) * smoothstep(0.68, 0.80, r) * pulse * 0.65;
        float a = clamp(ring * 0.78 + outerRing, 0.0, 0.88);
        if (a < 0.02) discard;
        vec3 col = mix(vec3(0.93, 0.97, 0.99), vec3(0.35, 0.43, 0.52), uNightFactor);
        gl_FragColor = vec4(col, a);
      }
    `,
  });
  disposables.push(foamRingMat);

  const dummy = new THREE.Object3D();
  const rng = makeRng(track.seed ^ 0x51a7b3);

  const pierMatrices: THREE.Matrix4[] = [];
  const capBeamMatrices: THREE.Matrix4[] = [];
  const vPostMatrices: THREE.Matrix4[] = [];
  const vRailMatrices: THREE.Matrix4[] = [];
  const guardPostMatrices: THREE.Matrix4[] = [];
  const guardReflMatrices: THREE.Matrix4[] = [];
  const cragMatricesA: THREE.Matrix4[] = [];
  const cragMatricesB: THREE.Matrix4[] = [];
  const foamRingMatrices: THREE.Matrix4[] = [];

  // 3) ИЗОГНУТЫЕ БЕТОННЫЕ МОРСКИЕ ЭСТАКАДЫ (как на референсе 2!)
  for (const feat of track.features) {
    if (feat.kind !== 'viaduct') continue;
    const deckPos: number[] = [];
    const deckIdx: number[] = [];
    const deckW = ROAD_HALF_WIDTH + 0.92;
    const step = 2.5;
    let row = 0;
    for (let s = feat.sStart - 3.5; s <= feat.sEnd + 3.51; s += step) {
      const cs = Math.max(0, Math.min(track.totalLength, Math.min(feat.sEnd + 3.5, s)));
      const sp = track.sampleAtS(cs);
      const pts: Array<[number, number]> = [
        [-deckW, 0.02],
        [deckW, 0.02],
        [deckW - 0.15, -0.55],
        [deckW - 1.15, -1.35],
        [-deckW + 1.15, -1.35],
        [-deckW + 0.15, -0.55],
      ];
      for (const [lx, ly] of pts) {
        deckPos.push(sp.pos.x + sp.right.x * lx, sp.pos.y + ly, sp.pos.z + sp.right.z * lx);
      }
      if (row > 0) {
        const r0 = (row - 1) * 6;
        const r1 = row * 6;
        for (let k = 0; k < 6; k++) {
          const kn = (k + 1) % 6;
          deckIdx.push(r0 + k, r0 + kn, r1 + k, r0 + kn, r1 + kn, r1 + k);
        }
      }
      row++;
    }
    const dGeo = new THREE.BufferGeometry();
    dGeo.setAttribute('position', new THREE.Float32BufferAttribute(deckPos, 3));
    dGeo.setIndex(deckIdx);
    dGeo.computeVertexNormals();
    const dMesh = new THREE.Mesh(dGeo, concreteMat);
    dMesh.castShadow = true;
    dMesh.receiveShadow = true;
    group.add(dMesh);
    disposables.push(dGeo);

    // Перила эстакады + высокие бетонные опоры прямо в океан с пенными кольцами
    for (let s = feat.sStart - 1.5; s <= feat.sEnd + 1.5; s += 2.6) {
      const sp = track.sampleAtS(s);
      for (const side of [-1, 1] as const) {
        const lat = side * COASTAL_VIADUCT_RAIL_LAT;
        const px = sp.pos.x + sp.right.x * lat;
        const pz = sp.pos.z + sp.right.z * lat;
        dummy.position.set(px, sp.pos.y + 0.56, pz);
        dummy.rotation.set(0, -sp.heading, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        vPostMatrices.push(dummy.matrix.clone());

        if (s + 2.6 <= feat.sEnd + 1.6) {
          const spN = track.sampleAtS(Math.min(feat.sEnd + 1.5, s + 2.6));
          const nx = spN.pos.x + spN.right.x * lat;
          const nz = spN.pos.z + spN.right.z * lat;
          const segL = Math.hypot(nx - px, nz - pz) + 0.08;
          const yaw = Math.atan2(-(nx - px), nz - pz);
          for (const hOff of [0.36, 0.72, 1.04]) {
            dummy.position.set((px + nx) * 0.5, (sp.pos.y + spN.pos.y) * 0.5 + hOff, (pz + nz) * 0.5);
            dummy.rotation.set(0, -yaw, 0);
            dummy.scale.set(1, hOff === 0.36 ? 1.5 : 1.0, segL / 2.6);
            dummy.updateMatrix();
            vRailMatrices.push(dummy.matrix.clone());
          }
        }
      }
    }

    for (let s = feat.sStart + 8; s <= feat.sEnd - 8; s += 18) {
      const sp = track.sampleAtS(s);
      // Ригель под пролётным строением
      dummy.position.set(sp.pos.x, sp.pos.y - 1.55, sp.pos.z);
      dummy.rotation.set(0, -sp.heading, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      capBeamMatrices.push(dummy.matrix.clone());

      // Две мощные опоры, уходящие на глубину -6 м ниже уровня океана
      for (const side of [-1, 1] as const) {
        const lat = side * (ROAD_HALF_WIDTH - 1.35);
        const pierTopY = sp.pos.y - 1.6;
        const pierBotY = SEA_LEVEL_Y - 6.0;
        const pierH = pierTopY - pierBotY;
        const px = sp.pos.x + sp.right.x * lat;
        const pz = sp.pos.z + sp.right.z * lat;
        dummy.position.set(px, pierBotY + pierH * 0.5, pz);
        dummy.rotation.set(0, -sp.heading, 0);
        dummy.scale.set(1, pierH / 16.0, 1);
        dummy.updateMatrix();
        pierMatrices.push(dummy.matrix.clone());

        // Кольцо пены вокруг опоры в воде
        dummy.position.set(px, SEA_LEVEL_Y + 0.08, pz);
        dummy.rotation.set(-Math.PI * 0.5, 0, rng() * Math.PI * 2);
        dummy.scale.set(5.4, 5.4, 1);
        dummy.updateMatrix();
        foamRingMatrices.push(dummy.matrix.clone());
      }
    }
  }

  // 4) КАМЕННЫЕ ПАРАПЕТЫ (на высоких утёсах) И МЕТАЛЛИЧЕСКИЕ W-ОТБОЙНИКИ (на виражах)
  const stonePos: number[] = [];
  const stoneUv: number[] = [];
  const stoneIdx: number[] = [];
  let sVertOff = 0;

  const railPos: number[] = [];
  const railUv: number[] = [];
  const railIdx: number[] = [];
  let gVertOff = 0;
  const wProfile: Array<[number, number]> = [
    [0.0, 0.44], [-0.06, 0.52], [0.02, 0.60], [-0.06, 0.68], [0.0, 0.76],
  ];

  for (const span of track.guardrails) {
    if (span.style === 'stone') {
      // Массивный прибрежный каменный парапет (как на референсе 3!)
      const segStep = 2.4;
      const inLat = COASTAL_PARAPET_LAT;
      const outLat = COASTAL_PARAPET_LAT + 0.46;
      const pPts: Array<[number, number]> = [
        [inLat, -0.35],
        [inLat, 0.54],
        [outLat, 0.54],
        [outLat, -0.35],
      ];
      let row = 0;
      for (let s = span.sStart; s <= span.sEnd + 0.01; s += segStep) {
        const cs = Math.min(span.sEnd, s);
        const sp = track.sampleAtS(cs);
        for (let k = 0; k < 4; k++) {
          stonePos.push(
            sp.pos.x + sp.right.x * pPts[k][0],
            sp.pos.y + pPts[k][1],
            sp.pos.z + sp.right.z * pPts[k][0],
          );
          stoneUv.push(cs / 4.2, k === 1 || k === 2 ? 1.0 : 0.0);
        }
        if (row > 0) {
          const r0 = sVertOff + (row - 1) * 4;
          const r1 = sVertOff + row * 4;
          // Внутренняя грань, верхняя накрывка, внешняя грань
          for (let k = 0; k < 3; k++) {
            stoneIdx.push(r0 + k, r0 + k + 1, r1 + k, r0 + k + 1, r1 + k + 1, r1 + k);
          }
        }
        row++;
      }
      sVertOff += row * 4;
    } else {
      const segStep = 2.0;
      const pCount = wProfile.length;
      let row = 0;
      for (let s = span.sStart; s <= span.sEnd + 0.01; s += segStep) {
        const cs = Math.min(span.sEnd, s);
        const sp = track.sampleAtS(cs);
        const endDist = Math.min(cs - span.sStart, span.sEnd - cs);
        const flare = endDist < 2.4 ? (1 - endDist / 2.4) * 0.18 : 0;
        for (let pi = 0; pi < pCount; pi++) {
          const lat = COASTAL_PARAPET_LAT + wProfile[pi][0] + flare;
          railPos.push(sp.pos.x + sp.right.x * lat, sp.pos.y + wProfile[pi][1], sp.pos.z + sp.right.z * lat);
          railUv.push(cs / 4.0, pi / (pCount - 1));
        }
        if (row > 0) {
          const r0 = gVertOff + (row - 1) * pCount;
          const r1 = gVertOff + row * pCount;
          for (let pi = 0; pi < pCount - 1; pi++) {
            railIdx.push(r0 + pi, r0 + pi + 1, r1 + pi, r0 + pi + 1, r1 + pi + 1, r1 + pi);
          }
        }
        row++;
      }
      gVertOff += row * pCount;

      let pIdx = 0;
      for (let s = span.sStart; s <= span.sEnd; s += 2.5) {
        const sp = track.sampleAtS(s);
        dummy.position.set(sp.pos.x + sp.right.x * (COASTAL_PARAPET_LAT + 0.08), sp.pos.y + 0.28, sp.pos.z + sp.right.z * (COASTAL_PARAPET_LAT + 0.08));
        dummy.rotation.set(0, -sp.heading, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        guardPostMatrices.push(dummy.matrix.clone());
        if (pIdx % 2 === 0) {
          dummy.position.set(sp.pos.x + sp.right.x * (COASTAL_PARAPET_LAT - 0.05), sp.pos.y + 0.60, sp.pos.z + sp.right.z * (COASTAL_PARAPET_LAT - 0.05));
          dummy.rotation.set(0, -sp.heading, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          guardReflMatrices.push(dummy.matrix.clone());
        }
        pIdx++;
      }
    }
  }
  if (stonePos.length > 0) {
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(stonePos, 3));
    sg.setAttribute('uv', new THREE.Float32BufferAttribute(stoneUv, 2));
    sg.setIndex(stoneIdx);
    sg.computeVertexNormals();
    const sm = new THREE.Mesh(sg, stoneParapetMat);
    sm.castShadow = true;
    sm.receiveShadow = true;
    group.add(sm);
    disposables.push(sg);
  }
  if (railPos.length > 0) {
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(railPos, 3));
    rg.setAttribute('uv', new THREE.Float32BufferAttribute(railUv, 2));
    rg.setIndex(railIdx);
    rg.computeVertexNormals();
    const rm = new THREE.Mesh(rg, viaductRailMat);
    rm.castShadow = true;
    rm.receiveShadow = true;
    group.add(rm);
    disposables.push(rg);
  }

  // 5) 3D-СКАЛЬНЫЕ КОНТРФОРСЫ НА СУШЕ, ВАЛУНЫ НА ПЛЯЖАХ И МОРСКИЕ СКАЛЫ (SEA STACKS) В ОКЕАНЕ!
  for (let s = 12; s < track.totalLength - 12; s += 4.5) {
    const feat = track.getFeatureAtS(s);
    const sp = track.sampleAtS(s);
    const cove = evalCoastalCoveFactor(s);

    // Скальные выходы на левом крутом склоне (вне бухт, эстакад и плавных устоев!)
    if (evalCoastalViaductFactor(s, track.features) <= 0.02 && cove < 0.56) {
      const sx = 1.4 + rng() * 1.2;
      const sy = 2.4 + rng() * 3.0;
      const sz = 2.8 + rng() * 3.2;
      const safeLat = -(ROAD_HALF_WIDTH + 1.15 + sx * 0.9 + rng() * 0.8);
      const hSurf = evalCrossSectionHeight(
        s,
        safeLat,
        track.season,
        'coastal',
        feat,
        true,
        track.headlands,
        track.features,
      );
      dummy.position.set(
        sp.pos.x + sp.right.x * safeLat + sp.tangent.x * (rng() - 0.5) * 2.5,
        sp.pos.y + hSurf * 0.62 + sy * 0.1 - 0.35,
        sp.pos.z + sp.right.z * safeLat + sp.tangent.z * (rng() - 0.5) * 2.5,
      );
      dummy.rotation.set((rng() - 0.5) * 0.3, -sp.heading + (rng() - 0.5) * 1.0, (rng() - 0.5) * 0.25);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      (Math.floor(s) % 2 === 0 ? cragMatricesA : cragMatricesB).push(dummy.matrix.clone());
    }

    // Прибрежные камни на пляже и у подножия утёса справа
    if (feat?.kind !== 'viaduct' && rng() < 0.42) {
      const bLat = ROAD_HALF_WIDTH + 6.5 + rng() * 11.5;
      const bh = evalCrossSectionHeight(
        s,
        bLat,
        track.season,
        'coastal',
        feat,
        true,
        track.headlands,
        track.features,
      );
      const wy = sp.pos.y + bh;
      if (wy > -1.2 && wy < 3.6) {
        const bs = 0.9 + rng() * 1.8;
        dummy.position.set(sp.pos.x + sp.right.x * bLat, wy + bs * 0.12, sp.pos.z + sp.right.z * bLat);
        dummy.rotation.set(rng() * 3, rng() * 6, rng() * 3);
        dummy.scale.set(bs * 1.25, bs * 0.65, bs * 1.1);
        dummy.updateMatrix();
        (rng() < 0.5 ? cragMatricesA : cragMatricesB).push(dummy.matrix.clone());
      }
    }

    // Морские скалы-останцы (sea stacks) в океане с кольцами белой пены вокруг!
    if (Math.floor(s / 4.5) % 9 === 0 && rng() < 0.68) {
      const stLat = ROAD_HALF_WIDTH + 18 + rng() * 44;
      const tWorldY =
        sp.pos.y +
        evalCrossSectionHeight(
          s,
          stLat,
          track.season,
          'coastal',
          feat,
          true,
          track.headlands,
          track.features,
        );
      if (tWorldY < 0.2) {
        const rs = 2.6 + rng() * 4.8;
        const ry = 2.8 + rng() * 6.8;
        const sx = sp.pos.x + sp.right.x * stLat + sp.tangent.x * (rng() - 0.5) * 6;
        const sz = sp.pos.z + sp.right.z * stLat + sp.tangent.z * (rng() - 0.5) * 6;
        dummy.position.set(sx, SEA_LEVEL_Y + ry * 0.22 - 1.2, sz);
        dummy.rotation.set((rng() - 0.5) * 0.25, rng() * Math.PI * 2, (rng() - 0.5) * 0.25);
        dummy.scale.set(rs, ry, rs * (0.75 + rng() * 0.45));
        dummy.updateMatrix();
        (rng() < 0.5 ? cragMatricesA : cragMatricesB).push(dummy.matrix.clone());

        dummy.position.set(sx, SEA_LEVEL_Y + 0.09, sz);
        dummy.rotation.set(-Math.PI * 0.5, 0, rng() * Math.PI * 2);
        dummy.scale.set(rs * 3.1, rs * 3.1, 1);
        dummy.updateMatrix();
        foamRingMatrices.push(dummy.matrix.clone());
      }
    }
  }

  // Формируем 3D скалистые острова далеко в океане под каждый маяк (ДО создания InstancedMesh!)
  const lhScale = 1.22;
  const headlandPlacement: Array<{ x: number; y: number; z: number; yaw: number; scale: number }> = [];
  for (let hi = 0; hi < track.headlands.length; hi++) {
    const hs = track.headlands[hi];
    const sp = track.sampleAtS(hs);
    const lat = ROAD_HALF_WIDTH + 122 + (hi % 3) * 18;
    const lx = sp.pos.x + sp.right.x * lat;
    const lz = sp.pos.z + sp.right.z * lat;
    const ly = SEA_LEVEL_Y + 3.8;
    headlandPlacement.push({ x: lx, y: ly, z: lz, yaw: -sp.heading, scale: lhScale });

    // Центральный скалистый массив острова (уходит глубоко под воду)
    dummy.position.set(lx, SEA_LEVEL_Y + 0.55, lz);
    dummy.rotation.set(0.06, rng() * Math.PI * 2, -0.04);
    dummy.scale.set(14.5, 6.4, 13.5);
    dummy.updateMatrix();
    cragMatricesA.push(dummy.matrix.clone());

    // 4 береговых утёса-рифа по периметру острова
    for (let ri = 0; ri < 4; ri++) {
      const ang = (ri / 4) * Math.PI * 2 + rng() * 0.65;
      const rad = 9.5 + rng() * 4.0;
      const rx = lx + Math.cos(ang) * rad;
      const rz = lz + Math.sin(ang) * rad;
      const rs = 4.5 + rng() * 2.3;
      dummy.position.set(rx, SEA_LEVEL_Y - 0.15 + rng() * 1.1, rz);
      dummy.rotation.set((rng() - 0.5) * 0.25, rng() * Math.PI * 2, (rng() - 0.5) * 0.25);
      dummy.scale.set(rs * (0.9 + rng() * 0.3), rs * (0.58 + rng() * 0.32), rs * (0.85 + rng() * 0.35));
      dummy.updateMatrix();
      cragMatricesB.push(dummy.matrix.clone());

      if (ri % 2 === 0) {
        dummy.position.set(rx, SEA_LEVEL_Y + 0.10, rz);
        dummy.rotation.set(-Math.PI * 0.5, 0, rng() * Math.PI * 2);
        dummy.scale.set(rs * 3.1, rs * 3.1, 1);
        dummy.updateMatrix();
        foamRingMatrices.push(dummy.matrix.clone());
      }
    }

    // Широкое пенное кольцо прибоя вокруг всего острова
    dummy.position.set(lx, SEA_LEVEL_Y + 0.10, lz);
    dummy.rotation.set(-Math.PI * 0.5, 0, rng() * Math.PI * 2);
    dummy.scale.set(34, 34, 1);
    dummy.updateMatrix();
    foamRingMatrices.push(dummy.matrix.clone());
  }

  const addIM = (geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[], cast = true, receive = true) => {
    disposables.push(geo);
    if (mats.length === 0) return;
    const im = new THREE.InstancedMesh(geo, mat, mats.length);
    im.castShadow = cast;
    im.receiveShadow = receive;
    for (let i = 0; i < mats.length; i++) im.setMatrixAt(i, mats[i]);
    im.instanceMatrix.needsUpdate = true;
    group.add(im);
  };

  addIM(new THREE.BoxGeometry(1.75, 16.0, 2.25), concreteMat, pierMatrices, true, true);
  addIM(new THREE.BoxGeometry(ROAD_HALF_WIDTH * 2 - 0.6, 0.85, 2.0), concreteMat, capBeamMatrices, true, true);
  addIM(new THREE.BoxGeometry(0.11, 1.15, 0.11), viaductRailMat, vPostMatrices, true, true);
  addIM(new THREE.BoxGeometry(0.09, 0.09, 2.66), viaductRailMat, vRailMatrices, true, true);
  addIM(new THREE.BoxGeometry(0.09, 1.04, 0.12), postSteelMat, guardPostMatrices, true, true);
  addIM(new THREE.BoxGeometry(0.06, 0.09, 0.14), reflRedMat, guardReflMatrices, false, false);
  addIM(createSeaRockGeometry(track.seed ^ 0x101, isWinter), cragRockMat, cragMatricesA, true, true);
  addIM(createSeaRockGeometry(track.seed ^ 0x202, isWinter), cragRockMat, cragMatricesB, true, true);
  addIM(new THREE.PlaneGeometry(1, 1), foamRingMat, foamRingMatrices, false, false);

  // 6) ПЛАНИРУЕМ ПОЗИЦИИ МАЯКОВ (НА МЫСАХ) И ПРИБРЕЖНЫХ ДОМИКОВ (НА ТЕРРАСАХ СКЛОНА СЛЕВА!)
  interface HouseSlot {
    x: number; y: number; z: number; yaw: number; scale: number; variant: 0 | 1;
  }
  const houseSlots: HouseSlot[] = [];
  for (let s = 140; s < track.totalLength - 180; s += 55) {
    const cove = evalCoastalCoveFactor(s);
    if (cove < 0.42 || track.getFeatureAtS(s) !== null) continue;
    if (rng() > 0.62) continue;
    const sp = track.sampleAtS(s);
    const count = rng() < 0.48 ? 2 : 1;
    for (let k = 0; k < count; k++) {
      const lat = -(ROAD_HALF_WIDTH + 10.5 + k * 7.5 + rng() * 5.0);
      const along = (rng() - 0.5) * 26;
      const hx = sp.pos.x + sp.right.x * lat + sp.tangent.x * along;
      const hz = sp.pos.z + sp.right.z * lat + sp.tangent.z * along;
      const hy =
        sp.pos.y +
        evalCrossSectionHeight(
          s + along,
          lat,
          track.season,
          'coastal',
          null,
          true,
          track.headlands,
          track.features,
        );
      // Проверяем, чтобы домики не пересекались друг с другом
      if (houseSlots.some((o) => Math.hypot(o.x - hx, o.z - hz) < 12.0)) continue;
      const variant: 0 | 1 = rng() < 0.52 ? 0 : 1;
      const scale = 0.92 + rng() * 0.24;
      // Фасад домика смотрит на дорогу/океан
      const yaw = Math.atan2(sp.right.x, sp.right.z);
      houseSlots.push({ x: hx, y: hy - 0.15, z: hz, yaw, scale, variant });
      houseFootprints.push({ x: hx, z: hz, radius: 7.2 * scale });
    }
    if (houseSlots.length >= 28) break;
  }

  // Вращающиеся мягкие объёмные лучи маяков + гало фонаря + светящиеся окна домиков
  const lighthouseRotors: THREE.Group[] = [];
  const lighthouseBeamMats: THREE.ShaderMaterial[] = [];
  const lighthouseLanternSprites: THREE.Sprite[] = [];
  const lighthouseLanternMats: THREE.SpriteMaterial[] = [];
  const lighthouseLanternPositions: THREE.Vector3[] = [];
  const lighthouseCoreMats: THREE.MeshStandardMaterial[] = [];
  const houseWindowMats: THREE.MeshStandardMaterial[] = [];

  const lanternGlowTex = createLanternGlowTexture();
  disposables.push(lanternGlowTex);

  // Широкий объёмный световой конус маяка с мягким радиальным и дальним затуханием в морской дымке
  const beamGeo = new THREE.ConeGeometry(17.5, 185, 36, 1, true);
  beamGeo.translate(0, -92.5, 0);
  beamGeo.rotateX(Math.PI * 0.5);
  disposables.push(beamGeo);

  const buildBeaconRotor = (lx: number, ly: number, lz: number, scale: number) => {
    const lanternY = ly + 14.38 * scale;
    const rotor = new THREE.Group();
    rotor.position.set(lx, lanternY, lz);
    const beamMat = new THREE.ShaderMaterial({
      uniforms: {
        uOpacity: { value: 0.0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.FrontSide,
      vertexShader: `
        varying float vAlong;
        varying vec3 vViewPos;
        varying vec3 vViewNorm;
        varying vec3 vAxisView;
        void main() {
          vAlong = clamp(position.z / 185.0, 0.0, 1.0);
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vViewPos = mvPos.xyz;
          vViewNorm = normalize(normalMatrix * normal);
          vAxisView = normalize(mat3(modelViewMatrix) * vec3(0.0, 0.0, 1.0));
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform float uOpacity;
        varying float vAlong;
        varying vec3 vViewPos;
        varying vec3 vViewNorm;
        varying vec3 vAxisView;
        void main() {
          vec3 V = normalize(-vViewPos);
          // Мягкое затухание к боковым силуэтным краям конуса (ноль резких границ!)
          float ndv = clamp(abs(dot(normalize(vViewNorm), V)), 0.0, 1.0);
          float radial = pow(ndv, 3.2);
          // Плавное продольное растворение луча в морской дымке (ноль круглого среза на конце!)
          float nearFade = smoothstep(0.004, 0.065, vAlong);
          float farFade = pow(1.0 - vAlong, 2.75);
          // Скрываем полый торец конуса, когда луч светит прямо в камеру (в этот момент вспыхивает гало фонаря!)
          float barrelFade = 1.0 - smoothstep(0.80, 0.96, abs(dot(normalize(vAxisView), V)));
          float a = radial * nearFade * farFade * barrelFade * uOpacity;
          vec3 cCore = vec3(1.0, 0.96, 0.84);
          vec3 cMist = vec3(0.80, 0.89, 1.0);
          vec3 col = mix(cCore, cMist, smoothstep(0.06, 0.72, vAlong));
          gl_FragColor = vec4(col * a, a);
        }
      `,
    });
    const b1 = new THREE.Mesh(beamGeo, beamMat);
    b1.rotation.x = 0.018;
    const b2 = new THREE.Mesh(beamGeo, beamMat);
    b2.rotation.y = Math.PI;
    b2.rotation.x = 0.018;
    rotor.add(b1, b2);
    rotor.rotation.y = rng() * Math.PI * 2;
    group.add(rotor);

    const haloMat = new THREE.SpriteMaterial({
      map: lanternGlowTex,
      color: 0xfff0c8,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const halo = new THREE.Sprite(haloMat);
    halo.position.set(lx, lanternY, lz);
    halo.scale.set(10, 10, 1);
    group.add(halo);

    lighthouseRotors.push(rotor);
    lighthouseBeamMats.push(beamMat);
    lighthouseLanternSprites.push(halo);
    lighthouseLanternMats.push(haloMat);
    lighthouseLanternPositions.push(new THREE.Vector3(lx, lanternY, lz));
    disposables.push(beamMat, haloMat);
  };

  for (const hp of headlandPlacement) {
    buildBeaconRotor(hp.x, hp.y, hp.z, hp.scale);
  }

  // Асинхронная загрузка Bob .glb моделей (маяк и 2 типа прибрежных домиков)
  const loader = new GLTFLoader();
  const applySnowRoofTint = (obj: THREE.Object3D) => {
    obj.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.castShadow = true;
      child.receiveShadow = true;
      const nm = `${child.name} ${child.parent?.name ?? ''}`.toLowerCase();
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) {
        if (!(m instanceof THREE.MeshStandardMaterial)) continue;
        if (nm.includes('window') || m.name.toLowerCase().includes('window')) {
          m.color.setHex(0xffdfa0);
          m.emissive.setHex(0xffb64c);
          m.emissiveIntensity = 0.0;
          houseWindowMats.push(m);
        } else if (nm.includes('beacon')) {
          m.emissive.setHex(0xffe69c);
          m.emissiveIntensity = 1.6;
          lighthouseCoreMats.push(m);
        } else if (isWinter && (nm.includes('roof') || nm.includes('cupola'))) {
          m.color.lerp(new THREE.Color(0xeef4fa), 0.72);
          m.roughness = 0.90;
        }
      }
    });
  };

  loader.load('./models/coastal_lighthouse.glb', (gltf) => {
    if (disposed) return;
    for (const hp of headlandPlacement) {
      const clone = gltf.scene.clone(true);
      clone.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          if (Array.isArray(child.material)) child.material = child.material.map((m) => m.clone());
          else child.material = child.material.clone();
        }
      });
      applySnowRoofTint(clone);
      clone.position.set(hp.x, hp.y, hp.z);
      clone.rotation.set(0, hp.yaw, 0);
      clone.scale.setScalar(hp.scale);
      group.add(clone);
    }
  });

  const loadHouse = (url: string, variantIdx: 0 | 1) => {
    loader.load(url, (gltf) => {
      if (disposed) return;
      const slots = houseSlots.filter((hs) => hs.variant === variantIdx);
      for (const sl of slots) {
        const clone = gltf.scene.clone(true);
        clone.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            if (Array.isArray(child.material)) child.material = child.material.map((m) => m.clone());
            else child.material = child.material.clone();
          }
        });
        applySnowRoofTint(clone);
        clone.position.set(sl.x, sl.y, sl.z);
        clone.rotation.set(0, sl.yaw, 0);
        clone.scale.setScalar(sl.scale);
        group.add(clone);
      }
    });
  };
  loadHouse('./models/coastal_house_a.glb', 0);
  loadHouse('./models/coastal_house_b.glb', 1);

  let animTime = 0;

  return {
    group,
    houseFootprints,
    update(carPos, currentS, dt, nightFactor, fogColor, fogDensity, sunDir, skyHorizonCol) {
      animTime += dt;
      oceanUniforms.uTime.value = animTime;
      oceanUniforms.uNightFactor.value = nightFactor;
      oceanUniforms.uFogColor.value.copy(fogColor);
      oceanUniforms.uFogDensity.value = fogDensity;
      oceanUniforms.uSunDir.value.copy(sunDir).normalize();
      oceanUniforms.uSkyHorizon.value.copy(skyHorizonCol);

      foamRingTime.value = animTime;
      foamRingMat.uniforms.uNightFactor.value = nightFactor;

      // Дальние мысы следуют за позицией машины, сохраняя масштаб береговой линии
      distantCapes.position.set(carPos.x, -4, carPos.z);

      // Спокойное вращение мягких объёмных лучей маяков + вспышка ореола фонаря при проходе луча по камере
      const beaconVis = Math.max(
        THREE.MathUtils.smoothstep(nightFactor, 0.14, 0.65),
        THREE.MathUtils.smoothstep(fogDensity, 0.013, 0.022) * 0.72,
      );
      const beamOp = beaconVis * (0.095 + THREE.MathUtils.smoothstep(fogDensity, 0.008, 0.022) * 0.075);
      for (let i = 0; i < lighthouseRotors.length; i++) {
        const rotor = lighthouseRotors[i];
        rotor.rotation.y += dt * 0.65;
        lighthouseBeamMats[i].uniforms.uOpacity.value = beamOp;

        const lp = lighthouseLanternPositions[i];
        const dx = carPos.x - lp.x;
        const dz = carPos.z - lp.z;
        const dLen = Math.hypot(dx, dz) || 1;
        const bx = Math.sin(rotor.rotation.y);
        const bz = Math.cos(rotor.rotation.y);
        const dotXZ = (bx * dx + bz * dz) / dLen;
        const flash = Math.pow(Math.max(0, Math.abs(dotXZ)), 12.0);
        const haloSz = 10.0 + flash * 11.0;
        lighthouseLanternSprites[i].scale.set(haloSz, haloSz, 1);
        lighthouseLanternMats[i].opacity = beaconVis * (0.28 + flash * 0.68);
      }
      for (const m of lighthouseCoreMats) {
        m.emissiveIntensity = 0.9 + beaconVis * 5.2;
      }
      const winGlow = THREE.MathUtils.smoothstep(nightFactor, 0.20, 0.75) * 2.4;
      for (const wm of houseWindowMats) {
        wm.emissiveIntensity = winGlow;
      }

      // Коэффициент близости эстакады и шума морского прибоя (пик на низких пляжах и на эстакадах!)
      const feat = track.getFeatureAtS(currentS);
      const bridgeFactor = feat?.kind === 'viaduct' ? 1.0 : 0.0;
      const cove = evalCoastalCoveFactor(currentS);
      const oceanSurfProximity =
        bridgeFactor > 0.5 ? 0.96 : THREE.MathUtils.clamp(0.45 + cove * 0.55, 0.42, 1.0);

      return {
        tunnelFactor: 0,
        bridgeFactor,
        waterfallProximity: 0,
        tunnelLampLight: 0,
        oceanSurfProximity,
      };
    },
    dispose() {
      disposed = true;
      for (const d of disposables) d.dispose();
    },
  };
}
