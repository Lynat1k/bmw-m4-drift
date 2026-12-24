import * as THREE from 'three';
import {
  evalCrossSectionHeight,
  MOUNTAIN_BRIDGE_RAIL_LAT,
  MOUNTAIN_GUARDRAIL_LAT,
  RallyTrack,
  ROAD_HALF_WIDTH,
  Season,
} from './track';

export interface MountainEnvFactors {
  tunnelFactor: number;
  bridgeFactor: number;
  waterfallProximity: number;
  tunnelLampLight: number;
  oceanSurfProximity?: number;
}

export interface MountainStructuresController {
  group: THREE.Group;
  update: (
    carPos: THREE.Vector3,
    currentS: number,
    dt: number,
    nightFactor: number,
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

/** Процедурные PBR-текстуры трещиноватой альпийской скалы на бесшовном Voronoi + fBm (цвет + bump + Sobel normalMap + шероховатость) */
export function createMountainRockTextures(season: Season): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const isWinter = season === 'winter';
  const seedBase = isWinter ? 4019 : 7123;

  const hash2 = (ix: number, iy: number, seed: number): number => {
    let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };

  const smooth = (t: number): number => t * t * (3 - 2 * t);
  const smoothstep = (e0: number, e1: number, x: number): number => {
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

  const fbm = (u: number, v: number, seed: number): number =>
    pNoise(u, v, 8, seed) * 0.52 +
    pNoise(u, v, 16, seed + 17) * 0.30 +
    pNoise(u, v, 32, seed + 41) * 0.18;

  const voronoiRock = (
    u: number,
    v: number,
    cellsX: number,
    cellsY: number,
    seed: number,
  ): { edge: number; cellId: number; f1: number } => {
    const gx = u * cellsX;
    const gy = v * cellsY;
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const fx = gx - ix;
    const fy = gy - iy;
    let d1 = 99.0;
    let d2 = 99.0;
    let bestId = 0;
    for (let dy = -1; dy <= 1; dy++) {
      const cy = (((iy + dy) % cellsY) + cellsY) % cellsY;
      for (let dx = -1; dx <= 1; dx++) {
        const cx = (((ix + dx) % cellsX) + cellsX) % cellsX;
        const jx = 0.14 + hash2(cx, cy, seed) * 0.72;
        const jy = 0.14 + hash2(cx, cy, seed + 97) * 0.72;
        const px = dx + jx - fx;
        const py = dy + jy - fy;
        const d = Math.hypot(px, py);
        if (d < d1) {
          d2 = d1;
          d1 = d;
          bestId = hash2(cx, cy, seed + 211);
        } else if (d < d2) {
          d2 = d;
        }
      }
    }
    return { edge: d2 - d1, cellId: bestId, f1: d1 };
  };

  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const cImg = ctx.createImageData(size, size);
  const cd = cImg.data;

  const b = document.createElement('canvas');
  b.width = size;
  b.height = size;
  const btx = b.getContext('2d')!;
  const bImg = btx.createImageData(size, size);
  const bd = bImg.data;

  const r = document.createElement('canvas');
  r.width = size;
  r.height = size;
  const rtx = r.getContext('2d')!;
  const rImg = rtx.createImageData(size, size);
  const rd = rImg.data;

  const hBuf = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const off = idx * 4;

      // Многооктавное искажение координат для рваных природных трещин (никаких прямых линий!)
      const n1 = fbm(u, v, seedBase);
      const n2 = fbm(u + 0.37, v + 0.61, seedBase + 101);
      const nFine = pNoise(u, v, 64, seedBase + 307);
      const wu = u + (n1 - 0.5) * 0.085;
      const wv = v + (n2 - 0.5) * 0.085;

      // Слоистые каменные плиты (немного вытянуты по горизонтали) + вторичная сетка сколов
      const vCoarse = voronoiRock(wu, wv, 6, 8, seedBase + 11);
      const vMed = voronoiRock(wu + 0.19, wv + 0.43, 14, 18, seedBase + 53);

      const cEdge = smoothstep(0.0, 0.095, vCoarse.edge);
      const mEdge = smoothstep(0.0, 0.075, vMed.edge);
      const crevice = Math.min(1.0, cEdge * 0.65 + 0.35) * Math.min(1.0, mEdge * 0.52 + 0.48);

      // Слоистая горизонтально-диагональная осадочная структура
      const strataArg = (v * 9.0 + u * 1.4 + n1 * 1.65) * Math.PI * 2;
      const strata = Math.sin(strataArg) * 0.5 + 0.5;
      const stepStrata = smoothstep(0.18, 0.82, strata);

      const h = THREE.MathUtils.clamp(
        0.52 +
          (vCoarse.cellId - 0.5) * 0.28 +
          (vMed.cellId - 0.5) * 0.14 +
          (stepStrata - 0.5) * 0.14 +
          (n1 - 0.5) * 0.22 +
          (nFine - 0.5) * 0.10 -
          (1.0 - cEdge) * 0.36 -
          (1.0 - mEdge) * 0.18,
        0.02,
        0.98,
      );
      hBuf[idx] = h;

      // Натуральная альпийская палитра гранита/известняка (без чёрной сетки!)
      const plateVar = vCoarse.cellId;
      const warmVar = (vMed.cellId - 0.5) * 18 + (n2 - 0.5) * 20;
      const grain = (nFine - 0.5) * 20;
      let rr: number;
      let gg: number;
      let bb: number;
      if (isWinter) {
        rr = 98 + plateVar * 44 + warmVar * 0.4 + stepStrata * 10 + grain;
        gg = 106 + plateVar * 44 + warmVar * 0.45 + stepStrata * 11 + grain;
        bb = 116 + plateVar * 46 + warmVar * 0.6 + stepStrata * 13 + grain;
        // Лёгкий морозный иней на выступающих кромках
        const frost = smoothstep(0.68, 0.90, h) * smoothstep(0.42, 0.82, n2);
        rr += (214 - rr) * frost * 0.52;
        gg += (226 - gg) * frost * 0.52;
        bb += (240 - bb) * frost * 0.52;
      } else {
        rr = 122 + plateVar * 44 + warmVar * 0.95 + stepStrata * 12 + grain;
        gg = 118 + plateVar * 40 + warmVar * 0.72 + stepStrata * 10 + grain;
        bb = 108 + plateVar * 37 + warmVar * 0.42 + stepStrata * 8 + grain;
        // Альпийский мох в укрытых трещинах и влажных карманах
        const moss = (1.0 - crevice) * smoothstep(0.45, 0.78, n2) * 0.78;
        rr += (74 - rr) * moss;
        gg += (94 - gg) * moss;
        bb += (48 - bb) * moss;
      }

      // Мягкое естественное затенение (AO) в углублениях и трещинах породы
      const ao = 0.34 + 0.66 * crevice;
      cd[off] = Math.max(20, Math.min(248, Math.round(rr * ao)));
      cd[off + 1] = Math.max(20, Math.min(248, Math.round(gg * ao)));
      cd[off + 2] = Math.max(20, Math.min(248, Math.round(bb * ao)));
      cd[off + 3] = 255;

      const bv = Math.round(h * 255);
      bd[off] = bv;
      bd[off + 1] = bv;
      bd[off + 2] = bv;
      bd[off + 3] = 255;

      const rv = Math.round(THREE.MathUtils.clamp(212 + (1.0 - h) * 32 + (nFine - 0.5) * 26, 170, 250));
      rd[off] = rv;
      rd[off + 1] = rv;
      rd[off + 2] = rv;
      rd[off + 3] = 255;
    }
  }

