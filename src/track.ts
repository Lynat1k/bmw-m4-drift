import * as THREE from 'three';

export type Season = 'winter' | 'autumn';

export interface TrackSample {
  s: number;
  pos: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  heading: number;
  curvature: number;
  slope: number;
}

export interface PaceNote {
  distance: number;
  direction: -1 | 0 | 1; // -1 = влево, 0 = прямо, +1 = вправо
  severity: 'straight' | 'gentle' | 'medium' | 'sharp' | 'hairpin';
  arrow: string;
  label: string;
  recommendedKmh: number;
}

export interface TrackProjection {
  index: number;
  s: number;
  lateralOffset: number; // + справа от оси дороги, - слева
  sample: TrackSample;
  groundY: number;
  terrainSlopeLat: number; // поперечный наклон сугроба (для реалистичного крена на сугробе)
  snowDepth: number;       // 0 = чистая колея дороги, 0..1 = глубина рыхлого сугроба на обочине
}

export interface TreeCollider {
  x: number;
  z: number;
  radius: number;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const ROAD_HALF_WIDTH = 4.35; // ширина проезжей части 8.7 м
export const SNOWBANK_MAX_LAT = 14.5; // можно заехать далеко в сугробы, но реальные деревья остановят машину раньше!
export const SPRINT_DISTANCE = 2500;

/**
 * Единая детерминированная функция рельефа поперечного профиля трассы:
 * используется одновременно для генерации 3D-ландшафта дороги/обочин И для физики подвески/крена машины!
 * Возвращает относительную высоту над центром дороги (м).
 */
export function evalCrossSectionHeight(s: number, lateralOffset: number, season: Season = 'winter'): number {
  const absLat = Math.abs(lateralOffset);
  const side = lateralOffset >= 0 ? 1 : -1;

  if (season === 'autumn') {
    // Осенний мокрый лесной асфальт: аккуратный профиль полотна с небольшим уклоном стока воды и лёгкими колейными волнами
    if (absLat <= ROAD_HALF_WIDTH) {
      const u = absLat / ROAD_HALF_WIDTH;
      const crown = (1 - u * u) * 0.048;
      const rutL = Math.exp(-Math.pow((lateralOffset - 1.38) / 0.68, 2));
      const rutR = Math.exp(-Math.pow((lateralOffset + 1.38) / 0.68, 2));
      const wave = Math.sin(s * 0.09 + lateralOffset * 0.30) * 0.015;
      return crown - (rutL + rutR) * 0.022 + wave;
    }
    // Пологая осенняя грунтово-лиственная обочина + мягкий кювет + лесные холмы (БЕЗ снежных сугробов!)
    const d = absLat - ROAD_HALF_WIDTH;
    const ditch = -Math.exp(-Math.pow((d - 1.9) / 1.35, 2)) * 0.24;
    const hills =
      Math.max(0, d - 2.6) * 0.055 +
      Math.sin(s * 0.021 + d * 0.09 + side * 1.1) * Math.min(2.2, d * 0.075) +
      Math.cos(s * 0.046 - d * 0.14 + side) * Math.min(0.9, d * 0.035);
    const micro = Math.sin(s * 0.35 + absLat * 0.85) * 0.045 * Math.min(1, d / 1.5);
    return ditch + hills + micro;
  }

  // На проезжей части: живой рельеф зимника (неровные колеи, морозные пучины, снежная «гребёнка» — НЕ гладкое стекло!)
  if (absLat <= ROAD_HALF_WIDTH) {
    const u = absLat / ROAD_HALF_WIDTH;
    const crown = (1 - u * u) * 0.055;
    // Слегка блуждающие накатанные колеи
    const rutShift = Math.sin(s * 0.045) * 0.16;
    const rutL = Math.exp(-Math.pow((lateralOffset - (1.38 + rutShift)) / 0.62, 2));
    const rutR = Math.exp(-Math.pow((lateralOffset + (1.38 - rutShift)) / 0.62, 2));
    // Плавные зимние волны и колейность полотна (выраженный рельеф без высокочастотной «стиральной доски»)
    const heave = Math.sin(s * 0.11 + lateralOffset * 0.38) * 0.024 + Math.cos(s * 0.22 - lateralOffset * 0.45) * 0.014;
    const chop = Math.sin(s * 0.46 + lateralOffset * 0.85) * 0.007;
    const edgeRidge = Math.pow(u, 4) * (0.085 + Math.sin(s * 0.17 + side) * 0.032);
    return crown - (rutL + rutR) * 0.048 + heave + chop + edgeRidge;
  }

  // Натуральные рельефные сугробы (барханы, отвал грейдера, неровные ямы и холмистый лес!)
  const d = absLat - ROAD_HALF_WIDTH; // расстояние от кромки дороги (м)
  const drift1 = Math.sin(s * 0.085 + side * 1.3 + d * 0.22) * 0.26;
  const drift2 = Math.cos(s * 0.033 + side * 2.5 - d * 0.14) * 0.34;
  const lump = Math.sin(s * 0.24 + d * 0.75 + side * 0.9) * Math.cos(s * 0.15 - d * 0.45) * 0.16;
  const micro = Math.sin(s * 0.52 + absLat * 1.15) * 0.065;

  // Неровный отвал снега вдоль обочины (0..3.4 м -> гребни 0.55..1.15 м) + кювет + лесные холмы!
  const bermPeak = 2.0 + Math.sin(s * 0.07 + side) * 0.55;
  const bankBell = Math.exp(-Math.pow((d - bermPeak) / 1.75, 2)) * (0.68 + drift1 * 0.85);
  const rampIntoBank = Math.min(1, d / 1.25);
  const forestHills =
    Math.max(0, d - 3.2) * 0.048 +
    Math.sin(s * 0.019 + d * 0.095 + side * 1.2) * Math.min(2.6, d * 0.085) +
    Math.cos(s * 0.044 - d * 0.16 + side) * Math.min(1.1, d * 0.04);

  return rampIntoBank * 0.18 + bankBell + forestHills + (drift2 + lump + micro) * Math.min(1, d / 1.8);
}

/** Глубина рыхлого снега (0 = накатанная дорога, 0..1 = рыхлая обочина и глубокий сугроб; учитывает ширину авто!) */
export function evalSnowDepth(lateralOffset: number): number {
  const absLat = Math.abs(lateralOffset);
  if (absLat <= ROAD_HALF_WIDTH - 0.85) return 0;
  if (absLat <= ROAD_HALF_WIDTH + 0.15) {
    return ((absLat - (ROAD_HALF_WIDTH - 0.85)) / 1.0) * 0.32;
  }
  return Math.min(1, 0.32 + ((absLat - (ROAD_HALF_WIDTH + 0.15)) / 2.4) * 0.68);
}

export class RallyTrack {
  public readonly samples: TrackSample[] = [];
  public readonly treeColliders: TreeCollider[] = [];
  public readonly step = 2.0; // 2 метра между узлами
  public readonly totalLength: number;
  public readonly seed: number;
  public readonly mode: 'sprint' | 'rally';
  public readonly season: Season;

