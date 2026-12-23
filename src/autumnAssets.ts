import * as THREE from 'three';
import { evalCrossSectionHeight, RallyTrack, ROAD_HALF_WIDTH } from './track';

/**
 * Высокодетализированные PBR-текстуры настоящего мокрого осеннего асфальтобетона:
 * - выраженная зернистая структура щебня и битума (НЕ гладкое стекло!),
 * - извилистые трещины, заплатки и следы износа,
 * - настоящая normalMap (по Собелю из карты высот щебня и трещин),
 * - резкий контраст между шероховатым мокрым асфальтом и отдельными зеркальными лужами!
 */
export function createAutumnRoadTextures(withBakedLeaves = true): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  normalMap: THREE.DataTexture;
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

  let rng = 133742;
  const rand = () => {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    return rng / 4294967296;
  };

  // 1) Однородный натуральный крупнозернистый мокрый асфальтобетон (БЕЗ повторяющихся пятен и заплаток!)
  const colImg = ctx.createImageData(size, size);
  const roughImg = rtx.createImageData(size, size);
  const bumpImg = btx.createImageData(size, size);
  const heightF = new Float32Array(size * size);

  // Тайлящаяся среднезернистая сетка (64×64 и 256×256) для натурального гравия без «белого шума»
  const mkGrid = (n: number) => {
    const g = new Float32Array(n * n);
    for (let i = 0; i < g.length; i++) g[i] = rand();
    return g;
  };
  const g64 = mkGrid(64);
  const g256 = mkGrid(256);
  const sampleGrid = (grid: Float32Array, n: number, u: number, v: number) => {
    const gx = u * n;
    const gy = v * n;
    const x0 = Math.floor(gx) & (n - 1);
    const y0 = Math.floor(gy) & (n - 1);
    const x1 = (x0 + 1) & (n - 1);
    const y1 = (y0 + 1) & (n - 1);
    const fx = gx - Math.floor(gx);
    const fy = gy - Math.floor(gy);
    const a = grid[y0 * n + x0];
    const bVal = grid[y0 * n + x1];
    const cVal = grid[y1 * n + x0];
    const dVal = grid[y1 * n + x1];
    return (a + (bVal - a) * fx) * (1 - fy) + (cVal + (dVal - cVal) * fx) * fy;
  };

  const cData = colImg.data;
  const rData = roughImg.data;
  const bData = bumpImg.data;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const n1 = sampleGrid(g64, 64, u, v);
      const n2 = sampleGrid(g256, 256, u, v);
      const fine = rand();
      // Сбалансированная натуральная фактура щебня (хорошо читается, но не «искрит белой пеной» против солнца!)
      const h = n1 * 0.30 + n2 * 0.44 + fine * 0.26;
      heightF[idx] = h;

      // Благородный тёмно-серый мокрый асфальт (#25292f .. #484e56)
      const base = 36 + (n1 - 0.5) * 18 + (n2 - 0.5) * 26 + (fine - 0.5) * 20;
      const clamped = Math.max(22, Math.min(86, base));
      const p4 = idx * 4;
      cData[p4] = clamped * 0.97;
      cData[p4 + 1] = clamped * 1.0;
      cData[p4 + 2] = clamped * 1.04;
      cData[p4 + 3] = 255;

      // Равномерная шероховатость мокрого асфальта (0.48..0.68) — лужи добавляются МИРОВЫМ неповторяющимся шумом в шейдере!
      const rv = Math.max(115, Math.min(185, 148 + (n2 - 0.5) * 34 + (fine - 0.5) * 18));
      rData[p4] = rv;
      rData[p4 + 1] = rv;
      rData[p4 + 2] = rv;
      rData[p4 + 3] = 255;

      const bv = Math.max(0, Math.min(255, Math.round(h * 255)));
      bData[p4] = bv;
      bData[p4 + 1] = bv;
      bData[p4 + 2] = bv;
      bData[p4 + 3] = 255;
    }
  }
  ctx.putImageData(colImg, 0, 0);
  rtx.putImageData(roughImg, 0, 0);
  btx.putImageData(bumpImg, 0, 0);

  // 2) Деликатные продольные колеи износа от шин (мягкие, НЕ яркие пятна!)
  const drawWetTrack = (cx: number, halfW: number) => {
    const g = ctx.createLinearGradient(cx - halfW, 0, cx + halfW, 0);
    g.addColorStop(0, 'rgba(18, 20, 24, 0)');
    g.addColorStop(0.5, 'rgba(16, 18, 22, 0.24)');
    g.addColorStop(1, 'rgba(18, 20, 24, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - halfW, 0, halfW * 2, size);

    const rg = rtx.createLinearGradient(cx - halfW, 0, cx + halfW, 0);
    rg.addColorStop(0, 'rgba(108, 108, 108, 0)');
    rg.addColorStop(0.5, 'rgba(108, 108, 108, 0.28)');
    rg.addColorStop(1, 'rgba(108, 108, 108, 0)');
    rtx.fillStyle = rg;
    rtx.fillRect(cx - halfW, 0, halfW * 2, size);
  };
  drawWetTrack(330, 128);
  drawWetTrack(694, 128);

  // 3) Несколько тонких трещин в асфальте (аккуратные, без грубых провалов)
  const drawCrack = (sx: number, sy: number, steps: number, angle0: number) => {
    let cx = sx;
    let cy = sy;
    let ang = angle0;
    ctx.strokeStyle = 'rgba(14, 16, 20, 0.58)';
    ctx.lineWidth = 1.4 + rand() * 0.9;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    for (let s = 0; s < steps; s++) {
      ang += (rand() - 0.5) * 0.7;
      const stepLen = 8 + rand() * 14;
      const nx = cx + Math.cos(ang) * stepLen;
      const ny = cy + Math.sin(ang) * stepLen;
      ctx.lineTo(nx, ny);
      const samples = 8;
      for (let k = 0; k <= samples; k++) {
        const px = Math.floor(cx + (nx - cx) * (k / samples)) & (size - 1);
        const py = Math.floor(cy + (ny - cy) * (k / samples)) & (size - 1);
        const ix = py * size + px;
        heightF[ix] = Math.max(0, heightF[ix] - 0.30);
      }
      cx = nx;
      cy = ny;
    }
    ctx.stroke();
  };
  for (let i = 0; i < 16; i++) {
    drawCrack(130 + rand() * (size - 260), rand() * size, 8 + Math.floor(rand() * 10), rand() * Math.PI * 2);
  }

  // 4) Мягкая, благородная 1024×1024 NormalMap по Собелю (живой щебень БЕЗ резкого белого шума против солнца!)
  const normData = new Uint8Array(size * size * 4);
  const strength = 1.25;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1) & (size - 1);
    const yp = (y + 1) & (size - 1);
    for (let x = 0; x < size; x++) {
      const xm = (x - 1) & (size - 1);
      const xp = (x + 1) & (size - 1);
      const tl = heightF[ym * size + xm];
      const tc = heightF[ym * size + x];
      const tr = heightF[ym * size + xp];
      const ml = heightF[y * size + xm];
      const mr = heightF[y * size + xp];
      const bl = heightF[yp * size + xm];
      const bc = heightF[yp * size + x];
      const br = heightF[yp * size + xp];

      const gx = (tr + 2 * mr + br - (tl + 2 * ml + bl)) * strength;
      const gy = (bl + 2 * bc + br - (tl + 2 * tc + tr)) * strength;
      const nx = -gx;
      const ny = -gy;
      const nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      const p4 = (y * size + x) * 4;
      normData[p4] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      normData[p4 + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      normData[p4 + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      normData[p4 + 3] = 255;
    }
  }
  const normalMap = new THREE.DataTexture(normData, size, size, THREE.RGBAFormat);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.anisotropy = 16;
  normalMap.needsUpdate = true;

  // 6) Потёртая осенняя разметка (с проплешинами от износа!)
  ctx.fillStyle = 'rgba(186, 190, 194, 0.34)';
  for (let y = 0; y < size; y += 128) {
    ctx.fillRect(507, y + 14, 10, 62);
  }
  ctx.fillStyle = 'rgba(176, 180, 184, 0.28)';
  ctx.fillRect(108, 0, 10, size);
  ctx.fillRect(size - 118, 0, 10, size);
  // Лёгкие потёртости асфальта сквозь краску разметки
  for (let i = 0; i < 420; i++) {
    const mx = rand() < 0.34 ? 506 + rand() * 12 : rand() < 0.5 ? 107 + rand() * 12 : size - 119 + rand() * 12;
    ctx.fillStyle = 'rgba(38, 42, 48, 0.55)';
    ctx.fillRect(mx, rand() * size, 3 + rand() * 4, 3 + rand() * 5);
  }

  // 7) Органичный грязно-грунтовый переход к обочинам по краям асфальта
  for (const isLeft of [true, false]) {
    const x0 = isLeft ? 0 : size;
    const x1 = isLeft ? 128 : size - 128;
    const eg = ctx.createLinearGradient(x0, 0, x1, 0);
    eg.addColorStop(0, 'rgba(60, 40, 22, 0.96)');
    eg.addColorStop(0.55, 'rgba(64, 44, 24, 0.45)');
    eg.addColorStop(1, 'rgba(64, 44, 24, 0)');
    ctx.fillStyle = eg;
    ctx.fillRect(isLeft ? 0 : size - 128, 0, 128, size);

    const erg = rtx.createLinearGradient(x0, 0, x1, 0);
    erg.addColorStop(0, 'rgba(210, 210, 210, 0.92)');
    erg.addColorStop(1, 'rgba(210, 210, 210, 0)');
    rtx.fillStyle = erg;
    rtx.fillRect(isLeft ? 0 : size - 128, 0, 128, size);
  }

  // 8) Влипшие кленовые листья преимущественно вдоль самих краёв дороги (на горном серпантине и в тоннелях — чистый асфальт!)
  if (withBakedLeaves) {
    const leafColors = ['#f5cb28', '#ffd83d', '#e6a51c', '#d97616', '#c94814', '#ebb822'];
    for (let i = 0; i < 950; i++) {
      let lx: number;
      if (rand() < 0.88) {
        const leftSide = rand() < 0.5;
        const dEdge = Math.pow(rand(), 1.65) * 255;
        lx = leftSide ? dEdge : size - dEdge;
      } else {
        lx = 210 + rand() * (size - 420);
      }
      const ly = rand() * size;
      const lr = 4.4 + rand() * 5.8;
      const col = leafColors[Math.floor(rand() * leafColors.length)];
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(rand() * Math.PI * 2);
      ctx.fillStyle = col;
      ctx.globalAlpha = 0.78 + rand() * 0.20;
      ctx.beginPath();
      ctx.moveTo(0, -lr);
      ctx.lineTo(lr * 0.34, -lr * 0.25);
      ctx.lineTo(lr * 0.95, -lr * 0.35);
      ctx.lineTo(lr * 0.48, lr * 0.12);
      ctx.lineTo(lr * 0.72, lr * 0.65);
      ctx.lineTo(0, lr * 0.32);
      ctx.lineTo(-lr * 0.72, lr * 0.65);
      ctx.lineTo(-lr * 0.48, lr * 0.12);
      ctx.lineTo(-lr * 0.95, -lr * 0.35);
      ctx.lineTo(-lr * 0.34, -lr * 0.25);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  const map = new THREE.CanvasTexture(c);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 16;

  const roughnessMap = new THREE.CanvasTexture(r);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.anisotropy = 16;

  const bumpMap = new THREE.CanvasTexture(b);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = 8;

  return { map, roughnessMap, bumpMap, normalMap };
}

/**
 * Текстуры влажной осенней лесной подстилки (мокрая земля, мох, жухлая трава и густой ковёр опавших жёлто-оранжевых листьев).
 */
export function createAutumnGroundTextures(): {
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

  // Влажная тёмно-коричневая лесная земля
  ctx.fillStyle = '#3b2b1d';
  ctx.fillRect(0, 0, size, size);
  btx.fillStyle = '#7c7c7c';
  btx.fillRect(0, 0, size, size);

  // Пятна тёмного мха, сырого грунта и прелой листвы
  for (let i = 0; i < 160; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const rad = 18 + Math.random() * 52;
    const g = ctx.createRadialGradient(x, y, 2, x, y, rad);
    const roll = Math.random();
    if (roll < 0.36) {
      g.addColorStop(0, 'rgba(54, 62, 30, 0.42)');
      g.addColorStop(1, 'rgba(54, 62, 30, 0)');
    } else if (roll < 0.72) {
      g.addColorStop(0, 'rgba(105, 58, 22, 0.48)');
      g.addColorStop(1, 'rgba(105, 58, 22, 0)');
    } else {
      g.addColorStop(0, 'rgba(36, 24, 15, 0.50)');
      g.addColorStop(1, 'rgba(36, 24, 15, 0)');
    }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  // Богатый ковёр опавших жёлтых, янтарных, оранжевых и багряных листьев
  const carpetColors = ['#d89e1c', '#e6b728', '#c86a18', '#b03e14', '#8c2d12', '#7a4a1c', '#ebb82e'];
  for (let i = 0; i < 3800; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r1 = 2.5 + Math.random() * 5.2;
    const r2 = r1 * (0.5 + Math.random() * 0.45);
    const ang = Math.random() * Math.PI * 2;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.fillStyle = carpetColors[Math.floor(Math.random() * carpetColors.length)];
    ctx.globalAlpha = 0.52 + Math.random() * 0.44;
    ctx.beginPath();
    ctx.ellipse(0, 0, r1, r2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    btx.fillStyle = Math.random() > 0.48 ? 'rgba(185,185,185,0.22)' : 'rgba(55,55,55,0.24)';
    btx.fillRect(x - 2, y - 2, 4, 4);
  }

  const map = new THREE.CanvasTexture(c);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  const bumpMap = new THREE.CanvasTexture(b);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;

  return { map, bumpMap };
}

/**
 * Процедурная альфа-текстура густой оранжево-красной осенней ветки с резными кленовыми листьями (для 3D-крон деревьев!).
 */
export function createAutumnCanopyLeafTexture(): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  // Тёмные влажные веточки внутри кластера
  ctx.strokeStyle = '#332218';
  ctx.lineCap = 'round';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(size * 0.5, size * 0.96);
  ctx.quadraticCurveTo(size * 0.48, size * 0.56, size * 0.52, size * 0.14);
  ctx.stroke();

  const drawTwig = (x0: number, y0: number, x1: number, y1: number, w: number) => {
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  };
  drawTwig(size * 0.50, size * 0.78, size * 0.22, size * 0.52, 4.5);
  drawTwig(size * 0.50, size * 0.72, size * 0.80, size * 0.46, 4.5);
  drawTwig(size * 0.50, size * 0.52, size * 0.20, size * 0.28, 3.8);
  drawTwig(size * 0.51, size * 0.46, size * 0.82, size * 0.24, 3.8);

  // Функция рисования резного пятилопастного кленового листа с прожилкой
  const drawMapleLeaf = (x: number, y: number, r: number, rot: number, fill: string, edge: string) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.lineTo(r * 0.22, -r * 0.42);
    ctx.lineTo(r * 0.56, -r * 0.68);
    ctx.lineTo(r * 0.42, -r * 0.18);
    ctx.lineTo(r * 0.95, -r * 0.22);
    ctx.lineTo(r * 0.50, r * 0.14);
    ctx.lineTo(r * 0.66, r * 0.54);
    ctx.lineTo(r * 0.18, r * 0.34);
    ctx.lineTo(0, r * 0.58);
    ctx.lineTo(-r * 0.18, r * 0.34);
    ctx.lineTo(-r * 0.66, r * 0.54);
    ctx.lineTo(-r * 0.50, r * 0.14);
    ctx.lineTo(-r * 0.95, -r * 0.22);
    ctx.lineTo(-r * 0.42, -r * 0.18);
    ctx.lineTo(-r * 0.56, -r * 0.68);
    ctx.lineTo(-r * 0.22, -r * 0.42);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = edge;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, r * 0.42);
    ctx.lineTo(0, -r * 0.72);
    ctx.moveTo(0, r * 0.08);
    ctx.lineTo(r * 0.58, -r * 0.14);
    ctx.moveTo(0, r * 0.08);
    ctx.lineTo(-r * 0.58, -r * 0.14);
    ctx.stroke();
    ctx.restore();
  };

  // Насыщенная оранжево-красная, алая и золотисто-янтарная палитра кроны осеннего клёна!
  const palette: ReadonlyArray<readonly [string, string]> = [
    ['#c92412', '#821208'], // глубокий багряно-красный
    ['#e03c14', '#941d08'], // ало-оранжевый
    ['#ef5e16', '#9e3308'], // огненно-оранжевый
    ['#f5821a', '#a84c0a'], // янтарно-оранжевый
    ['#a61b12', '#640c06'], // тёмно-вишнёвый (внутренняя тень кроны)
    ['#f2a522', '#b0690c'], // золотистые акценты по краю кроны
  ];

  let sRng = 419283;
  const rnd = () => {
    sRng = (Math.imul(sRng, 1664525) + 1013904223) >>> 0;
    return sRng / 4294967296;
  };

  // 150 резных листьев формируют пышную, ажурную осеннюю гроздь
  for (let i = 0; i < 150; i++) {
    const a = rnd() * Math.PI * 2;
    const rad = Math.pow(rnd(), 0.62) * size * 0.40;
    const lx = size * 0.5 + Math.cos(a) * rad;
    const ly = size * 0.48 + Math.sin(a) * rad * 0.94;
    const lr = 24 + rnd() * 26;
    const p = palette[Math.floor(rnd() * palette.length)];
    drawMapleLeaf(lx, ly, lr, rnd() * Math.PI * 2, p[0], p[1]);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Реалистичный одиночный резной жёлто-золотистый кленовый лист (для живых 3D-листьев на дороге и в воздухе!).
 */
export function createSingleMapleLeafTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const cx = size * 0.5;
  const cy = size * 0.48;
  const r = size * 0.42;

  // Черешок
  ctx.strokeStyle = '#8a5b14';
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx, cy + r * 0.35);
  ctx.lineTo(cx, size * 0.95);
  ctx.stroke();

  // Тело пятилопастного кленового листа (базовый светло-золотистый цвет для умножения на instanceColor!)
  const grad = ctx.createRadialGradient(cx, cy - r * 0.1, 4, cx, cy, r * 1.05);
  grad.addColorStop(0, '#fff2b0');
  grad.addColorStop(0.55, '#ffd454');
  grad.addColorStop(1, '#e08b22');
  ctx.fillStyle = grad;

  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r * 0.22, cy - r * 0.42);
  ctx.lineTo(cx + r * 0.62, cy - r * 0.72);
  ctx.lineTo(cx + r * 0.44, cy - r * 0.16);
  ctx.lineTo(cx + r * 0.98, cy - r * 0.20);
  ctx.lineTo(cx + r * 0.52, cy + r * 0.18);
  ctx.lineTo(cx + r * 0.68, cy + r * 0.60);
  ctx.lineTo(cx + r * 0.18, cy + r * 0.38);
  ctx.lineTo(cx, cy + r * 0.56);
  ctx.lineTo(cx - r * 0.18, cy + r * 0.38);
  ctx.lineTo(cx - r * 0.68, cy + r * 0.60);
  ctx.lineTo(cx - r * 0.52, cy + r * 0.18);
  ctx.lineTo(cx - r * 0.98, cy - r * 0.20);
  ctx.lineTo(cx - r * 0.44, cy - r * 0.16);
  ctx.lineTo(cx - r * 0.62, cy - r * 0.72);
  ctx.lineTo(cx - r * 0.22, cy - r * 0.42);
  ctx.closePath();
  ctx.fill();

  // Прожилки
  ctx.strokeStyle = 'rgba(135, 76, 12, 0.55)';
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(cx, cy + r * 0.40);
  ctx.lineTo(cx, cy - r * 0.80);
  ctx.moveTo(cx, cy + r * 0.12);
  ctx.lineTo(cx + r * 0.72, cy - r * 0.14);
  ctx.moveTo(cx, cy + r * 0.12);
  ctx.lineTo(cx - r * 0.72, cy - r * 0.14);
  ctx.moveTo(cx, cy - r * 0.15);
  ctx.lineTo(cx + r * 0.46, cy - r * 0.56);
  ctx.moveTo(cx, cy - r * 0.15);
  ctx.lineTo(cx - r * 0.46, cy - r * 0.56);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * 3D-геометрия осеннего раскидистого лиственного дерева (клён / дуб):
 * тёмный ствол + раскидистые сучья + объёмная многоярусная шапка оранжево-красной листвы!
 */
export function createReal3DAutumnTree(variant: 'maple' | 'tallOak'): {
  trunkGeo: THREE.BufferGeometry;
  foliageGeo: THREE.BufferGeometry;
} {
  const isMaple = variant === 'maple';
  const totalH = isMaple ? 11.2 : 14.5;
  const trunkTopY = isMaple ? 7.4 : 10.6;
  const baseR = isMaple ? 0.30 : 0.36;

  // 1) Ствол + 4 раскидистых главных сука (собираем в единый BufferGeometry!)
  const tPos: number[] = [];
  const tNorm: number[] = [];
  const tUv: number[] = [];
  const tIdx: number[] = [];

  const appendBranch = (
    x0: number, y0: number, z0: number,
    x1: number, y1: number, z1: number,
    r0: number, r1: number, segs: number,
  ) => {
    const dir = new THREE.Vector3(x1 - x0, y1 - y0, z1 - z0);
    const len = dir.length();
    if (len < 0.01) return;
    dir.divideScalar(len);
    const ref = Math.abs(dir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const uAxis = new THREE.Vector3().crossVectors(dir, ref).normalize();
    const vAxis = new THREE.Vector3().crossVectors(dir, uAxis).normalize();

    const baseV = tPos.length / 3;
    for (let ring = 0; ring <= 1; ring++) {
      const cx = ring === 0 ? x0 : x1;
      const cy = ring === 0 ? y0 : y1;
      const cz = ring === 0 ? z0 : z1;
      const rad = ring === 0 ? r0 : r1;
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const nx = uAxis.x * ca + vAxis.x * sa;
        const ny = uAxis.y * ca + vAxis.y * sa;
        const nz = uAxis.z * ca + vAxis.z * sa;
        tPos.push(cx + nx * rad, cy + ny * rad, cz + nz * rad);
        tNorm.push(nx, ny, nz);
        tUv.push(i / segs, ring * len * 0.45);
      }
    }
    const stride = segs + 1;
    for (let i = 0; i < segs; i++) {
      const a0 = baseV + i;
      const a1 = baseV + i + 1;
      const b0 = baseV + stride + i;
      const b1 = baseV + stride + i + 1;
      tIdx.push(a0, b0, a1, a1, b0, b1);
    }
  };

  // Основной ствол с лёгким живым изгибом
  const midY = trunkTopY * 0.52;
  const bendX = isMaple ? 0.14 : -0.16;
  const bendZ = isMaple ? -0.10 : 0.12;
  appendBranch(0, -0.35, 0, bendX, midY, bendZ, baseR * 1.25, baseR * 0.72, 7);
  appendBranch(bendX, midY, bendZ, bendX * 0.5, trunkTopY, bendZ * 0.4, baseR * 0.72, baseR * 0.24, 6);

  // Раскидистые главные ветви в кроне
  const limbCount = isMaple ? 5 : 6;
  for (let k = 0; k < limbCount; k++) {
    const a = (k / limbCount) * Math.PI * 2 + (isMaple ? 0.4 : 1.1);
    const startH = trunkTopY * (0.48 + (k / limbCount) * 0.36);
    const reach = (isMaple ? 2.4 : 2.9) * (0.78 + (k % 2) * 0.28);
    const rise = 1.6 + (k % 3) * 0.65;
    appendBranch(
      bendX * 0.65,
      startH,
      bendZ * 0.65,
      bendX * 0.65 + Math.cos(a) * reach,
      startH + rise,
      bendZ * 0.65 + Math.sin(a) * reach,
      baseR * 0.42,
      baseR * 0.10,
      5,
    );
  }

  const trunkGeo = new THREE.BufferGeometry();
  trunkGeo.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
  trunkGeo.setAttribute('normal', new THREE.Float32BufferAttribute(tNorm, 3));
  trunkGeo.setAttribute('uv', new THREE.Float32BufferAttribute(tUv, 2));
  trunkGeo.setIndex(tIdx);

  // 2) Пышная объёмная многоярусная оранжево-красная листва из 26–32 пересекающихся ажурных карт-кластеров!
  const fPos: number[] = [];
  const fNorm: number[] = [];
  const fUv: number[] = [];
  const fCol: number[] = [];
  const fIdx: number[] = [];

  let seed = isMaple ? 91823 : 55109;
  const rng = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const addFoliageCard = (
    cx: number, cy: number, cz: number,
    w: number, h: number,
    rotY: number, tiltX: number, tiltZ: number,
    cr: number, cg: number, cb: number,
  ) => {
    const baseV = fPos.length / 3;
    const euler = new THREE.Euler(tiltX, rotY, tiltZ, 'YXZ');
    const q = new THREE.Quaternion().setFromEuler(euler);
    const nVec = new THREE.Vector3(0, 0.45, 0.89).applyQuaternion(q).normalize();

    const corners: ReadonlyArray<readonly [number, number, number, number]> = [
      [-w * 0.5, -h * 0.5, 0, 0],
      [w * 0.5, -h * 0.5, 1, 0],
      [w * 0.5, h * 0.5, 1, 1],
      [-w * 0.5, h * 0.5, 0, 1],
    ];
    for (const [lx, ly, u, v] of corners) {
      const p = new THREE.Vector3(lx, ly, 0).applyQuaternion(q);
      fPos.push(cx + p.x, cy + p.y, cz + p.z);
      fNorm.push(nVec.x, nVec.y, nVec.z);
      fUv.push(u, v);
      // Чуть светлее верх кроны и темнее нижние тени для живого 3D-объёма!
      const shade = 0.78 + v * 0.30;
      fCol.push(cr * shade, cg * shade, cb * shade);
    }
    fIdx.push(baseV, baseV + 1, baseV + 2, baseV, baseV + 2, baseV + 3);
  };

  const clusterCount = isMaple ? 28 : 34;
  const crownMinY = isMaple ? 3.8 : 5.4;
  const crownMaxY = totalH;
  const crownRadius = isMaple ? 3.6 : 4.2;

  // Варианты оттенка кластера: оранжево-красный, багряный, янтарно-оранжевый
  const tintChoices: ReadonlyArray<readonly [number, number, number]> = isMaple
    ? [
        [1.12, 0.78, 0.62], // огненно-оранжевый
        [1.06, 0.54, 0.48], // сочный багряно-красный
        [1.15, 0.96, 0.72], // янтарно-золотой верх
        [0.95, 0.42, 0.36], // глубокий кармин
      ]
    : [
        [1.16, 0.88, 0.60], // медно-оранжевый
        [1.08, 0.60, 0.45], // ярко-рыже-красный
        [1.18, 1.02, 0.66], // осеннее золото
        [0.98, 0.46, 0.38], // ало-бордовый
      ];

  for (let i = 0; i < clusterCount; i++) {
    const hFrac = i / Math.max(1, clusterCount - 1);
    const cy = crownMinY + hFrac * (crownMaxY - crownMinY) + (rng() - 0.5) * 0.65;
    // Куполообразный силуэт раскидистой кроны
    const domeProfile = Math.sin(Math.pow(hFrac, 0.75) * Math.PI * 0.92 + 0.14);
    const rad = crownRadius * domeProfile * (0.28 + rng() * 0.78);
    const ang = i * 2.39996 + rng() * 0.55;
    const cx = Math.cos(ang) * rad;
    const cz = Math.sin(ang) * rad;

    const cardW = (2.7 + rng() * 1.65) * (0.78 + domeProfile * 0.32);
    const cardH = cardW * (0.88 + rng() * 0.26);
    const tint = tintChoices[Math.floor(rng() * tintChoices.length)];
    // Слегка затемняем внутренние и нижние кластеры для сочной глубины кроны
    const ao = 0.72 + hFrac * 0.32;

    // 2 скрещённые под углом плоскости в каждом кластере -> крона плотная и объёмная с ЛЮБОГО ракурса!
    const ry = rng() * Math.PI * 2;
    addFoliageCard(cx, cy, cz, cardW, cardH, ry, (rng() - 0.5) * 0.65, (rng() - 0.5) * 0.45, tint[0] * ao, tint[1] * ao, tint[2] * ao);
    addFoliageCard(cx, cy, cz, cardW * 0.92, cardH * 0.92, ry + Math.PI * 0.48, 0.65 + (rng() - 0.5) * 0.4, (rng() - 0.5) * 0.45, tint[0] * ao, tint[1] * ao, tint[2] * ao);
  }

  const foliageGeo = new THREE.BufferGeometry();
  foliageGeo.setAttribute('position', new THREE.Float32BufferAttribute(fPos, 3));
  foliageGeo.setAttribute('normal', new THREE.Float32BufferAttribute(fNorm, 3));
  foliageGeo.setAttribute('uv', new THREE.Float32BufferAttribute(fUv, 2));
  foliageGeo.setAttribute('color', new THREE.Float32BufferAttribute(fCol, 3));
  foliageGeo.setIndex(fIdx);

  return { trunkGeo, foliageGeo };
}

/**
 * Текстура настоящего осеннего лесного кустарника: тонкие тёмные ветки и МЕЛКИЕ овальные
 * жёлто-зеленоватые, оливковые и жухлые листья (НЕ кленовые!).
 */
export function createAutumnBushLeafTexture(): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  // Тонкие разветвлённые веточки кустарника снизу вверх
  ctx.strokeStyle = '#3b2e21';
  ctx.lineCap = 'round';
  const stems: ReadonlyArray<readonly [number, number, number, number, number]> = [
    [256, 500, 252, 85, 5.5],
    [256, 470, 128, 170, 4.2],
    [256, 465, 392, 165, 4.2],
    [254, 340, 100, 240, 3.2],
    [254, 325, 412, 235, 3.2],
    [190, 310, 145, 115, 2.8],
    [325, 305, 370, 110, 2.8],
    [253, 225, 178, 95, 2.5],
    [253, 215, 336, 95, 2.5],
  ];
  for (const [x0, y0, x1, y1, w] of stems) {
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo((x0 + x1) * 0.5 + (x1 - x0) * 0.08, (y0 + y1) * 0.5, x1, y1);
    ctx.stroke();
  }

  // Мелкие овальные / заострённые листочки лесного кустарника в жёлто-зеленоватых и оливково-жухлых тонах
  const bushPalette: ReadonlyArray<readonly [string, string]> = [
    ['#7f8c32', '#4c571b'], // жёлто-зелёный
    ['#68782d', '#3e4a18'], // лесной оливково-зелёный
    ['#9fa438', '#686b20'], // светлый жёлто-салатовый осенний
    ['#b8a634', '#7a6c1c'], // жухло-жёлтый с зеленцой
    ['#546628', '#2e3b14'], // глубокий тёмно-зелёный (тень внутри куста)
    ['#c49a34', '#826218'], // редкие тёпло-охристые листочки
  ];

  let sRng = 60219;
  const rnd = () => {
    sRng = (Math.imul(sRng, 1664525) + 1013904223) >>> 0;
    return sRng / 4294967296;
  };

  for (let i = 0; i < 290; i++) {
    const a = rnd() * Math.PI * 2;
    const rad = Math.pow(rnd(), 0.65) * size * 0.41;
    const lx = size * 0.5 + Math.cos(a) * rad;
    const ly = size * 0.49 + Math.sin(a) * rad * 0.90;
    const len = 10 + rnd() * 13; // мелкие кустарниковые листочки!
    const wid = len * (0.42 + rnd() * 0.18);
    const rot = rnd() * Math.PI * 2;
    const p = bushPalette[Math.floor(rnd() * bushPalette.length)];

    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(rot);
    ctx.fillStyle = p[0];
    ctx.beginPath();
    ctx.moveTo(0, -len);
    ctx.quadraticCurveTo(wid, -len * 0.15, 0, len);
    ctx.quadraticCurveTo(-wid, -len * 0.15, 0, -len);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = p[1];
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(0, len * 0.75);
    ctx.lineTo(0, -len * 0.75);
    ctx.stroke();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Пышная ботаническая альфа-текстура тёмно-зелёной хвойной лапы ели БЕЗ СНЕГА (512×512):
 * - строгий отступ >= 30 px от всех краёв (никаких обрезанных прямоугольников!)
 * - 3 слоя: густая подложка из хвои, тонкие прикрытые веточки и плотные вееры хвоинок
 */
export function createGreenSpruceBoughTexture(): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  let sRng = 88421;
  const rnd = () => {
    sRng = (Math.imul(sRng, 1664525) + 1013904223) >>> 0;
    return sRng / 4294967296;
  };

  const clampX = (x: number) => Math.max(32, Math.min(480, x));
  const clampY = (y: number) => Math.max(24, Math.min(494, y));

  const underPalette = ['#0c2010', '#102915', '#132f18', '#0e2414'];
  const midPalette = ['#122c16', '#183a1d', '#1f4723', '#1b4333', '#295628'];
  const tipPalette = ['#2d5e2b', '#386930', '#245238'];

  // Вспомогательная функция рисования пушистой веточки-побега в 2 слоя (плотное ядро + рваные хвоинки)
  const drawPlushShoot = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    needleLen: number,
    steps: number,
    isUnder: boolean,
  ) => {
    const cx1 = clampX(x1);
    const cy1 = clampY(y1);
    const dx = cx1 - x0;
    const dy = cy1 - y0;
    const ang = Math.atan2(dy, dx);

    for (let k = 0; k <= steps; k++) {
      const f = k / Math.max(1, steps);
      const px = clampX(x0 + dx * f);
      const py = clampY(y0 + dy * f);
      const taper = 0.50 + 0.55 * Math.sin(f * Math.PI * 0.88 + 0.12);

      if (isUnder) {
        const rad = needleLen * taper * (0.58 + rnd() * 0.25);
        ctx.fillStyle = underPalette[Math.floor(rnd() * underPalette.length)];
        ctx.beginPath();
        ctx.ellipse(px, py, rad * 1.15, rad * 0.72, ang + (rnd() - 0.5) * 0.35, 0, Math.PI * 2);
        ctx.fill();
      } else {
        for (const ns of [-1, 1] as const) {
          // 2 перекрывающиеся хвоинки с каждой стороны для пышности без «сетки»
          const countPerSide = 2;
          for (let h = 0; h < countPerSide; h++) {
            const na = ang + ns * (0.48 + rnd() * 0.52);
            const nl = needleLen * taper * (0.68 + rnd() * 0.52);
            const ex = clampX(px + Math.cos(na) * nl);
            const ey = clampY(py + Math.sin(na) * nl);
            const useTip = f > 0.74 && rnd() < 0.55;
            const pal = useTip ? tipPalette : midPalette;
            ctx.strokeStyle = pal[Math.floor(rnd() * pal.length)];
            ctx.lineWidth = 2.4 + rnd() * 2.0;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(ex, ey);
            ctx.stroke();
          }
        }
      }
    }
  };

  // Генерируем 24 пары изогнутых боковых веток + вторичные разветвления в органической каплевидной огибающей
  interface ShootDef {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    len: number;
    t: number;
    isMain: boolean;
  }
  const shoots: ShootDef[] = [];
  for (let row = 0; row < 24; row++) {
    const t = row / 23; // 0 = основание, 1 = верхушка
    const y0 = 478 - t * 424;
    // Органическая сужающаяся форма (широкая в нижней трети, плавный спад к верхушке и к самому основанию)
    const env = Math.sin(Math.pow(t, 0.62) * Math.PI * 0.88 + 0.18) * (1 - t * 0.35);
    const maxSpan = Math.min(182, 22 + env * 172);
    for (const side of [-1, 1] as const) {
      const span = maxSpan * (0.78 + rnd() * 0.28);
      const lift = span * (0.28 + t * 0.34) + (rnd() - 0.5) * 14;
      const x1 = clampX(256 + side * span);
      const y1 = clampY(y0 - lift);
      shoots.push({ x0: 256, y0, x1, y1, len: 14 + (1 - t) * 10, t, isMain: true });

      if (span > 68) {
        const mx = (256 + x1) * 0.50;
        const my = (y0 + y1) * 0.50;
        const subAng = Math.atan2(y1 - y0, x1 - 256) - side * (0.42 + rnd() * 0.22);
        const subLen = span * (0.38 + rnd() * 0.16);
        shoots.push({
          x0: mx,
          y0: my,
          x1: clampX(mx + Math.cos(subAng) * subLen),
          y1: clampY(my + Math.sin(subAng) * subLen),
          len: 11 + (1 - t) * 6,
          t,
          isMain: false,
        });
      }
    }
  }

  // СЛОЙ 1: густая тёмно-зелёная хвойная подложка (закрывает внутренний просвет без «москитной сетки»)
  drawPlushShoot(256, 480, 256, 36, 20, 38, true);
  for (const s of shoots) {
    drawPlushShoot(s.x0, s.y0, s.x1, s.y1, s.len, s.isMain ? 16 : 9, true);
  }

  // СЛОЙ 2: тонкие тёмные древесные веточки (прикрыты хвоей сверху, не «желтят» mipmap!)
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#261c13';
  ctx.lineWidth = 4.6;
  ctx.beginPath();
  ctx.moveTo(256, 486);
  ctx.quadraticCurveTo(254, 290, 256, 62);
  ctx.stroke();
  for (const s of shoots) {
    if (!s.isMain) continue;
    ctx.lineWidth = Math.max(1.2, 3.2 * (1 - s.t * 0.65));
    ctx.beginPath();
    ctx.moveTo(s.x0, s.y0);
    ctx.lineTo(s.x1, s.y1);
    ctx.stroke();
  }

  // СЛОЙ 3: пышные перекрывающиеся вееры хвоинок поверх веток и центральной жилки
  for (const s of shoots) {
    drawPlushShoot(s.x0, s.y0, s.x1, s.y1, s.len, s.isMain ? 28 : 16, false);
  }
  // Центральный хвойный плюмаж полностью маскирует ствол в дальних mipmap-уровнях
  drawPlushShoot(256, 480, 256, 30, 19, 44, false);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Аккуратный естественный осенний куст с мелкой жёлто-зеленоватой листвой (компактный, воздушный, НЕ гигантский шар!).
 */
export function createAutumnLeafyShrubGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];

  let seed = 73821;
  const rng = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const tints: ReadonlyArray<readonly [number, number, number]> = [
    [0.98, 1.02, 0.82], // натуральный жёлто-зеленоватый
    [0.90, 0.96, 0.78], // оливково-зелёный
    [1.06, 0.98, 0.74], // тёпло-жухлый жёлто-зелёный
    [0.84, 0.90, 0.72], // приглушённый лесной
  ];

  const addLeafCard = (
    cx: number, cy: number, cz: number,
    w: number, h: number,
    ry: number, tx: number, tz: number,
    tr: number, tg: number, tb: number,
  ) => {
    const baseV = pos.length / 3;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(tx, ry, tz, 'YXZ'));
    const nVec = new THREE.Vector3(0, 0.55, 0.83).applyQuaternion(q).normalize();
    const corners: ReadonlyArray<readonly [number, number, number, number]> = [
      [-w * 0.5, -h * 0.5, 0, 0],
      [w * 0.5, -h * 0.5, 1, 0],
      [w * 0.5, h * 0.5, 1, 1],
      [-w * 0.5, h * 0.5, 0, 1],
    ];
    for (const [lx, ly, u, v] of corners) {
      const p = new THREE.Vector3(lx, ly, 0).applyQuaternion(q);
      pos.push(cx + p.x, cy + p.y, cz + p.z);
      norm.push(nVec.x, nVec.y, nVec.z);
      uv.push(u, v);
      const shade = 0.65 + v * 0.38;
      col.push(tr * shade, tg * shade, tb * shade);
    }
    idx.push(baseV, baseV + 1, baseV + 2, baseV, baseV + 2, baseV + 3);
  };

  // Компактный, естественный раскидистый куст высотой ~1.05 м и шириной ~1.45 м (4 скрещённых ветки-пучка)
  for (let i = 0; i < 4; i++) {
    const isCenter = i === 0;
    const ang = (i / 3) * Math.PI * 2 + rng() * 0.7;
    const rad = isCenter ? 0.0 : 0.28 + rng() * 0.28;
    const cx = Math.cos(ang) * rad;
    const cz = Math.sin(ang) * rad;
    const cy = isCenter ? 0.56 : 0.42 + rng() * 0.22;
    const w = isCenter ? 1.05 : 0.82 + rng() * 0.28;
    const h = w * (0.85 + rng() * 0.22);
    const t = tints[Math.floor(rng() * tints.length)];
    const ry = rng() * Math.PI * 2;
    addLeafCard(cx, cy, cz, w, h, ry, (rng() - 0.5) * 0.42, (rng() - 0.5) * 0.32, t[0], t[1], t[2]);
    addLeafCard(cx, cy, cz, w * 0.90, h * 0.90, ry + Math.PI * 0.5, 0.32 + (rng() - 0.5) * 0.30, (rng() - 0.5) * 0.32, t[0], t[1], t[2]);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  return geo;
}