  ctx.putImageData(cImg, 0, 0);
  btx.putImageData(bImg, 0, 0);
  rtx.putImageData(rImg, 0, 0);

  // Бесшовная касательная карта нормалей (Sobel) по буферу высот
  const nCanvas = document.createElement('canvas');
  nCanvas.width = size;
  nCanvas.height = size;
  const ntx = nCanvas.getContext('2d')!;
  const nImg = ntx.createImageData(size, size);
  const nd = nImg.data;
  const strength = 4.2;
  for (let y = 0; y < size; y++) {
    const ym = ((y - 1 + size) % size) * size;
    const yc = y * size;
    const yp = ((y + 1) % size) * size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const tl = hBuf[ym + xm];
      const tc = hBuf[ym + x];
      const tr = hBuf[ym + xp];
      const ml = hBuf[yc + xm];
      const mr = hBuf[yc + xp];
      const bl = hBuf[yp + xm];
      const bc = hBuf[yp + x];
      const br = hBuf[yp + xp];
      const gx = (tr + 2 * mr + br - (tl + 2 * ml + bl)) * strength;
      const gy = (bl + 2 * bc + br - (tl + 2 * tc + tr)) * strength;
      const gz = 1.0;
      const invL = 1.0 / Math.hypot(gx, gy, gz);
      const off = (yc + x) * 4;
      nd[off] = Math.round((-gx * invL * 0.5 + 0.5) * 255);
      nd[off + 1] = Math.round((-gy * invL * 0.5 + 0.5) * 255);
      nd[off + 2] = Math.round((gz * invL * 0.5 + 0.5) * 255);
      nd[off + 3] = 255;
    }
  }
  ntx.putImageData(nImg, 0, 0);

  const setup = (canvas: HTMLCanvasElement, isColor: boolean) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 3);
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