  constructor(mode: 'sprint' | 'rally', seed = 201434, season: Season = 'winter') {
    this.mode = mode;
    this.seed = seed;
    this.season = season;
    const targetLen = mode === 'sprint' ? SPRINT_DISTANCE + 360 : 8400;
    this.generate(targetLen, seed);
    this.totalLength = this.samples[this.samples.length - 1].s;
  }

  private generate(targetLen: number, seed: number): void {
    const rand = mulberry32(seed);
    const numSteps = Math.floor(targetLen / this.step);

    // Генерируем последовательность сегментов (прямики + разнообразные раллийные повороты)
    interface Seg {
      sStart: number;
      sEnd: number;
      peakCurvature: number;
    }
    const segs: Seg[] = [];
    // Стартовый разгонный участок 85 м — прямой, чтобы красиво войти в ритм
    let cursor = 85;
    let lastDir = rand() < 0.5 ? 1 : -1;

    while (cursor < targetLen - 160) {
      // Короткий или средний прямик между поворотами
      const straightLen = 35 + rand() * 75;
      cursor += straightLen;
      if (cursor >= targetLen - 160) break;

      // Чередуем направление (иногда делаем S-связку, иногда двойной поворот в ту же сторону)
      const dir = rand() < 0.78 ? -lastDir : lastDir;
      lastDir = dir;

      const roll = rand();
      let len: number;
      let peak: number;
      if (roll < 0.30) {
        // Быстрая пологая дуга (100–125 км/ч)
        len = 95 + rand() * 65;
        peak = 0.0065 + rand() * 0.0045;
      } else if (roll < 0.65) {
        // Средний раллийный поворот (75–95 км/ч)
        len = 75 + rand() * 55;
        peak = 0.0115 + rand() * 0.0065;
      } else if (roll < 0.90) {
        // Крутой поворот под занос (50–70 км/ч)
        len = 62 + rand() * 38;
        peak = 0.0185 + rand() * 0.0085;
      } else {
        // Коварная шпилька в тумане (35–50 км/ч)
        len = 56 + rand() * 24;
        peak = 0.028 + rand() * 0.009;
      }

      segs.push({ sStart: cursor, sEnd: cursor + len, peakCurvature: dir * peak });
      cursor += len;
    }

    // Интегрируем курс, позицию (x, y, z) и плавные перепады высот
    let x = 0;
    let z = 0;
    let heading = 0; // 0 = вперёд по +Z, +heading поворачивает вправо (-X -> +X? Проверим!)
    // Примем конвенцию:
    // forward = (sin(heading), 0, cos(heading))
    // right   = (-cos(heading), 0, sin(heading)) -> проверка: forward x up = (sin, 0, cos) x (0, 1, 0) = (-cos, 0, sin) = right!
    // Если curvature > 0 (поворот вправо), значит d(heading)/ds < 0! (Поворот вокруг +Y по часовой стрелке, вид сверху.)
    // Проверим: heading=0 -> forward=(0,0,1), right=(-1,0,0). Поворот вправо = смещение к right=(-1,0,0), значит sin(heading) становится отрицательным -> heading уменьшается!
    // Чтобы не путаться, пусть:
    // forward = (-sin(heading), 0, cos(heading)) -> right = (-cos(heading), 0, -sin(heading))?
    // Проще в классических координатах: +Z = вперёд, -X = право, +X = лево (правая СК Three.js, где Y вверх).
    // Если heading = 0: forward = (0, 0, 1), right = (-1, 0, 0).
    // При повороте ВПРАВО (на +curvature) forward поворачивается в сторону right=(-1,0,0):
    // forward = (-sin(h), 0, cos(h)), right = (-cos(h), 0, -sin(h))!
    // Проверка: forward × up = (-sin h, 0, cos h) × (0, 1, 0) = (-cos h, 0, -sin h) = right!
    // Производная d(forward)/dh = (-cos h, 0, -sin h) = +right! Идеально! Значит +curvature (вправо) => heading += curvature * ds!

    const phase1 = rand() * Math.PI * 2;
    const phase2 = rand() * Math.PI * 2;
    const phase3 = rand() * Math.PI * 2;

    const evalHeight = (s: number): number => {
      // На самом старте (s < 40) плавный выход из 0
      const ramp = Math.min(1, s / 60);
      const h =
        Math.sin(s * 0.0042 + phase1) * 4.5 +
        Math.sin(s * 0.0115 + phase2) * 1.9 +
        Math.cos(s * 0.023 + phase3) * 0.65;
      return h * ramp;
    };

    const rawCurv = new Float64Array(numSteps + 1);
    for (const seg of segs) {
      const i0 = Math.max(0, Math.floor(seg.sStart / this.step));
      const i1 = Math.min(numSteps, Math.ceil(seg.sEnd / this.step));
      const len = Math.max(1, seg.sEnd - seg.sStart);
      for (let i = i0; i <= i1; i++) {
        const s = i * this.step;
        const u = Math.max(0, Math.min(1, (s - seg.sStart) / len));
        // Плавный колокол sin^2(pi * u) — идеальный клотоидный вход и выход из поворота!
        const w = Math.sin(u * Math.PI);
        rawCurv[i] += seg.peakCurvature * w * w;
      }
    }

    for (let i = 0; i <= numSteps; i++) {
      const s = i * this.step;
      const k = rawCurv[i];
      const y = evalHeight(s);
      const yNext = evalHeight(s + this.step);
      const slope = (yNext - y) / this.step;

      const fx = -Math.sin(heading);
      const fz = Math.cos(heading);
      const tangent = new THREE.Vector3(fx, slope, fz).normalize();
      const right = new THREE.Vector3(-Math.cos(heading), 0, -Math.sin(heading));

      this.samples.push({
        s,
        pos: new THREE.Vector3(x, y, z),
        tangent,
        right,
        heading,
        curvature: k,
        slope,
      });

      // Шаг вперёд по среднему курсу (метод средней точки)
      const hMid = heading + k * this.step * 0.5;
      x += -Math.sin(hMid) * this.step;
      z += Math.cos(hMid) * this.step;
      heading += k * this.step;
    }
  }