/**
 * Система косого осеннего дождя (3000 быстрых серебристых струй LineSegments, без единой снежинки!).
 */
export interface AutumnRainSystem {
  mesh: THREE.LineSegments;
  update: (
    carPos: THREE.Vector3,
    carFwdX: number,
    carFwdZ: number,
    carRightX: number,
    carRightZ: number,
    carSpeedMs: number,
    rainIntensity: number,
    windDirX: number,
    windDirZ: number,
    windSpeed: number,
    nightFactor: number,
    lightsOn: boolean,
    lampBoost: number,
    lampPos0: THREE.Vector3,
    lampCol0: THREE.Color,
    lampPos1: THREE.Vector3,
    lampCol1: THREE.Color,
    fogColor: THREE.Color,
    fogDensity: number,
    dt: number,
  ) => void;
  dispose: () => void;
}

export function createAutumnRainSystem(): AutumnRainSystem {
  const dropCount = 3000;
  const box = { x: 44, y: 20, z: 54 };

  // Храним базовые координаты капель
  const baseX = new Float32Array(dropCount);
  const baseY = new Float32Array(dropCount);
  const baseZ = new Float32Array(dropCount);
  const speedMul = new Float32Array(dropCount);
  const dropRank = new Float32Array(dropCount);

  const positions = new Float32Array(dropCount * 2 * 3);
  const ends = new Float32Array(dropCount * 2); // 0 = верх струи, 1 = низ струи (для плавного альфа-градиента!)
  const ranks = new Float32Array(dropCount * 2);

  for (let i = 0; i < dropCount; i++) {
    baseX[i] = (Math.random() - 0.5) * box.x;
    baseY[i] = Math.random() * box.y;
    baseZ[i] = (Math.random() - 0.5) * box.z;
    speedMul[i] = 0.78 + Math.random() * 0.44;
    const rk = i / dropCount;
    dropRank[i] = rk;
    ends[i * 2] = 0;
    ends[i * 2 + 1] = 1;
    ranks[i * 2] = rk;
    ranks[i * 2 + 1] = rk;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aEnd', new THREE.BufferAttribute(ends, 1));
  geo.setAttribute('aRank', new THREE.BufferAttribute(ranks, 1));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uRainIntensity: { value: 0.75 },
      uNightFactor: { value: 0.0 },
      uHeadlights: { value: 0.0 },
      uCarPos: { value: new THREE.Vector3() },
      uCarFwd: { value: new THREE.Vector3(0, 0, 1) },
      uCarRight: { value: new THREE.Vector3(-1, 0, 0) },
      uLampPower: { value: 0.0 },
      uLampPos0: { value: new THREE.Vector3(0, -100, 0) },
      uLampPos1: { value: new THREE.Vector3(0, -100, 0) },
      uLampCol0: { value: new THREE.Color(0xff9a34) },
      uLampCol1: { value: new THREE.Color(0xd8ecff) },
      uFogColor: { value: new THREE.Color(0x9aa6b0) },
      uFogDensity: { value: 0.011 },
    },
    vertexShader: `
      attribute float aEnd;
      attribute float aRank;
      uniform float uRainIntensity;
      uniform float uNightFactor;
      uniform float uHeadlights;
      uniform vec3 uCarPos;
      uniform vec3 uCarFwd;
      uniform vec3 uCarRight;
      uniform float uLampPower;
      uniform vec3 uLampPos0;
      uniform vec3 uLampPos1;
      uniform vec3 uLampCol0;
      uniform vec3 uLampCol1;
      uniform float uFogDensity;
      varying float vAlpha;
      varying vec3 vColor;
      varying float vFog;
      void main() {
        float vis = smoothstep(aRank - 0.05, aRank + 0.03, uRainIntensity);
        vec3 rel = position - uCarPos;
        float lx = abs(dot(rel, uCarRight));
        float ly = rel.y;
        float lz = dot(rel, uCarFwd);
        // Не рисуем струи дождя внутри самого салона BMW!
        float inCabin = (lx < 1.15 && ly > -0.2 && ly < 1.65 && lz > -2.4 && lz < 2.2) ? 1.0 : 0.0;

        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float dist = max(0.5, -mv.z);
        vFog = 1.0 - exp(-pow(dist * uFogDensity * 0.85, 2.0));

        // Подсветка струй дождя фарами и фонарями ночью
        float inBeam = uHeadlights * smoothstep(2.0, 5.0, lz) * smoothstep(42.0, 8.0, lz)
                     * smoothstep(1.2 + lz * 0.44, 0.25, lx) * smoothstep(5.5, 0.3, abs(ly - 0.85));
        float l0 = uLampPower * exp(-dot(position - uLampPos0, position - uLampPos0) * 0.0085);
        float l1 = uLampPower * exp(-dot(position - uLampPos1, position - uLampPos1) * 0.0085);
        float beamGlow = clamp(inBeam * 1.1 + l0 * 1.2 + l1 * 1.2, 0.0, 1.4);

        vec3 dayCol = vec3(0.76, 0.82, 0.88);
        vec3 lampTint = (uLampCol0 * l0 + uLampCol1 * l1 + vec3(1.0, 0.96, 0.88) * inBeam) / max(0.001, l0 + l1 + inBeam);
        vec3 nightCol = mix(vec3(0.24, 0.28, 0.35), lampTint, clamp(beamGlow * 0.85, 0.0, 0.92));
        vColor = mix(dayCol, nightCol, uNightFactor);

        // Низ струи чуть ярче верха -> эффект стремительно летящей капли дождя!
        float streakGrad = mix(0.18, 0.95, aEnd);
        float nightAlpha = mix(0.38, 0.14 + beamGlow * 0.46, uNightFactor);
        vAlpha = vis * (1.0 - inCabin) * streakGrad * nightAlpha * smoothstep(0.9, 2.8, dist);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uFogColor;
      varying float vAlpha;
      varying vec3 vColor;
      varying float vFog;
      void main() {
        if (vAlpha < 0.01) discard;
        vec3 col = mix(vColor, uFogColor, clamp(vFog * 0.65, 0.0, 0.78));
        gl_FragColor = vec4(col, vAlpha);
      }
    `,
  });

  const mesh = new THREE.LineSegments(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;

  return {
    mesh,
    update(
      carPos,
      carFwdX,
      carFwdZ,
      carRightX,
      carRightZ,
      carSpeedMs,
      rainIntensity,
      windDirX,
      windDirZ,
      windSpeed,
      nightFactor,
      lightsOn,
      lampBoost,
      lampPos0,
      lampCol0,
      lampPos1,
      lampCol1,
      fogColor,
      fogDensity,
      dt,
    ) {
      mesh.visible = rainIntensity > 0.02;
      if (!mesh.visible) return;

      mat.uniforms.uRainIntensity.value = rainIntensity;
      mat.uniforms.uNightFactor.value = nightFactor;
      mat.uniforms.uHeadlights.value = lightsOn ? 1.0 : 0.0;
      mat.uniforms.uCarPos.value.copy(carPos);
      mat.uniforms.uCarFwd.value.set(carFwdX, 0, carFwdZ);
      mat.uniforms.uCarRight.value.set(carRightX, 0, carRightZ);
      mat.uniforms.uLampPower.value = lampBoost;
      mat.uniforms.uLampPos0.value.copy(lampPos0);
      mat.uniforms.uLampPos1.value.copy(lampPos1);
      mat.uniforms.uLampCol0.value.copy(lampCol0);
      mat.uniforms.uLampCol1.value.copy(lampCol1);
      mat.uniforms.uFogColor.value.copy(fogColor);
      mat.uniforms.uFogDensity.value = fogDensity;

      const fallSpd = 16.5 + rainIntensity * 6.5;
      const wx = windDirX * (windSpeed * 0.42);
      const wz = windDirZ * (windSpeed * 0.42);
      // Относительный наклон струи дождя с учётом ветра и скорости движения авто
      const streakDt = 0.032 + Math.min(0.025, carSpeedMs * 0.0005);
      const tailDx = (wx - carFwdX * carSpeedMs * 0.28) * streakDt;
      const tailDz = (wz - carFwdZ * carSpeedMs * 0.28) * streakDt;

      const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const halfX = box.x * 0.5;
      const halfZ = box.z * 0.5;

      for (let i = 0; i < dropCount; i++) {
        const sm = speedMul[i];
        let x = baseX[i] + wx * sm * dt;
        let y = baseY[i] - fallSpd * sm * dt;
        let z = baseZ[i] + wz * sm * dt;

        const dx = x - carPos.x;
        if (dx > halfX) x -= box.x;
        else if (dx < -halfX) x += box.x;

        const dy = y - carPos.y;
        if (dy < -1.0) y += box.y;
        else if (dy > box.y - 1.0) y -= box.y;

        const dz = z - carPos.z;
        if (dz > halfZ) z -= box.z;
        else if (dz < -halfZ) z += box.z;

        baseX[i] = x;
        baseY[i] = y;
        baseZ[i] = z;

        const streakY = fallSpd * sm * streakDt;
        const off = i * 6;
        // Верх струи (хвост)
        arr[off] = x - tailDx;
        arr[off + 1] = y + streakY;
        arr[off + 2] = z - tailDz;
        // Низ струи (голова капли)
        arr[off + 3] = x;
        arr[off + 4] = y;
        arr[off + 5] = z;
      }
      posAttr.needsUpdate = true;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

/**
 * ЖИВАЯ 3D-СИСТЕМА КЛЕНОВЫХ ЖЁЛТЫХ ЛИСТЬЕВ (1650 физических 3D-листьев вокруг машины!):
 * 1) ~920 кленовых жёлтых листьев на мокром асфальте и обочинах:
 *    - при проезде BMW M4 красиво подбрасываются в вихре, крутятся в 3D и разлетаются из-под колёс и за кормой!
 *    - при порывах ветра срываются с дороги, скользят и взлетают над асфальтом!
 * 2) ~400 листьев срываются с крон оранжево-красных деревьев и плавно кружатся вниз от ветра!
 * 3) ~330 листьев постоянно несутся порывами ветра и кружат в воздухе над дорогой!
 */
export interface AutumnLeavesSystem {
  mesh: THREE.InstancedMesh;
  update: (
    carPos: THREE.Vector3,
    carFwdX: number,
    carFwdZ: number,
    carRightX: number,
    carRightZ: number,
    carSpeedMs: number,
    windDirX: number,
    windDirZ: number,
    windIntensity: number,
    windGust: number,
    dt: number,
  ) => void;
  dispose: () => void;
}

export function createAutumnLeavesSystem(
  track: RallyTrack,
  isBlockedXZ?: (x: number, z: number) => boolean,
): AutumnLeavesSystem {
  const isMountain = track.location === 'mountain';
  const LEAF_COUNT = isMountain ? 380 : 2750;
  const GROUND_COUNT = isMountain ? 260 : 2180;
  const CANOPY_COUNT = isMountain ? 80 : 410;
  // Остальные — спокойно парящие листья в воздухе над дорогой (без лишнего мельтешения!)

  // Слегка изогнутый в 3D резной лист (2×2 сегмента с естественным изгибом, чтобы ловить свет при вращении!)
  const leafGeo = new THREE.PlaneGeometry(0.25, 0.25, 2, 2);
  const pAttr = leafGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pAttr.count; i++) {
    const lx = pAttr.getX(i);
    const ly = pAttr.getY(i);
    pAttr.setZ(i, (lx * lx + ly * ly) * 1.45);
  }
  leafGeo.computeVertexNormals();

  const leafTex = createSingleMapleLeafTexture();
  const leafMat = new THREE.MeshStandardMaterial({
    map: leafTex,
    alphaTest: 0.35,
    roughness: 0.44, // слегка влажные листья красиво поблёскивают в лучах фар и фонарей!
    metalness: 0.04,
    side: THREE.DoubleSide,
    envMapIntensity: 0.65,
  });

  const mesh = new THREE.InstancedMesh(leafGeo, leafMat, LEAF_COUNT);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = true;

  // Тип роли листа: 0 = на дороге/обочине (реагирует на авто и порывы ветра!), 1 = падает с крон деревьев, 2 = кружит в воздухе над дорогой
  const role = new Uint8Array(LEAF_COUNT);
  const px = new Float32Array(LEAF_COUNT);
  const py = new Float32Array(LEAF_COUNT);
  const pz = new Float32Array(LEAF_COUNT);
  const vx = new Float32Array(LEAF_COUNT);
  const vy = new Float32Array(LEAF_COUNT);
  const vz = new Float32Array(LEAF_COUNT);
  const rx = new Float32Array(LEAF_COUNT);
  const ry = new Float32Array(LEAF_COUNT);
  const rz = new Float32Array(LEAF_COUNT);
  const wx = new Float32Array(LEAF_COUNT);
  const wy = new Float32Array(LEAF_COUNT);
  const wz = new Float32Array(LEAF_COUNT);
  const scaleArr = new Float32Array(LEAF_COUNT);
  const groundYArr = new Float32Array(LEAF_COUNT);
  const airborne = new Uint8Array(LEAF_COUNT);
  const phaseArr = new Float32Array(LEAF_COUNT);

  // Богатая палитра жёлтых, золотистых и оранжевых кленовых листьев (на дороге преимущественно ярко-жёлтые кленовые!)
  const roadPalette = [
    new THREE.Color(0xf6c924), // ярко-жёлтый клён
    new THREE.Color(0xffd638), // солнечно-жёлтый
    new THREE.Color(0xebb21e), // золотой
    new THREE.Color(0xe8931a), // янтарно-жёлтый
    new THREE.Color(0xd96818), // оранжевый
  ];
  const canopyPalette = [
    new THREE.Color(0xf2ba24),
    new THREE.Color(0xeb7816),
    new THREE.Color(0xd94414),
    new THREE.Color(0xc42814),
    new THREE.Color(0xffcd30),
  ];

  let hintTrackIdx = 0;
  let simT = 0;

  const sampleTrackGroundAt = (x: number, z: number): { gy: number; lat: number } => {
    const tmp = new THREE.Vector3(x, 0, z);
    const pr = track.project(tmp, hintTrackIdx);
    hintTrackIdx = pr.index;
    return { gy: pr.groundY, lat: pr.lateralOffset };
  };

  const spawnLeaf = (i: number, carPos: THREE.Vector3, carFwdX: number, carFwdZ: number, initial: boolean) => {
    const rRole = role[i];
    const tmpCar = new THREE.Vector3(carPos.x, 0, carPos.z);
    const carProj = track.project(tmpCar, hintTrackIdx);
    hintTrackIdx = carProj.index;

    if (rRole === 0) {
      // Густые золотые полосы кленовых листьев вдоль левого и правого краёв дороги + россыпь по полотну!
      const aheadS = initial
        ? (Math.random() - 0.25) * 84
        : 24 + Math.random() * 44;
      const targetS = THREE.MathUtils.clamp(carProj.s + aheadS, 2, track.totalLength - 4);
      const sp = track.sampleAtS(targetS);
      let lat: number;
      const bandRoll = Math.random();
      if (isMountain) {
        // На горном серпантине — лёгкая кайма у кромки скалы и асфальта, БЕЗ листьев на правом обрыве!
        if (bandRoll < 0.58) {
          lat = -(ROAD_HALF_WIDTH - 1.15 + Math.random() * 1.60);
        } else {
          lat = (Math.random() * 2 - 1) * (ROAD_HALF_WIDTH - 0.55);
        }
        lat = THREE.MathUtils.clamp(lat, -(ROAD_HALF_WIDTH + 0.45), +(ROAD_HALF_WIDTH + 0.35));
      } else if (bandRoll < 0.68) {
        // Густая пышная кайма кленовых листьев прямо по краям асфальта и на самой кромке обочины (эффектно взмывает при проезде!)
        const side = Math.random() < 0.5 ? -1 : 1;
        lat = side * (ROAD_HALF_WIDTH - 1.55 + Math.random() * 3.15);
      } else {
        // Живая россыпь жёлтых листьев по центру полотна
        lat = (Math.random() * 2 - 1) * (ROAD_HALF_WIDTH - 0.8);
      }
      px[i] = sp.pos.x + sp.right.x * lat;
      pz[i] = sp.pos.z + sp.right.z * lat;
      if (isBlockedXZ?.(px[i], pz[i])) {
        groundYArr[i] = -999;
        py[i] = -999;
        vx[i] = 0; vy[i] = 0; vz[i] = 0;
        airborne[i] = 0;
        return;
      }
      const gy = sp.pos.y + evalCrossSectionHeight(sp.s, lat, 'autumn', track.location, track.getFeatureAtS(sp.s), false);
      groundYArr[i] = gy;
      py[i] = gy + 0.022 + Math.random() * 0.025;
      vx[i] = 0;
      vy[i] = 0;
      vz[i] = 0;
      rx[i] = -Math.PI * 0.5 + (Math.random() - 0.5) * 0.18;
      ry[i] = Math.random() * Math.PI * 2;
      rz[i] = (Math.random() - 0.5) * 0.18;
      wx[i] = 0;
      wy[i] = 0;
      wz[i] = 0;
      airborne[i] = 0;
    } else if (rRole === 1) {
      // Падают с оранжево-красных крон деревьев слева и справа от дороги!
      const aheadS = initial ? (Math.random() - 0.2) * 76 : 16 + Math.random() * 46;
      const targetS = THREE.MathUtils.clamp(carProj.s + aheadS, 2, track.totalLength - 4);
      const sp = track.sampleAtS(targetS);
      const side = Math.random() < 0.5 ? -1 : 1;
      const lat = side * (ROAD_HALF_WIDTH + 0.8 + Math.random() * 7.5);
      px[i] = sp.pos.x + sp.right.x * lat;
      pz[i] = sp.pos.z + sp.right.z * lat;
      if (isBlockedXZ?.(px[i], pz[i])) {
        groundYArr[i] = -999;
        py[i] = -999;
        vx[i] = 0; vy[i] = 0; vz[i] = 0;
        airborne[i] = 0;
        return;
      }
      const gy = sp.pos.y + evalCrossSectionHeight(sp.s, lat, 'autumn', track.location, track.getFeatureAtS(sp.s), false);
      groundYArr[i] = gy;
      py[i] = gy + (initial ? 1.5 + Math.random() * 10.0 : 5.8 + Math.random() * 6.5);
      vx[i] = (Math.random() - 0.5) * 1.4;
      vy[i] = -(0.65 + Math.random() * 0.95);
      vz[i] = (Math.random() - 0.5) * 1.4;
      rx[i] = Math.random() * Math.PI * 2;
      ry[i] = Math.random() * Math.PI * 2;
      rz[i] = Math.random() * Math.PI * 2;
      wx[i] = (Math.random() - 0.5) * 4.5;
      wy[i] = (Math.random() - 0.5) * 5.0;
      wz[i] = (Math.random() - 0.5) * 4.5;
      airborne[i] = 1;
    } else {
      // Вихревые листья, летящие и кружащиеся в воздухе над самой дорогой!
      const fwd = initial ? (Math.random() - 0.25) * 62 : 12 + Math.random() * 38;
      const side = (Math.random() - 0.5) * 18;
      const rxCar = -carFwdZ;
      const rzCar = carFwdX;
      px[i] = carPos.x + carFwdX * fwd + rxCar * side;
      pz[i] = carPos.z + carFwdZ * fwd + rzCar * side;
      if (isBlockedXZ?.(px[i], pz[i])) {
        groundYArr[i] = -999;
        py[i] = -999;
        vx[i] = 0; vy[i] = 0; vz[i] = 0;
        airborne[i] = 0;
        return;
      }
      const gy = carPos.y;
      groundYArr[i] = gy;
      py[i] = gy + 0.35 + Math.random() * 4.2;
      vx[i] = (Math.random() - 0.5) * 2.5;
      vy[i] = (Math.random() - 0.5) * 0.9;
      vz[i] = (Math.random() - 0.5) * 2.5;
      rx[i] = Math.random() * Math.PI * 2;
      ry[i] = Math.random() * Math.PI * 2;
      rz[i] = Math.random() * Math.PI * 2;
      wx[i] = (Math.random() - 0.5) * 6.5;
      wy[i] = (Math.random() - 0.5) * 6.5;
      wz[i] = (Math.random() - 0.5) * 6.5;
      airborne[i] = 1;
    }
  };

  const initCarPos = track.sampleAtS(4).pos.clone();
  for (let i = 0; i < LEAF_COUNT; i++) {
    role[i] = i < GROUND_COUNT ? 0 : i < GROUND_COUNT + CANOPY_COUNT ? 1 : 2;
    scaleArr[i] = 0.72 + Math.random() * 0.68;
    phaseArr[i] = Math.random() * Math.PI * 2;
    const pal = role[i] === 0 ? roadPalette : canopyPalette;
    const c = pal[Math.floor(Math.random() * pal.length)].clone();
    c.offsetHSL((Math.random() - 0.5) * 0.03, 0, (Math.random() - 0.5) * 0.08);
    mesh.setColorAt(i, c);
    spawnLeaf(i, initCarPos, 0, 1, true);
  }
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  const dummy = new THREE.Object3D();

  return {
    mesh,
    update(
      carPos,
      carFwdX,
      carFwdZ,
      carRightX,
      carRightZ,
      carSpeedMs,
      windDirX,
      windDirZ,
      windIntensity,
      windGust,
      dt,
    ) {
      simT += dt;
      const clampedDt = Math.min(dt, 0.05);
      // Спокойный, плавный осенний ветер (без мельтешения в кадре!)
      const effWind = (0.25 + windIntensity * 0.75) * (0.45 + windGust * 0.75);
      const windPushX = windDirX * (1.2 + effWind * 2.8);
      const windPushZ = windDirZ * (1.2 + effWind * 2.8);
      const wakePosX = carPos.x - carFwdX * 2.3;
      const wakePosZ = carPos.z - carFwdZ * 2.3;
      // Честная плавная зависимость от скорости авто:
      // 0..14 км/ч -> почти ноль (еле шевелятся), 40 км/ч -> мягкий подъём, 80..140 км/ч -> красивый плавный шлейф за кормой!
      const speedLinear = THREE.MathUtils.clamp((carSpeedMs - 2.2) / 26.0, 0, 1.35);
      const speedWakePower = Math.pow(speedLinear, 1.55);

      for (let i = 0; i < LEAF_COUNT; i++) {
        const rRole = role[i];
        const ph = phaseArr[i];
        const dxCar = px[i] - carPos.x;
        const dzCar = pz[i] - carPos.z;
        const distSqCar = dxCar * dxCar + dzCar * dzCar;

        // Перерождаем ушедшие далеко назад/в сторону листья впереди по трассе
        const alongCar = dxCar * carFwdX + dzCar * carFwdZ;
        if (distSqCar > 56 * 56 || alongCar < -22) {
          spawnLeaf(i, carPos, carFwdX, carFwdZ, false);
        }

        if (rRole === 0) {
          // === СЛОЙ 1: ЖЁЛТЫЕ КЛЕНОВЫЕ ЛИСТЬЯ НА КРАЯХ И ПОЛОТНЕ ДОРОГИ ===
          // 1) Плавный, натуральный подъём в спутном следе за колёсами и кормой BMW M4 (НЕ торнадо и НЕ выстрел в стороны!)
          if (speedWakePower > 0.015) {
            const relFwd = dxCar * carFwdX + dzCar * carFwdZ;
            const relLat = dxCar * carRightX + dzCar * carRightZ;
            // Захватываем только листья рядом с колёсами и в спутном потоке позади кузова (relFwd ∈ [-6.2 .. +0.8], |relLat| < 2.9 м)!
            if (relFwd > -6.2 && relFwd < 0.85 && Math.abs(relLat) < 2.95) {
              const dWake = Math.hypot(px[i] - wakePosX, pz[i] - wakePosZ);
              const proximity = Math.max(0, 1.0 - dWake / 4.2);
              if (proximity > 0.08) {
                const sideSign = relLat >= 0 ? 1 : -1;
                const behindCar = relFwd < -1.1 ? 1.0 : 0.0;
                // За кормой мягко подтягивает внутрь следа и вверх; у бортов лишь слегка оттесняет (НИКАКОГО резкого вылета в стороны!)
                const latSpeed = (behindCar > 0.5 ? -sideSign * 0.45 : sideSign * 0.65) * speedWakePower * proximity * 2.2;
                const fwdSpeed = (0.35 + behindCar * 0.55) * carSpeedMs * 0.24 * proximity * Math.min(1, speedLinear * 1.4);
                const targetVx = carRightX * latSpeed + carFwdX * fwdSpeed + windPushX * 0.4;
                const targetVz = carRightZ * latSpeed + carFwdZ * fwdSpeed + windPushZ * 0.4;
                const blend = Math.min(1, clampedDt * (4.0 + speedWakePower * 4.5));
                vx[i] += (targetVx - vx[i]) * blend;
                vz[i] += (targetVz - vz[i]) * blend;

                // Плавное взмывание вверх строго пропорционально скорости (на 15 км/ч -> ~0.2 м/с, на 60 км/ч -> ~1.6 м/с, на 110 км/ч -> ~3.2 м/с!)
                const liftTarget = speedWakePower * (2.6 + Math.abs(Math.sin(ph)) * 1.15) * proximity;
                if (liftTarget > 0.18) {
                  vy[i] = Math.max(vy[i], Math.min(3.6, liftTarget));
                  // Спокойное, красивое кружение в 3D (2..5 рад/с — без мельтешения!)
                  const spinBase = 1.6 + speedWakePower * 3.0;
                  wx[i] = (Math.sin(ph * 3.1) > 0 ? 1 : -1) * spinBase;
                  wy[i] = (Math.cos(ph * 2.3) > 0 ? 1 : -1) * (spinBase * 1.15);
                  wz[i] = (Math.sin(ph * 4.7) > 0 ? 1 : -1) * (spinBase * 0.85);
                  airborne[i] = 1;
                }
              }
            }
          }

          // 2) Порывы ветра мягко срывают часть листьев с дороги и плавно несут над асфальтом
          const gustLift = windGust * (0.28 + windIntensity * 0.72);
          if (airborne[i] === 0 && gustLift > 0.52) {
            const wave = Math.sin(simT * 1.35 + ph * 5.0 + px[i] * 0.16 + pz[i] * 0.13);
            if (wave > 0.90 - windIntensity * 0.14) {
              airborne[i] = 1;
              vx[i] = windPushX * (0.55 + Math.random() * 0.45);
              vz[i] = windPushZ * (0.55 + Math.random() * 0.45);
              vy[i] = 0.45 + gustLift * 0.75;
              wx[i] = (Math.random() - 0.5) * 3.0;
              wy[i] = (Math.random() - 0.5) * 3.5;
              wz[i] = (Math.random() - 0.5) * 2.8;
            }
          }

          if (airborne[i] === 1) {
            // Плавное планирование, лёгкое покачивание и мягкое опускание на дорогу
            const flutter = Math.sin(simT * 3.2 + ph * 3.0);
            vx[i] += (windPushX * 0.65 + flutter * 0.65 - vx[i]) * clampedDt * 2.2;
            vz[i] += (windPushZ * 0.65 + Math.cos(simT * 2.9 + ph) * 0.65 - vz[i]) * clampedDt * 2.2;
            vy[i] += (-2.8 + Math.max(0, windGust - 0.62) * 1.5 * windIntensity) * clampedDt;
            vy[i] = Math.max(-1.6, vy[i]);

            px[i] += vx[i] * clampedDt;
            py[i] += vy[i] * clampedDt;
            pz[i] += vz[i] * clampedDt;
            rx[i] += wx[i] * clampedDt;
            ry[i] += wy[i] * clampedDt;
            rz[i] += wz[i] * clampedDt;

            // Обновляем землю только при приближении к полотну
            if (py[i] <= groundYArr[i] + 0.08 && vy[i] < 0) {
              const gSample = sampleTrackGroundAt(px[i], pz[i]);
              groundYArr[i] = gSample.gy;
              if (py[i] <= gSample.gy + 0.024) {
                py[i] = gSample.gy + 0.022;
                vx[i] *= 0.2;
                vz[i] *= 0.2;
                vy[i] = 0;
                rx[i] = -Math.PI * 0.5 + (Math.random() - 0.5) * 0.14;
                rz[i] = (Math.random() - 0.5) * 0.14;
                wx[i] = 0;
                wy[i] = 0;
                wz[i] = 0;
                airborne[i] = 0;
              }
            }
          }
        } else if (rRole === 1) {
          // === СЛОЙ 2: ЛИСТЬЯ, СПОКОЙНО ПАДАЮЩИЕ С КРОН ДЕРЕВЬЕВ ОТ ВЕТРА ===
          const sway = Math.sin(simT * 2.0 + ph * 2.5);
          vx[i] += (windPushX * 0.72 + sway * 0.9 - vx[i]) * clampedDt * 1.5;
          vz[i] += (windPushZ * 0.72 + Math.cos(simT * 1.8 + ph * 1.9) * 0.9 - vz[i]) * clampedDt * 1.5;
          vy[i] = -(0.72 + Math.abs(Math.sin(simT * 1.5 + ph)) * 0.42 - Math.max(0, windGust - 0.68) * 0.45 * windIntensity);

          px[i] += vx[i] * clampedDt;
          py[i] += vy[i] * clampedDt;
          pz[i] += vz[i] * clampedDt;
          rx[i] += wx[i] * 0.55 * clampedDt;
          ry[i] += wy[i] * 0.55 * clampedDt;
          rz[i] += wz[i] * 0.55 * clampedDt;

          if (py[i] < groundYArr[i] - 0.15) {
            spawnLeaf(i, carPos, carFwdX, carFwdZ, false);
          }
        } else {
          // === СЛОЙ 3: ЛИСТЬЯ, ПЛАВНО ЛЕТЯЩИЕ В ВОЗДУХЕ НАД ДОРОГОЙ НА ВЕТРУ ===
          const vortex = Math.sin(simT * 1.8 + ph * 4.0);
          const vortexC = Math.cos(simT * 1.5 + ph * 3.1);
          vx[i] += (windPushX * 0.95 + vortex * 1.1 - vx[i]) * clampedDt * 1.6;
          vz[i] += (windPushZ * 0.95 + vortexC * 1.1 - vz[i]) * clampedDt * 1.6;
          vy[i] += (vortex * 0.75 - vy[i]) * clampedDt * 1.8;

          px[i] += vx[i] * clampedDt;
          py[i] += vy[i] * clampedDt;
          pz[i] += vz[i] * clampedDt;
          rx[i] += wx[i] * 0.48 * clampedDt;
          ry[i] += wy[i] * 0.48 * clampedDt;
          rz[i] += wz[i] * 0.48 * clampedDt;

          // Удерживаем плавный поток в коридоре 0.35..5.2 м над дорогой
          const relY = py[i] - carPos.y;
          if (relY < 0.30) {
            py[i] = carPos.y + 0.32;
            vy[i] = Math.abs(vy[i]) + 0.55;
          } else if (relY > 5.4) {
            vy[i] = -Math.abs(vy[i]) - 0.45;
          }
        }

        dummy.position.set(px[i], py[i], pz[i]);
        dummy.rotation.set(rx[i], ry[i], rz[i]);
        const sc = scaleArr[i];
        dummy.scale.set(sc, sc, sc);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }

      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      leafGeo.dispose();
      leafTex.dispose();
      leafMat.dispose();
    },
  };
}