/** Создаёт угловатую фасеточную геометрию скальной породы с плоскими гранями сколов и AO в вершинах */
function createCraggyRockGeometry(seed: number, isWinter: boolean): THREE.BufferGeometry {
  const rng = makeRng(seed);
  const raw = new THREE.IcosahedronGeometry(1.0, 2);
  const pos = raw.getAttribute('position') as THREE.BufferAttribute;

  // 5 случайных плоскостей скола формируют резкие альпийские грани вместо круглого «картофеля»
  const planes: Array<{ x: number; y: number; z: number; freq: number; phase: number; amp: number }> = [];
  for (let i = 0; i < 5; i++) {
    const theta = rng() * Math.PI * 2;
    const phi = Math.acos(2 * rng() - 1);
    planes.push({
      x: Math.sin(phi) * Math.cos(theta),
      y: Math.cos(phi),
      z: Math.sin(phi) * Math.sin(theta),
      freq: 1.5 + rng() * 2.2,
      phase: rng() * Math.PI * 2,
      amp: 0.14 + rng() * 0.14,
    });
  }

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const len = Math.hypot(x, y, z) || 1;
    const nx = x / len;
    const ny = y / len;
    const nz = z / len;

    let disp = 1.0;
    for (let p = 0; p < planes.length; p++) {
      const pl = planes[p];
      const dot = nx * pl.x + ny * pl.y + nz * pl.z;
      const ridge = 1.0 - Math.abs(Math.sin(dot * pl.freq + pl.phase));
      disp += (ridge - 0.55) * pl.amp;
      if (dot > 0.62) {
        // Лёгкий плоский скол породы
        disp *= 0.86 + (dot - 0.62) * 0.12;
      }
    }
    // Слоистые горизонтальные ступени гранита
    const strata = Math.sin(ny * 7.2 + seed * 0.13) * 0.055;
    x = nx * (disp + strata);
    y = ny * (disp * 0.92);
    z = nz * (disp + strata);
    pos.setXYZ(i, x, y, z);
  }

  const geo = raw.toNonIndexed();
  raw.dispose();
  geo.computeVertexNormals();

  // Вершинное затемнение снизу и лёгкий снег/мох на верхних гранях (светлые тона, т.к. умножаются на rockTex.map!)
  const gp = geo.getAttribute('position') as THREE.BufferAttribute;
  const gn = geo.getAttribute('normal') as THREE.BufferAttribute;
  const colors = new Float32Array(gp.count * 3);
  const cRock = new THREE.Color(isWinter ? 0xf2f6fa : 0xf2eee6);
  const cCrevice = new THREE.Color(isWinter ? 0xaab4c2 : 0xb4ada2);
  const cTop = new THREE.Color(isWinter ? 0xffffff : 0x7a9454);
  const tmp = new THREE.Color();
  for (let i = 0; i < gp.count; i++) {
    const ny = gn.getY(i);
    const py = gp.getY(i);
    const ao = THREE.MathUtils.clamp((py + 0.95) / 1.55, 0.35, 1.0);
    tmp.copy(cCrevice).lerp(cRock, ao);
    const topBlend = THREE.MathUtils.smoothstep(ny, isWinter ? 0.50 : 0.58, isWinter ? 0.80 : 0.86);
    if (topBlend > 0.01) {
      tmp.lerp(cTop, topBlend * (isWinter ? 0.85 : 0.62));
    }
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/** Текстура старого тёмного бруса и досок деревянного горного моста */
function createWeatheredWoodTexture(isWinter: boolean): {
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

  ctx.fillStyle = isWinter ? '#5d4a3b' : '#6c4d32';
  ctx.fillRect(0, 0, size, size);
  btx.fillStyle = '#808080';
  btx.fillRect(0, 0, size, size);

  const rng = makeRng(9931);
  // Волокна древесины
  for (let i = 0; i < 420; i++) {
    const y = rng() * size;
    const h = 1 + rng() * 3.5;
    const dark = rng() < 0.62;
    ctx.fillStyle = dark ? 'rgba(32, 20, 12, 0.24)' : 'rgba(138, 108, 76, 0.16)';
    ctx.fillRect(0, y, size, h);
    btx.fillStyle = dark ? 'rgba(55, 55, 55, 0.28)' : 'rgba(165, 165, 165, 0.22)';
    btx.fillRect(0, y, size, h);
  }
  // Лёгкая изморозь по краям досок зимой
  if (isWinter) {
    const edgeG = ctx.createLinearGradient(0, 0, size, 0);
    edgeG.addColorStop(0, 'rgba(220, 232, 245, 0.45)');
    edgeG.addColorStop(0.14, 'rgba(220, 232, 245, 0.0)');
    edgeG.addColorStop(0.86, 'rgba(220, 232, 245, 0.0)');
    edgeG.addColorStop(1, 'rgba(220, 232, 245, 0.45)');
    ctx.fillStyle = edgeG;
    ctx.fillRect(0, 0, size, size);
  }

  const map = new THREE.CanvasTexture(c);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const bumpMap = new THREE.CanvasTexture(b);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  return { map, bumpMap };
}

/** Текстура мягкой водяной дымки/брызг у подножия водопада */
function createWaterfallMistTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(235, 246, 255, 0.72)');
  g.addColorStop(0.45, 'rgba(205, 226, 242, 0.34)');
  g.addColorStop(1, 'rgba(195, 218, 238, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Создаёт кольцевые силуэты далёких горных хребтов на горизонте */
function buildDistantMountainRing(isWinter: boolean): THREE.Group {
  const group = new THREE.Group();
  group.name = 'distant_mountain_ring';

  const makeRidge = (
    radius: number,
    segs: number,
    baseY: number,
    minH: number,
    maxH: number,
    seed: number,
    fogTint: number,
    withForestBand: boolean,
  ) => {
    const rng = makeRng(seed);
    const pos: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const cFog = new THREE.Color(fogTint);
    const cForestLow = new THREE.Color(isWinter ? 0x2d3b49 : 0x2b3e2e).lerp(cFog, withForestBand ? 0.28 : 0.44);
    const cForestMid = new THREE.Color(isWinter ? 0x455365 : 0x46583e).lerp(cFog, withForestBand ? 0.24 : 0.40);
    const cPeak = new THREE.Color(isWinter ? 0xe8f0f8 : 0x8a8f96).lerp(cFog, withForestBand ? 0.16 : 0.34);

    for (let i = 0; i <= segs; i++) {
      const ang = (i / segs) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const ridgeWave =
        0.5 +
        0.28 * Math.sin(ang * 7.0 + seed * 0.1) +
        0.18 * Math.cos(ang * 13.0 - seed * 0.3) +
        0.12 * Math.sin(ang * 23.0 + rng() * 0.4);
      const peakH = minH + THREE.MathUtils.clamp(ridgeWave, 0, 1) * (maxH - minH);
      const rVar = radius + (Math.sin(ang * 11.0 + seed) * 14);
      const rMid = rVar - 9;

      // Нижний край хребта (лесное подножие долины)
      pos.push(ca * (rVar - 18), baseY, sa * (rVar - 18));
      col.push(cForestLow.r, cForestLow.g, cForestLow.b);

      // Средний пояс (верхняя граница горного леса, ~55% высоты)
      pos.push(ca * rMid, baseY + peakH * 0.56, sa * rMid);
      col.push(cForestMid.r, cForestMid.g, cForestMid.b);

      // Верхний скалистый/снежный зубчатый гребень
      const uSnow = THREE.MathUtils.clamp((peakH - minH) / (maxH - minH), 0, 1);
      const pc = cForestMid.clone().lerp(cPeak, isWinter ? 0.55 + uSnow * 0.45 : 0.48 + uSnow * 0.52);
      pos.push(ca * rVar, baseY + peakH, sa * rVar);
      col.push(pc.r, pc.g, pc.b);

      if (i < segs) {
        const v0 = i * 3;
        const v1 = v0 + 1;
        const v2 = v0 + 2;
        const v3 = v0 + 3;
        const v4 = v0 + 4;
        const v5 = v0 + 5;
        idx.push(v0, v3, v1, v1, v3, v4);
        idx.push(v1, v4, v2, v2, v4, v5);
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

  group.add(makeRidge(180, 72, -32, 34, 88, 1201, isWinter ? 0x9fb2c4 : 0x8f8a84, true));
  group.add(makeRidge(255, 72, -36, 52, 118, 2407, isWinter ? 0xb4c4d4 : 0x9e9790, false));
  return group;
}

/** Собирает все 3D-сооружения «Горного серпантина»: хребты, деревянные мосты с водопадами, скальные тоннели и отбойники */
export function buildMountainStructures(
  track: RallyTrack,
  sharedRockTex?: {
    map: THREE.CanvasTexture;
    bumpMap: THREE.CanvasTexture;
    normalMap: THREE.CanvasTexture;
    roughnessMap: THREE.CanvasTexture;
  },
): MountainStructuresController {
  const group = new THREE.Group();
  group.name = 'mountain_structures_root';
  const isWinter = track.season === 'winter';
  const disposables: Array<{ dispose: () => void }> = [];

  const ownsRockTex = !sharedRockTex;
  const rockTex = sharedRockTex ?? createMountainRockTextures(track.season);
  const woodTex = createWeatheredWoodTexture(isWinter);
  const mistTex = createWaterfallMistTexture();
  if (ownsRockTex) {
    disposables.push(rockTex.map, rockTex.bumpMap, rockTex.normalMap, rockTex.roughnessMap);
  }
  disposables.push(woodTex.map, woodTex.bumpMap, mistTex);

  // 1) Далёкие горные вершины на горизонте
  const mountainRing = buildDistantMountainRing(isWinter);
  group.add(mountainRing);

  const woodMat = new THREE.MeshStandardMaterial({
    map: woodTex.map,
    bumpMap: woodTex.bumpMap,
    bumpScale: 0.06,
    roughness: 0.88,
    metalness: 0.02,
    envMapIntensity: 0.20,
  });
  const timberDarkMat = new THREE.MeshStandardMaterial({
    color: isWinter ? 0x3b3027 : 0x453222,
    roughness: 0.92,
    metalness: 0.02,
    envMapIntensity: 0.14,
  });
  const tunnelRockMat = new THREE.MeshStandardMaterial({
    map: rockTex.map,
    bumpMap: rockTex.bumpMap,
    bumpScale: 0.16,
    normalMap: rockTex.normalMap,
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughnessMap: rockTex.roughnessMap,
    color: isWinter ? 0x5c6672 : 0x6c665b,
    roughness: 0.92,
    metalness: 0.03,
    side: THREE.DoubleSide,
    envMapIntensity: 0.22,
  });
  const portalStoneMat = new THREE.MeshStandardMaterial({
    map: rockTex.map,
    bumpMap: rockTex.bumpMap,
    bumpScale: 0.14,
    normalMap: rockTex.normalMap,
    normalScale: new THREE.Vector2(1.6, 1.6),
    color: isWinter ? 0x6e7886 : 0x7a7368,
    roughness: 0.89,
    metalness: 0.03,
    envMapIntensity: 0.24,
  });
  const cragRockMat = new THREE.MeshStandardMaterial({
    map: rockTex.map,
    normalMap: rockTex.normalMap,
    normalScale: new THREE.Vector2(1.5, 1.5),
    roughnessMap: rockTex.roughnessMap,
    vertexColors: true,
    flatShading: true,
    roughness: 0.92,
    metalness: 0.02,
    envMapIntensity: 0.22,
  });
  const guardrailSteelMat = new THREE.MeshStandardMaterial({
    color: 0xc4ccd4,
    metalness: 0.78,
    roughness: 0.32,
    side: THREE.DoubleSide,
    envMapIntensity: 1.25,
  });
  const postSteelMat = new THREE.MeshStandardMaterial({
    color: 0x6a737d,
    metalness: 0.72,
    roughness: 0.45,
  });
  const reflRedMat = new THREE.MeshStandardMaterial({
    color: 0xff3b2f,
    emissive: 0xd92218,
    emissiveIntensity: 1.15,
    roughness: 0.25,
  });
  const lampHousingMat = new THREE.MeshStandardMaterial({
    color: 0x262c34,
    roughness: 0.65,
    metalness: 0.55,
  });
  const lampLensMat = new THREE.MeshStandardMaterial({
    color: 0xffcf86,
    emissive: 0xffb85c,
    emissiveIntensity: 3.2,
    roughness: 0.22,
  });
  const boulderMat = new THREE.MeshStandardMaterial({
    map: rockTex.map,
    bumpMap: rockTex.bumpMap,
    bumpScale: 0.12,
    color: isWinter ? 0x768290 : 0x666056,
    roughness: 0.90,
    metalness: 0.02,
  });
  disposables.push(
    woodMat,
    timberDarkMat,
    tunnelRockMat,
    portalStoneMat,
    cragRockMat,
    guardrailSteelMat,
    postSteelMat,
    reflRedMat,
    lampHousingMat,
    lampLensMat,
    boulderMat,
  );

  // Анимированный шейдер водопада и горного ручья
  const waterfallTimeUniform = { value: 0.0 };
  const waterfallMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: waterfallTimeUniform,
      uWinter: { value: isWinter ? 1.0 : 0.0 },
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
      uniform float uWinter;
      varying vec2 vUv;
      float wfHash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float wfNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(wfHash(i), wfHash(i + vec2(1.0, 0.0)), f.x),
          mix(wfHash(i + vec2(0.0, 1.0)), wfHash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      void main() {
        float flow = uTime * 1.95;
        vec2 uv1 = vec2(vUv.x * 5.8, vUv.y * 7.2 - flow);
        vec2 uv2 = vec2(vUv.x * 12.5 + 2.3, vUv.y * 13.5 - flow * 1.55);
        float s1 = wfNoise(uv1);
        float s2 = wfNoise(uv2);
        float streak = smoothstep(0.26, 0.86, s1 * 0.60 + s2 * 0.40);
        // Мягкие пенистые края потока и плавное растворение у верхнего и нижнего краёв (без резкого белого прямоугольника!)
        float edgeX = smoothstep(0.0, 0.22, vUv.x) * smoothstep(1.0, 0.78, vUv.x);
        float edgeY = smoothstep(0.0, 0.08, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
        float foamPool = smoothstep(0.14, 0.0, abs(vUv.y - 0.50)) * 0.48;
        float foam = clamp(streak * 0.84 + foamPool, 0.0, 1.0);
        vec3 deepCol = mix(vec3(0.14, 0.34, 0.44), vec3(0.24, 0.40, 0.52), uWinter);
        vec3 foamCol = mix(vec3(0.76, 0.87, 0.93), vec3(0.84, 0.91, 0.97), uWinter);
        vec3 col = mix(deepCol, foamCol, foam);
        float alpha = edgeX * edgeY * clamp(0.46 + foam * 0.42, 0.0, 0.88);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  disposables.push(waterfallMat);

  // Собираем инстанс-матрицы для повторяющихся элементов мостов, тоннелей и отбойников
  const dummy = new THREE.Object3D();
  const plankMatrices: THREE.Matrix4[] = [];
  const bridgePostMatrices: THREE.Matrix4[] = [];
  const bridgeRailMatrices: THREE.Matrix4[] = [];
  const trestleMatrices: THREE.Matrix4[] = [];
  const boulderMatrices: THREE.Matrix4[] = [];
  const cragMatricesA: THREE.Matrix4[] = [];
  const cragMatricesB: THREE.Matrix4[] = [];
  const talusMatrices: THREE.Matrix4[] = [];
  const tunnelLampPositions: THREE.Vector3[] = [];
  const tunnelLampMatrices: THREE.Matrix4[] = [];
  const guardPostMatrices: THREE.Matrix4[] = [];
  const guardReflMatrices: THREE.Matrix4[] = [];

  const mistPtsPos: number[] = [];
  const mistPtsSeed: number[] = [];
  const mistPtsOriginY: number[] = [];
  const bridgeMidList: number[] = [];

  const rng = makeRng(track.seed ^ 0x2c1b3c6d);

  // 2) ДЕРЕВЯННЫЕ МОСТЫ И ВОДОПАДЫ
  for (const feat of track.features) {
    if (feat.kind !== 'bridge') continue;
    const s0 = feat.sStart - 2.5;
    const s1 = feat.sEnd + 2.5;
    const sMid = (feat.sStart + feat.sEnd) * 0.5;
    bridgeMidList.push(sMid);

    // Поперечные доски настила каждые 0.44 м
    for (let s = s0; s <= s1; s += 0.44) {
      const sp = track.sampleAtS(s);
      dummy.position.set(sp.pos.x, sp.pos.y - 0.04, sp.pos.z);
      dummy.rotation.set(0, -sp.heading, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      plankMatrices.push(dummy.matrix.clone());
    }

    // Деревянные стойки, двойные перила и опоры в ущелье
    const railStep = 2.4;
    for (let s = s0; s <= s1; s += railStep) {
      const sp = track.sampleAtS(s);
      for (const side of [-1, 1] as const) {
        const lat = side * MOUNTAIN_BRIDGE_RAIL_LAT;
        const px = sp.pos.x + sp.right.x * lat;
        const pz = sp.pos.z + sp.right.z * lat;
        // Стойка перил
        dummy.position.set(px, sp.pos.y + 0.54, pz);
        dummy.rotation.set(0, -sp.heading, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        bridgePostMatrices.push(dummy.matrix.clone());

        // Продольные перила и отбойный брус к следующему шагу
        if (s + railStep <= s1 + 0.1) {
          const spN = track.sampleAtS(Math.min(s1, s + railStep));
          const nx = spN.pos.x + spN.right.x * lat;
          const nz = spN.pos.z + spN.right.z * lat;
          const segLen = Math.hypot(nx - px, nz - pz) + 0.08;
          const mx = (px + nx) * 0.5;
          const my = (sp.pos.y + spN.pos.y) * 0.5;
          const mz = (pz + nz) * 0.5;
          const yaw = Math.atan2(-(nx - px), nz - pz);
          for (const hOff of [0.24, 0.62, 0.98]) {
            dummy.position.set(mx, my + hOff, mz);
            dummy.rotation.set(0, -yaw, 0);
            dummy.scale.set(1, hOff === 0.24 ? 1.55 : 1.0, segLen / 2.4);
            dummy.updateMatrix();
            bridgeRailMatrices.push(dummy.matrix.clone());
          }
        }
      }

      // Опорные брёвна эстакады в глубину оврага каждые ~4.8 м
      if (s > feat.sStart + 2 && s < feat.sEnd - 2 && Math.round((s - s0) / railStep) % 2 === 0) {
        for (const side of [-1, -0.35, 0.35, 1] as const) {
          const lat = side * (ROAD_HALF_WIDTH - 0.15);
          dummy.position.set(sp.pos.x + sp.right.x * lat, sp.pos.y - 5.6, sp.pos.z + sp.right.z * lat);
          dummy.rotation.set(0, -sp.heading, side * 0.06);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          trestleMatrices.push(dummy.matrix.clone());
        }
      }
    }

    // ВОДОПАД И ГОРНЫЙ РУЧЕЙ ПОД МОСТОМ (идёт плавным S-каскадом прямо в открытой скальной нише!)
    const spM = track.sampleAtS(sMid);
    const wfHalfW = 3.8 + rng() * 0.8;
    const wfPath: Array<{ lat: number; yOff: number }> = [
      { lat: -(ROAD_HALF_WIDTH + 9.8), yOff: 21.5 },
      { lat: -(ROAD_HALF_WIDTH + 7.5), yOff: 14.0 },
      { lat: -(ROAD_HALF_WIDTH + 5.2), yOff: 6.0 },
      { lat: -(ROAD_HALF_WIDTH + 3.4), yOff: -2.0 },
      { lat: -(ROAD_HALF_WIDTH + 2.0), yOff: -9.2 },
      { lat: 0.0, yOff: -10.0 },
      { lat: +(ROAD_HALF_WIDTH + 2.0), yOff: -10.4 },
      { lat: +(ROAD_HALF_WIDTH + 9.0), yOff: -11.6 },
      { lat: +(ROAD_HALF_WIDTH + 18.0), yOff: -13.2 },
      { lat: +(ROAD_HALF_WIDTH + 26.0), yOff: -14.8 },
    ];
    const wfPos: number[] = [];
    const wfUv: number[] = [];
    const wfIdx: number[] = [];
    for (let i = 0; i < wfPath.length; i++) {
      const pt = wfPath[i];
      const v = i / (wfPath.length - 1);
      const widen = i >= 4 ? 1.0 + (i - 4) * 0.14 : 1.0;
      const hw = wfHalfW * widen;
      const cx = spM.pos.x + spM.right.x * pt.lat;
      const cz = spM.pos.z + spM.right.z * pt.lat;
      const cy = spM.pos.y + pt.yOff;
      wfPos.push(
        cx - spM.tangent.x * hw, cy, cz - spM.tangent.z * hw,
        cx + spM.tangent.x * hw, cy, cz + spM.tangent.z * hw,
      );
      wfUv.push(0, v, 1, v);
      if (i < wfPath.length - 1) {
        const a = i * 2;
        wfIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const wfGeo = new THREE.BufferGeometry();
    wfGeo.setAttribute('position', new THREE.Float32BufferAttribute(wfPos, 3));
    wfGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wfUv, 2));
    wfGeo.setIndex(wfIdx);
    wfGeo.computeVertexNormals();
    const wfMesh = new THREE.Mesh(wfGeo, waterfallMat);
    wfMesh.renderOrder = 2;
    group.add(wfMesh);
    disposables.push(wfGeo);

    // Обрамляющие валуны вдоль водопада и ущелья
    for (let k = 0; k < 10; k++) {
      const sideSign = k % 2 === 0 ? -1 : 1;
      const lat = -(ROAD_HALF_WIDTH + 3.2 + rng() * 6.5);
      const along = sideSign * (wfHalfW + 0.8 + rng() * 2.2);
      const bScale = 1.1 + rng() * 1.9;
      const bY = spM.pos.y + evalCrossSectionHeight(sMid + along, lat, track.season, 'mountain', feat, true);
      dummy.position.set(
        spM.pos.x + spM.right.x * lat + spM.tangent.x * along,
        bY + bScale * 0.28,
        spM.pos.z + spM.right.z * lat + spM.tangent.z * along,
      );
      dummy.rotation.set(rng() * 3, rng() * 6, rng() * 3);
      dummy.scale.set(bScale, bScale * (0.65 + rng() * 0.55), bScale * (0.85 + rng() * 0.45));
      dummy.updateMatrix();
      boulderMatrices.push(dummy.matrix.clone());
    }

    // Облако водяных брызг и тумана вокруг падающего водопада и моста
    for (let m = 0; m < 44; m++) {
      const lat = -(ROAD_HALF_WIDTH + 0.8 + rng() * 4.5) + (rng() - 0.35) * 4.0;
      const along = (rng() - 0.5) * (wfHalfW * 2.4);
      const oy = spM.pos.y - 8.5 + rng() * 10.5;
      mistPtsPos.push(
        spM.pos.x + spM.right.x * lat + spM.tangent.x * along,
        oy,
        spM.pos.z + spM.right.z * lat + spM.tangent.z * along,
      );
      mistPtsOriginY.push(oy);
      mistPtsSeed.push(rng());
    }
  }

  // 3) СКАЛЬНЫЕ ТОННЕЛИ В ГОРЕ
  for (const feat of track.features) {
    if (feat.kind !== 'tunnel') continue;
    const step = 2.5;
    const archPts = 11;
    const halfSpan = ROAD_HALF_WIDTH + 0.86;
    const wallH = 6.2;

    // Внутренний каменный свод тоннеля
    const tPos: number[] = [];
    const tUv: number[] = [];
    const tIdx: number[] = [];
    let rowIdx = 0;
    for (let s = feat.sStart; s <= feat.sEnd + 0.01; s += step) {
      const cs = Math.min(feat.sEnd, s);
      const sp = track.sampleAtS(cs);
      const vCoord = (cs - feat.sStart) / 6.0;
      for (let a = 0; a < archPts; a++) {
        const u = a / (archPts - 1);
        const ang = u * Math.PI;
        const lat = -Math.cos(ang) * halfSpan;
        const jag =
          a > 0 && a < archPts - 1
            ? Math.sin(cs * 0.45 + a * 1.9) * 0.16 + Math.cos(cs * 0.8 - a * 1.3) * 0.08
            : 0;
        const yOff = Math.sin(ang) * wallH + jag;
        tPos.push(
          sp.pos.x + sp.right.x * lat,
          sp.pos.y + yOff - 0.15,
          sp.pos.z + sp.right.z * lat,
        );
        tUv.push(u * 2.0, vCoord);
      }
      if (rowIdx > 0) {
        const r0 = (rowIdx - 1) * archPts;
        const r1 = rowIdx * archPts;
        for (let a = 0; a < archPts - 1; a++) {
          tIdx.push(r0 + a, r1 + a, r0 + a + 1, r0 + a + 1, r1 + a, r1 + a + 1);
        }
      }
      rowIdx++;
    }
    const tGeo = new THREE.BufferGeometry();
    tGeo.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
    tGeo.setAttribute('uv', new THREE.Float32BufferAttribute(tUv, 2));
    tGeo.setIndex(tIdx);
    tGeo.computeVertexNormals();
    const tMesh = new THREE.Mesh(tGeo, tunnelRockMat);
    tMesh.castShadow = true;
    tMesh.receiveShadow = true;
    group.add(tMesh);
    disposables.push(tGeo);

    // Внешний массив скалы над крышей тоннеля: органично облегает арки порталов (без плоской прямоугольной стены!)
    const capPos: number[] = [];
    const capUv: number[] = [];
    const capIdx: number[] = [];
    const capCols = 8;
    const capLatList = [-20, -13, -7.8, -3.5, 0, 3.5, 6.0, 8.2];
    const capHInland = [24, 21.5, 16.5, 14.5, 14.0, 11.8, 6.5, -8.0];
    const sCap0 = feat.sStart - 1.0;
    const sCap1 = feat.sEnd + 1.0;
    let cRow = 0;
    for (let s = sCap0; s <= sCap1 + 0.01; s += 3.0) {
      const cs = Math.max(0, Math.min(track.totalLength, Math.min(sCap1, s)));
      const sp = track.sampleAtS(cs);
      const endDist = Math.min(cs - sCap0, sCap1 - cs);
      const endU = THREE.MathUtils.clamp(endDist / 8.0, 0, 1);
      const capLift = endU * endU * (3 - 2 * endU);
      for (let ci = 0; ci < capCols; ci++) {
        const lat = capLatList[ci];
        let yVal: number;
        if (lat >= -8.0 && lat <= 6.2) {
          const archR = halfSpan + 1.35;
          const archY = Math.sqrt(Math.max(0, 1 - Math.min(1, Math.pow(lat / archR, 2)))) * (wallH + 0.35);
          const noise = endU > 0.15 ? Math.sin(cs * 0.14 + ci * 1.4) * 1.15 * endU : 0;
          yVal = archY + (Math.max(archY, capHInland[ci]) - archY) * capLift + noise;
        } else if (lat > 6.0) {
          const noise = Math.sin(cs * 0.16 + ci * 1.1) * 0.85;
          yVal = THREE.MathUtils.lerp(-4.5, capHInland[ci], 0.35 + 0.65 * capLift) + noise;
        } else {
          const noise = Math.sin(cs * 0.12 + ci * 1.6) * 1.4;
          yVal = capHInland[ci] * (0.72 + 0.28 * capLift) + noise;
        }
        capPos.push(
          sp.pos.x + sp.right.x * lat,
          sp.pos.y + yVal,
          sp.pos.z + sp.right.z * lat,
        );
        capUv.push(ci * 0.72, (cs - sCap0) / 10.0);
      }
      if (cRow > 0) {
        const r0 = (cRow - 1) * capCols;
        const r1 = cRow * capCols;
        for (let ci = 0; ci < capCols - 1; ci++) {
          capIdx.push(r0 + ci, r0 + ci + 1, r1 + ci, r0 + ci + 1, r1 + ci + 1, r1 + ci);
        }
      }
      cRow++;
    }
    const capGeo = new THREE.BufferGeometry();
    capGeo.setAttribute('position', new THREE.Float32BufferAttribute(capPos, 3));
    capGeo.setAttribute('uv', new THREE.Float32BufferAttribute(capUv, 2));
    capGeo.setIndex(capIdx);
    capGeo.computeVertexNormals();
    const capMesh = new THREE.Mesh(capGeo, portalStoneMat);
    capMesh.castShadow = true;
    capMesh.receiveShadow = true;
    group.add(capMesh);
    disposables.push(capGeo);

    // Массивные каменные арки порталов + 3D-глыбы валунов вокруг входа/выхода (органично вписывают тоннель в скалу!)
    const portalGeo = new THREE.TorusGeometry(halfSpan + 0.45, 0.92, 6, 16, Math.PI);
    disposables.push(portalGeo);
    for (const ps of [feat.sStart, feat.sEnd]) {
      const sp = track.sampleAtS(ps);
      const portal = new THREE.Mesh(portalGeo, portalStoneMat);
      portal.position.set(sp.pos.x, sp.pos.y - 0.1, sp.pos.z);
      portal.rotation.set(0, -sp.heading, 0);
      portal.scale.set(1.0, (wallH + 0.35) / (halfSpan + 0.45), 1.65);
      portal.castShadow = true;
      portal.receiveShadow = true;
      group.add(portal);

      // Убираем парящие «бусы» из валунов; встраиваем крупные 3D-скальные глыбы по внешним флангам и над сводом портала!
      for (let k = 0; k < 10; k++) {
        let lat: number;
        let yOff: number;
        let sx: number;
        let sy: number;
        let sz: number;
        if (k < 4) {
          // Левый скальный контрфорс
          lat = -(halfSpan + 2.4 + rng() * 3.8);
          yOff = 1.6 + k * 2.8 + rng() * 1.4;
          sx = 2.0 + rng() * 1.6;
          sy = 2.2 + rng() * 2.2;
          sz = 2.0 + rng() * 1.8;
        } else if (k < 8) {
          // Гребень над аркой тоннеля (естественный вырез в скале!)
          lat = -4.2 + (k - 4) * 2.9 + (rng() - 0.5) * 0.9;
          yOff = wallH + 2.4 + (1 - Math.abs(lat) / 6.5) * 2.2 + rng() * 1.3;
          sx = 2.1 + rng() * 1.5;
          sy = 1.6 + rng() * 1.7;
          sz = 1.9 + rng() * 1.8;
        } else {
          // Правая внешняя опора портала (в стороне от проезжей части!)
          lat = halfSpan + 1.9 + rng() * 2.1;
          yOff = 1.0 + (k - 8) * 2.6 + rng() * 0.9;
          sx = 1.6 + rng() * 1.1;
          sy = 2.0 + rng() * 1.8;
          sz = 1.8 + rng() * 1.5;
        }
        const along = (ps === feat.sStart ? -0.4 : 0.4) + (rng() - 0.5) * 1.4;
        dummy.position.set(
          sp.pos.x + sp.right.x * lat + sp.tangent.x * along,
          sp.pos.y + yOff,
          sp.pos.z + sp.right.z * lat + sp.tangent.z * along,
        );
        dummy.rotation.set((rng() - 0.5) * 0.6, -sp.heading + rng() * Math.PI * 2, (rng() - 0.5) * 0.45);
        dummy.scale.set(sx, sy, sz);
        dummy.updateMatrix();
        (k % 2 === 0 ? cragMatricesA : cragMatricesB).push(dummy.matrix.clone());
      }
    }

    // Тёплые натриевые лампы под сводом тоннеля каждые 14 м (горят и днём, и ночью!)
    for (let ls = feat.sStart + 7; ls <= feat.sEnd - 6; ls += 14) {
      const sp = track.sampleAtS(ls);
      const pos = new THREE.Vector3(sp.pos.x, sp.pos.y + wallH - 0.32, sp.pos.z);
      tunnelLampPositions.push(pos);
      dummy.position.copy(pos);
      dummy.rotation.set(0, -sp.heading, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      tunnelLampMatrices.push(dummy.matrix.clone());
    }
  }

  // 3б) РЕАЛЬНЫЕ 3D-СКАЛЬНЫЕ ВЫСТУПЫ, КАРНИЗЫ И ОСЫПЬ ВДОЛЬ ЛЕВОЙ СТЕНЫ ГОРЫ
  const inBridgeSpan = (s: number, pad: number) =>
    track.features.some((f) => f.kind === 'bridge' && s >= f.sStart - pad && s <= f.sEnd + pad);
  const inTunnelSpan = (s: number, pad: number) =>
    track.features.some((f) => f.kind === 'tunnel' && s >= f.sStart - pad && s <= f.sEnd + pad);

  for (let s = 8; s < track.totalLength - 8; s += 3.4) {
    if (inBridgeSpan(s, 10) || inTunnelSpan(s, 2)) continue;
    const sp = track.sampleAtS(s);
    const feat = track.getFeatureAtS(s);

    // Ярус 1: массивные заземлённые вертикальные контрфорсы прямо в основании стены скалы (перекрываются без «парящих» зазоров!)
    {
      const sx = 1.35 + rng() * 1.15;
      const sy = 2.6 + rng() * 3.4;
      const sz = 3.2 + rng() * 3.4;
      const safeLat = -(ROAD_HALF_WIDTH + 1.12 + sx * 0.92 + rng() * 0.65);
      const hSurf = evalCrossSectionHeight(s, safeLat, track.season, 'mountain', feat, true);
      const along = (rng() - 0.5) * 2.4;
      dummy.position.set(
        sp.pos.x + sp.right.x * safeLat + sp.tangent.x * along,
        sp.pos.y + hSurf * 0.62 + sy * 0.12 - 0.35,
        sp.pos.z + sp.right.z * safeLat + sp.tangent.z * along,
      );
      dummy.rotation.set((rng() - 0.5) * 0.32, -sp.heading + (rng() - 0.5) * 0.9, (rng() - 0.5) * 0.25);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      (Math.floor(s) % 2 === 0 ? cragMatricesA : cragMatricesB).push(dummy.matrix.clone());
    }

    // Ярус 2: крупные скальные выступы выше по склону
    if (rng() < 0.55) {
      const sx = 1.8 + rng() * 1.2;
      const sy = 2.4 + rng() * 1.8;
      const sz = 2.8 + rng() * 2.0;
      const lat2 = -(ROAD_HALF_WIDTH + 4.2 + rng() * 3.6);
      const hSurf2 = evalCrossSectionHeight(s, lat2, track.season, 'mountain', feat, true);
      const along = (rng() - 0.5) * 3.0;
      dummy.position.set(
        sp.pos.x + sp.right.x * lat2 + sp.tangent.x * along,
        sp.pos.y + hSurf2 - sy * 0.32,
        sp.pos.z + sp.right.z * lat2 + sp.tangent.z * along,
      );
      dummy.rotation.set((rng() - 0.5) * 0.38, -sp.heading + (rng() - 0.5) * 1.4, (rng() - 0.5) * 0.28);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      (Math.floor(s) % 2 === 0 ? cragMatricesB : cragMatricesA).push(dummy.matrix.clone());
    }

    // Мелкие угловатые камни-осыпь у подножия левой скалы в кювете
    if (rng() < 0.36) {
      const ts = 0.28 + rng() * 0.27;
      const tLat = -(ROAD_HALF_WIDTH + 0.98 + rng() * 0.55);
      const th = evalCrossSectionHeight(s, tLat, track.season, 'mountain', feat, true);
      const along = (rng() - 0.5) * 3.2;
      dummy.position.set(
        sp.pos.x + sp.right.x * tLat + sp.tangent.x * along,
        sp.pos.y + th + ts * 0.12,
        sp.pos.z + sp.right.z * tLat + sp.tangent.z * along,
      );
      dummy.rotation.set(rng() * 3.1, rng() * 6.2, rng() * 3.1);
      dummy.scale.set(ts * (0.9 + rng() * 0.5), ts * (0.55 + rng() * 0.45), ts * (0.9 + rng() * 0.5));
      dummy.updateMatrix();
      talusMatrices.push(dummy.matrix.clone());
    }
  }

  // 4) МЕТАЛЛИЧЕСКИЕ ОТБОЙНИКИ (W-BEAM GUARDRAILS) НА КРУТЫХ ПОВОРОТАХ И ПОДХОДАХ К МОСТАМ
  const railPos: number[] = [];
  const railUv: number[] = [];
  const railIdx: number[] = [];
  let gVertOffset = 0;
  // Профиль гофрированной W-балки (5 точек по высоте от +0.44 до +0.76 м)
  const wProfile: Array<[number, number]> = [
    [0.0, 0.44],
    [-0.06, 0.52],
    [0.02, 0.60],
    [-0.06, 0.68],
    [0.0, 0.76],
  ];
  for (const span of track.guardrails) {
    const segStep = 2.0;
    const pCount = wProfile.length;
    let row = 0;
    for (let s = span.sStart; s <= span.sEnd + 0.01; s += segStep) {
      const cs = Math.min(span.sEnd, s);
      const sp = track.sampleAtS(cs);
      const baseLat = MOUNTAIN_GUARDRAIL_LAT;
      // Слегка отогнутый наружу конец отбойника на начале и конце секции (синхронно с физикой!)
      const endDist = Math.min(cs - span.sStart, span.sEnd - cs);
      const flare = endDist < 2.4 ? (1 - endDist / 2.4) * 0.18 : 0;

      for (let pi = 0; pi < pCount; pi++) {
        const lat = baseLat + wProfile[pi][0] + flare;
        const yOff = wProfile[pi][1];
        railPos.push(
          sp.pos.x + sp.right.x * lat,
          sp.pos.y + yOff,
          sp.pos.z + sp.right.z * lat,
        );
        railUv.push(cs / 4.0, pi / (pCount - 1));
      }
      if (row > 0) {
        const r0 = gVertOffset + (row - 1) * pCount;
        const r1 = gVertOffset + row * pCount;
        for (let pi = 0; pi < pCount - 1; pi++) {
          railIdx.push(r0 + pi, r0 + pi + 1, r1 + pi, r0 + pi + 1, r1 + pi + 1, r1 + pi);
        }
      }
      row++;
    }
    gVertOffset += row * pCount;

    // Стальные стойки каждые 2.5 м (углублены на 0.24 м в грунтовую обочину!) и красные светоотражатели каждые 5 м
    let pIdx = 0;
    for (let s = span.sStart; s <= span.sEnd; s += 2.5) {
      const sp = track.sampleAtS(s);
      const lat = MOUNTAIN_GUARDRAIL_LAT + 0.08;
      dummy.position.set(sp.pos.x + sp.right.x * lat, sp.pos.y + 0.28, sp.pos.z + sp.right.z * lat);
      dummy.rotation.set(0, -sp.heading, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      guardPostMatrices.push(dummy.matrix.clone());

      if (pIdx % 2 === 0) {
        const rLat = MOUNTAIN_GUARDRAIL_LAT - 0.05;
        dummy.position.set(sp.pos.x + sp.right.x * rLat, sp.pos.y + 0.60, sp.pos.z + sp.right.z * rLat);
        dummy.rotation.set(0, -sp.heading, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        guardReflMatrices.push(dummy.matrix.clone());
      }
      pIdx++;
    }
  }
  if (railPos.length > 0) {
    const railGeo = new THREE.BufferGeometry();
    railGeo.setAttribute('position', new THREE.Float32BufferAttribute(railPos, 3));
    railGeo.setAttribute('uv', new THREE.Float32BufferAttribute(railUv, 2));
    railGeo.setIndex(railIdx);
    railGeo.computeVertexNormals();
    const railMesh = new THREE.Mesh(railGeo, guardrailSteelMat);
    railMesh.castShadow = true;
    railMesh.receiveShadow = true;
    group.add(railMesh);
    disposables.push(railGeo);
  }

  // Хелпер создания InstancedMesh
  const addIM = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    mats: THREE.Matrix4[],
    cast = true,
    receive = true,
  ) => {
    disposables.push(geo);
    if (mats.length === 0) return;
    const im = new THREE.InstancedMesh(geo, mat, mats.length);
    im.castShadow = cast;
    im.receiveShadow = receive;
    for (let i = 0; i < mats.length; i++) im.setMatrixAt(i, mats[i]);
    im.instanceMatrix.needsUpdate = true;
    group.add(im);
  };

  addIM(new THREE.BoxGeometry(ROAD_HALF_WIDTH * 2 + 1.04, 0.14, 0.39), woodMat, plankMatrices, true, true);
  addIM(new THREE.BoxGeometry(0.14, 1.12, 0.14), timberDarkMat, bridgePostMatrices, true, true);
  addIM(new THREE.BoxGeometry(0.12, 0.11, 2.48), woodMat, bridgeRailMatrices, true, true);
  addIM(new THREE.BoxGeometry(0.32, 11.2, 0.32), timberDarkMat, trestleMatrices, true, true);
  addIM(new THREE.DodecahedronGeometry(1.0, 1), boulderMat, boulderMatrices, true, true);
  const cragGeoA = createCraggyRockGeometry(track.seed ^ 0x1337, isWinter);
  const cragGeoB = createCraggyRockGeometry(track.seed ^ 0x7331, isWinter);
  addIM(cragGeoA, cragRockMat, cragMatricesA, true, true);
  addIM(cragGeoB, cragRockMat, cragMatricesB, true, true);
  addIM(cragGeoA, cragRockMat, talusMatrices, true, true);
  addIM(new THREE.BoxGeometry(0.09, 1.04, 0.12), postSteelMat, guardPostMatrices, true, true);
  addIM(new THREE.BoxGeometry(0.06, 0.09, 0.14), reflRedMat, guardReflMatrices, false, false);

  // Светильники на сводах тоннелей
  addIM(new THREE.BoxGeometry(1.65, 0.14, 0.32), lampHousingMat, tunnelLampMatrices, false, false);
  const lensMats = tunnelLampMatrices.map((m) => {
    const c = m.clone();
    const t = new THREE.Matrix4().makeTranslation(0, -0.09, 0);
    return c.multiply(t);
  });
  addIM(new THREE.BoxGeometry(1.42, 0.06, 0.22), lampLensMat, lensMats, false, false);

  // Пул из 3 тёплых PointLight внутри ближайшего тоннеля
  const pooledTunnelLights: THREE.PointLight[] = [];
  for (let i = 0; i < 3; i++) {
    const pl = new THREE.PointLight(0xffad4e, 0, 26, 1.45);
    group.add(pl);
    pooledTunnelLights.push(pl);
  }

  // Водяная дымка / брызги водопадов
  const mistGeo = new THREE.BufferGeometry();
  const mistPosArr = new Float32Array(mistPtsPos);
  mistGeo.setAttribute('position', new THREE.BufferAttribute(mistPosArr, 3));
  const mistMat = new THREE.PointsMaterial({
    map: mistTex,
    size: 4.2,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    color: isWinter ? 0xe0eef8 : 0xeaf4fa,
  });
  const mistPoints = new THREE.Points(mistGeo, mistMat);
  mistPoints.frustumCulled = false;
  mistPoints.renderOrder = 3;
  group.add(mistPoints);
  disposables.push(mistGeo, mistMat);

  let animTime = 0;
  let ringY = 0;
  let ringInit = false;

  return {
    group,
    update(carPos, currentS, dt, _nightFactor) {
      animTime += dt;
      waterfallTimeUniform.value = animTime;

      // Далёкие горы плавно сопровождают машину в XZ, сохраняя масштаб высоты
      if (!ringInit) {
        ringY = carPos.y - 16;
        ringInit = true;
      } else {
        ringY += (carPos.y - 16 - ringY) * Math.min(1, dt * 1.5);
      }
      mountainRing.position.set(carPos.x, ringY, carPos.z);

      // Анимация поднимающейся водяной пыли водопадов
      if (mistPtsOriginY.length > 0) {
        const attr = mistGeo.getAttribute('position') as THREE.BufferAttribute;
        const arr = attr.array as Float32Array;
        for (let i = 0; i < mistPtsOriginY.length; i++) {
          const phase = (animTime * 0.42 + mistPtsSeed[i]) % 1.0;
          arr[i * 3 + 1] = mistPtsOriginY[i] + phase * 5.2;
        }
        attr.needsUpdate = true;
      }

      // Коэффициенты нахождения в тоннеле, на мосту и у водопада
      let tunnelFactor = 0;
      let bridgeFactor = 0;
      for (let i = 0; i < track.features.length; i++) {
        const f = track.features[i];
        if (f.kind === 'tunnel') {
          if (currentS >= f.sStart - 7 && currentS <= f.sEnd + 7) {
            const inner = Math.min(currentS - (f.sStart - 7), f.sEnd + 7 - currentS);
            const tf = THREE.MathUtils.clamp(inner / 9.0, 0, 1);
            if (tf > tunnelFactor) tunnelFactor = tf;
          }
        } else if (f.kind === 'bridge') {
          if (currentS >= f.sStart && currentS <= f.sEnd) {
            bridgeFactor = 1.0;
          }
        }
      }

      let waterfallProximity = 0;
      for (let i = 0; i < bridgeMidList.length; i++) {
        const d = Math.abs(currentS - bridgeMidList[i]);
        const prox = 1.0 - THREE.MathUtils.smoothstep(d, 8, 65);
        if (prox > waterfallProximity) waterfallProximity = prox;
      }

      // Перекидываем 3 тёплых света на ближайшие лампы тоннеля
      let tunnelLampLight = 0;
      const bestIdx = [-1, -1, -1];
      const bestD = [Infinity, Infinity, Infinity];
      for (let i = 0; i < tunnelLampPositions.length; i++) {
        const d = tunnelLampPositions[i].distanceTo(carPos);
        if (d > 75) continue;
        for (let k = 0; k < 3; k++) {
          if (d < bestD[k]) {
            for (let m = 2; m > k; m--) {
              bestD[m] = bestD[m - 1];
              bestIdx[m] = bestIdx[m - 1];
            }
            bestD[k] = d;
            bestIdx[k] = i;
            break;
          }
        }
      }
      for (let k = 0; k < 3; k++) {
        const pl = pooledTunnelLights[k];
        if (bestIdx[k] >= 0) {
          const p = tunnelLampPositions[bestIdx[k]];
          pl.position.set(p.x, p.y - 0.35, p.z);
          pl.intensity = 22.0;
          if (k === 0) {
            tunnelLampLight = THREE.MathUtils.clamp(1.0 - bestD[0] / 28.0, 0, 1) * 0.92;
          }
        } else {
          pl.intensity = 0;
        }
      }

      return { tunnelFactor, bridgeFactor, waterfallProximity, tunnelLampLight };
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}