  public sampleAtS(s: number): TrackSample {
    const clampedS = Math.max(0, Math.min(this.totalLength, s));
    const fIdx = clampedS / this.step;
    const i0 = Math.min(this.samples.length - 2, Math.floor(fIdx));
    const t = fIdx - i0;
    const a = this.samples[i0];
    const b = this.samples[i0 + 1];

    return {
      s: clampedS,
      pos: a.pos.clone().lerp(b.pos, t),
      tangent: a.tangent.clone().lerp(b.tangent, t).normalize(),
      right: a.right.clone().lerp(b.right, t).normalize(),
      heading: a.heading + (b.heading - a.heading) * t,
      curvature: a.curvature + (b.curvature - a.curvature) * t,
      slope: a.slope + (b.slope - a.slope) * t,
    };
  }

  /** Быстрая проекция позиции машины на трассу (ищет в окне вокруг hintIndex) */
  public project(worldPos: THREE.Vector3, hintIndex: number): TrackProjection {
    const n = this.samples.length;
    const start = Math.max(0, hintIndex - 35);
    const end = Math.min(n - 1, hintIndex + 60);

    let bestIdx = Math.max(0, Math.min(n - 1, hintIndex));
    let bestD2 = Infinity;

    for (let i = start; i <= end; i++) {
      const p = this.samples[i].pos;
      const dx = worldPos.x - p.x;
      const dz = worldPos.z - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = i;
      }
    }

    // Уточняем суб-сегментную координату s между соседними сэмплами
    const base = this.samples[bestIdx];
    const dx = worldPos.x - base.pos.x;
    const dz = worldPos.z - base.pos.z;
    const along = dx * base.tangent.x + dz * base.tangent.z;
    const exactS = Math.max(0, Math.min(this.totalLength, base.s + along));
    const exact = this.sampleAtS(exactS);

    const ex = worldPos.x - exact.pos.x;
    const ez = worldPos.z - exact.pos.z;
    const lateralOffset = ex * exact.right.x + ez * exact.right.z;

    const hCenter = evalCrossSectionHeight(exactS, lateralOffset, this.season);
    const hDelta = 0.85;
    const hRight = evalCrossSectionHeight(exactS, lateralOffset + hDelta, this.season);
    const hLeft = evalCrossSectionHeight(exactS, lateralOffset - hDelta, this.season);
    const snowDepth = evalSnowDepth(lateralOffset);

    // Зимой машина продавливает рыхлый сугроб; осенью идёт по твёрдой влажной грунтовой обочине
    const rawSupport = (hCenter * 0.55 + (hLeft + hRight) * 0.225);
    const snowSink =
      this.season === 'winter' && snowDepth > 0.01
        ? Math.min(0.46, Math.max(0, rawSupport - 0.04) * (0.48 + snowDepth * 0.24))
        : 0;
    const hSupport = rawSupport - snowSink;

    const terrainSlopeLat =
      ((hRight - hLeft) / (2 * hDelta)) * (this.season === 'winter' ? 1.0 - snowDepth * 0.58 : 0.85);

    return {
      index: bestIdx,
      s: exactS,
      lateralOffset,
      sample: exact,
      groundY: exact.pos.y + hSupport,
      terrainSlopeLat,
      snowDepth,
    };
  }

  /** Штурманская подсказка на ближайший поворот впереди (18..165 м) */
  public getNextPaceNote(currentS: number): PaceNote {
    const startIdx = Math.max(0, Math.floor((currentS + 14) / this.step));
    const endIdx = Math.min(this.samples.length - 1, Math.floor((currentS + 165) / this.step));

    let peakAbs = 0;
    let peakVal = 0;
    let peakIdx = startIdx;

    for (let i = startIdx; i <= endIdx; i++) {
      const k = this.samples[i].curvature;
      const ak = Math.abs(k);
      if (ak > peakAbs) {
        peakAbs = ak;
        peakVal = k;
        peakIdx = i;
      }
      // Если уже нашли заметный поворот и он начал спадать — фиксируем именно этот ближайший поворот
      if (peakAbs > 0.0065 && ak < peakAbs * 0.45) {
        break;
      }
    }

    if (peakAbs < 0.0055) {
      return {
        distance: 150,
        direction: 0,
        severity: 'straight',
        arrow: '↑',
        label: 'Прямик',
        recommendedKmh: 130,
      };
    }

    // Ищем точку начала входа в поворот
    let entryIdx = peakIdx;
    while (entryIdx > startIdx && Math.abs(this.samples[entryIdx].curvature) > peakAbs * 0.35) {
      entryIdx--;
    }

    const dist = Math.max(0, Math.round(this.samples[entryIdx].s - currentS));
    const dir: -1 | 1 = peakVal > 0 ? 1 : -1;

    if (peakAbs >= 0.025) {
      return {
        distance: dist,
        direction: dir,
        severity: 'hairpin',
        arrow: dir === 1 ? '↱' : '↰',
        label: dir === 1 ? 'Шпилька вправо!' : 'Шпилька влево!',
        recommendedKmh: 45,
      };
    }
    if (peakAbs >= 0.017) {
      return {
        distance: dist,
        direction: dir,
        severity: 'sharp',
        arrow: dir === 1 ? '→' : '←',
        label: dir === 1 ? 'Крутой правый' : 'Крутой левый',
        recommendedKmh: 65,
      };
    }
    if (peakAbs >= 0.011) {
      return {
        distance: dist,
        direction: dir,
        severity: 'medium',
        arrow: dir === 1 ? '↗' : '↖',
        label: dir === 1 ? 'Средний правый' : 'Средний левый',
        recommendedKmh: 85,
      };
    }
    return {
      distance: dist,
      direction: dir,
      severity: 'gentle',
      arrow: dir === 1 ? '↗' : '↖',
      label: dir === 1 ? 'Плавный правый' : 'Плавный левый',
      recommendedKmh: 105,
    };
  }

  /** Возвращает точки дороги в локальной 2D-системе машины для отрисовки мини-карты поворота */
  public getUpcomingLocalPoints(
    carPos: THREE.Vector3,
    carHeading: number,
    currentS: number,
    lookaheadMeters = 135,
  ): Array<{ x: number; y: number }> {
    const out: Array<{ x: number; y: number }> = [];
    const fx = -Math.sin(carHeading);
    const fz = Math.cos(carHeading);
    const rx = -Math.cos(carHeading);
    const rz = -Math.sin(carHeading);

    const stepM = 4;
    for (let ds = 0; ds <= lookaheadMeters; ds += stepM) {
      const s = currentS + ds;
      if (s > this.totalLength) break;
      const sample = this.sampleAtS(s);
      const dx = sample.pos.x - carPos.x;
      const dz = sample.pos.z - carPos.z;
      const localRight = dx * rx + dz * rz;
      const localForward = dx * fx + dz * fz;
      out.push({ x: localRight, y: localForward });
    }
    return out;
  }
}
