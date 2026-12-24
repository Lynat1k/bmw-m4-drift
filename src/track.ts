import * as THREE from 'three';

export type Season = 'winter' | 'autumn';
export type TrackLocation = 'forest' | 'mountain' | 'coastal';

export interface MountainFeatureSpan {
  kind: 'bridge' | 'tunnel' | 'viaduct';
  sStart: number;
  sEnd: number;
}

export interface GuardrailSpan {
  sStart: number;
  sEnd: number;
  side: 1;
  style?: 'metal' | 'stone';
}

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
export const MOUNTAIN_GUARDRAIL_LAT = ROAD_HALF_WIDTH + 0.62; // внутренняя грань W-отбойника (4.97 м)
export const MOUNTAIN_CLIFF_TOE_LAT = ROAD_HALF_WIDTH + 0.58; // подножие левой скалы (4.93 м)
export const MOUNTAIN_BRIDGE_RAIL_LAT = ROAD_HALF_WIDTH + 0.48; // внутренняя грань перил моста (4.83 м)
export const MOUNTAIN_TUNNEL_WALL_LAT = ROAD_HALF_WIDTH + 0.86; // внутренняя стена тоннеля (5.21 м)

export const SEA_LEVEL_Y = 0.0; // мировой уровень океана на прибрежной трассе
export const COASTAL_PARAPET_LAT = ROAD_HALF_WIDTH + 0.62; // внутренняя грань каменного парапета / отбойника
export const COASTAL_VIADUCT_RAIL_LAT = ROAD_HALF_WIDTH + 0.50; // внутренняя грань перил морской эстакады
export const COASTAL_CLIFF_TOE_LAT = ROAD_HALF_WIDTH + 0.62; // подножие левой прибрежной скалы

/** Коэффициент пляжной бухты (0 = высокий скальный карниз, 1 = низкий песчаный пляж) */
export function evalCoastalCoveFactor(s: number): number {
  const ramp = Math.min(1, Math.max(0, s) / 90);
  const w1 = 0.5 - 0.5 * Math.cos(s * 0.0054 + 0.45);
  const w2 = 0.5 - 0.5 * Math.sin(s * 0.0125 - 0.3);
  return THREE.MathUtils.clamp((w1 * 0.72 + w2 * 0.28) * ramp, 0, 1);
}

/** Базовая высота полотна прибрежного шоссе над уровнем океана (всегда >= +2.1 м) */
export function evalCoastalRoadHeight(s: number): number {
  const cove = evalCoastalCoveFactor(s);
  const bluffH = 2.4 + (1.0 - cove) * 14.2 + Math.sin(s * 0.017 + 0.8) * 1.05 * (1.0 - cove * 0.6);
  return Math.max(2.1, bluffH);
}

/** Выраженность скалистого мыса с маяком (0..1) в точке s */
export function evalCoastalHeadlandFactor(s: number, headlands?: readonly number[]): number {
  if (!headlands || headlands.length === 0) return 0;
  let best = 0;
  for (let i = 0; i < headlands.length; i++) {
    const d = Math.abs(s - headlands[i]);
    if (d < 46) {
      const u = 1.0 - d / 46;
      const bell = u * u * (3 - 2 * u);
      if (bell > best) best = bell;
    }
  }
  return best;
}

/** Плавный фактор морской эстакады (0..1) с пологими скальными устоями на торцах */
export function evalCoastalViaductFactor(
  s: number,
  features?: readonly MountainFeatureSpan[],
): number {
  if (!features || features.length === 0) return 0;
  let best = 0;
  const ramp = 22.0;
  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    if (f.kind !== 'viaduct') continue;
    const s0 = f.sStart - 2.0;
    const s1 = f.sEnd + 2.0;
    if (s > s0 && s < s1) {
      const u = Math.max(0, Math.min(1, Math.min((s - s0) / ramp, (s1 - s) / ramp)));
      const bell = u * u * (3 - 2 * u);
      if (bell > best) best = bell;
    }
  }
  return best;
}

/**
 * Единая детерминированная функция рельефа поперечного профиля трассы:
 * используется одновременно для генерации 3D-ландшафта дороги/обочин И для физики подвески/крена машины!
 * Возвращает относительную высоту над центром дороги (м).
 */
export function evalCrossSectionHeight(
  s: number,
  lateralOffset: number,
  season: Season = 'winter',
  location: TrackLocation = 'forest',
  feature: MountainFeatureSpan | null = null,
  forTerrainMesh = false,
  headlands?: readonly number[],
  features?: readonly MountainFeatureSpan[],
): number {
  const absLat = Math.abs(lateralOffset);
  const side = lateralOffset >= 0 ? 1 : -1;

  if (location === 'coastal') {
    const roadY = evalCoastalRoadHeight(s);
    const cove = evalCoastalCoveFactor(s);
    const featList = features ?? (feature ? [feature] : undefined);

    if (!forTerrainMesh && feature?.kind === 'viaduct' && absLat <= ROAD_HALF_WIDTH + 0.48) {
      // Ровный бетонный настил эстакады с едва ощутимым деформационным швом
      return 0.025 + Math.sin(s * 0.55) * 0.002;
    }

    if (!forTerrainMesh && absLat <= ROAD_HALF_WIDTH) {
      const u = absLat / ROAD_HALF_WIDTH;
      const crown = (1 - u * u) * 0.042;
      const waveAmp = season === 'autumn' ? 0.008 : 0.015;
      const wave = Math.sin(s * 0.08 + lateralOffset * 0.28) * waveAmp;
      return crown + wave;
    }

    const vBell = forTerrainMesh ? evalCoastalViaductFactor(s, featList) : 0;

    if (forTerrainMesh && absLat <= ROAD_HALF_WIDTH && vBell <= 0.0001) {
      const u = absLat / ROAD_HALF_WIDTH;
      const crown = (1 - u * u) * 0.042;
      const waveAmp = season === 'autumn' ? 0.008 : 0.015;
      const wave = Math.sin(s * 0.08 + lateralOffset * 0.28) * waveAmp;
      return crown + wave;
    }

    // Левая сторона (-right): зелёный склон горы со скальными срезами; на эстакаде плавно уходит под воду и поднимается за ней сплошной скалой!
    if (lateralOffset < 0) {
      const d = Math.max(0, -lateralOffset - ROAD_HALF_WIDTH);
      const ditch = d > 0 ? -Math.exp(-Math.pow((d - 0.45) / 0.42, 2)) * 0.14 : 0;
      const r1 = 1.0 - Math.abs(Math.sin(s * 0.072 + d * 0.27));
      const r2 = 1.0 - Math.abs(Math.sin(s * 0.18 - d * 0.52 + 0.9));
      const cliffRidged = ((r1 * r1 - 0.5) * 2.4 + (r2 - 0.5) * 1.1) * Math.min(1, d / 2.6);
      const cliffBench = -Math.exp(-Math.pow((d - 5.2) / 1.7, 2)) * 1.6;
      const cliffH = Math.min(32, Math.pow(Math.max(0, d - 0.65), 0.86) * 3.15) + cliffBench + cliffRidged;

      // Пологая зелёная терраса под прибрежные домики (d = 10..21 м) и горный склон выше
      const villageShelf = Math.exp(-Math.pow((d - 14.5) / 5.5, 2));
      const slopeRise = Math.min(34, Math.pow(Math.max(0, d - 0.5), 0.84) * 1.38);
      const terracedH = slopeRise * (1.0 - villageShelf * 0.42) + Math.sin(s * 0.045 + d * 0.14) * 0.65 * Math.min(1, d / 4.0);

      const landBlend = THREE.MathUtils.smoothstep(cove, 0.25, 0.72);
      const normalLeftRelY =
        d <= 0.0001
          ? 0
          : ditch + THREE.MathUtils.lerp(Math.max(0, cliffH), Math.max(0, terracedH), landBlend);

      if (vBell > 0.0001) {
        const seabedRelY = -roadY - 4.8 + Math.sin(s * 0.19 + lateralOffset * 0.35) * 0.40;
        const dCliff = Math.max(0, d - 9.5);
        const r1v = 1.0 - Math.abs(Math.sin(s * 0.072 + dCliff * 0.27));
        const r2v = 1.0 - Math.abs(Math.sin(s * 0.18 - dCliff * 0.52 + 0.9));
        const cragV = ((r1v * r1v - 0.5) * 2.4 + (r2v - 0.5) * 1.1) * Math.min(1, dCliff / 2.6);
        const riseV = Math.min(roadY + 36.0, Math.pow(dCliff, 0.88) * 3.45);
        const viaductLeftRelY = seabedRelY + riseV + cragV;
        return THREE.MathUtils.lerp(normalLeftRelY, viaductLeftRelY, vBell);
      }
      return normalLeftRelY;
    }

    // Правая сторона (+right): скалистый утёс / пляжная бухта; на эстакаде плавно переходит в морское дно без обрывов!
    const d = Math.max(0, lateralOffset - ROAD_HALF_WIDTH);
    const shoulderBluff = -Math.min(1.45, d) * 0.07;
    const bluffNoise =
      (Math.sin(s * 0.09 - d * 0.25) * 0.85 + Math.cos(s * 0.21 + d * 0.48) * 0.42) *
      Math.min(1, Math.max(0, d - 1.4) / 2.5);
    const bluffDrop = -Math.min(roadY + 11.5, Math.pow(Math.max(0, d - 1.45), 1.06) * 2.55);
    const bluffRelY = shoulderBluff + bluffDrop + bluffNoise;

    const beachRip = Math.sin(s * 0.12 + d * 0.35) * 0.12 * Math.min(1, d / 3.0);
    const beachRelY = Math.max(
      -roadY - 9.5,
      -d * 0.20 - Math.pow(Math.max(0, d - 11.0), 1.28) * 0.34 + beachRip,
    );

    const baseOceanY = THREE.MathUtils.lerp(bluffRelY, beachRelY, cove);
    if (vBell > 0.0001) {
      const seabedRelY =
        -roadY - 5.2 - Math.min(6.5, d * 0.16) + Math.sin(s * 0.19 + lateralOffset * 0.35) * 0.40;
      return THREE.MathUtils.lerp(baseOceanY, seabedRelY, vBell);
    }

    void headlands;
    return baseOceanY;
  }

  if (location === 'mountain') {
    if (feature?.kind === 'bridge') {
      if (!forTerrainMesh && absLat <= ROAD_HALF_WIDTH + 0.45) {
        // Ровный деревянный настил моста с едва ощутимым шагом досок под колёсами
        return 0.03 + Math.sin(s * 14.0) * 0.0035;
      }
      if (forTerrainMesh) {
        const spanLen = feature.sEnd - feature.sStart;
        const uGorge = Math.max(0, Math.min(1, (s - (feature.sStart - 8)) / (spanLen + 16)));
        const gorgeBell = Math.pow(Math.sin(uGorge * Math.PI), 1.35);
        const alcoveRecess = 9.8 * gorgeBell;
        // Глубокая ниша-амфитеатр в левой скале под водопад, чтобы весь каскад 22 м был открыт с дороги и моста!
        if (lateralOffset < -ROAD_HALF_WIDTH) {
          const dCliff = -lateralOffset - ROAD_HALF_WIDTH;
          const alcoveEdge = 2.0 + alcoveRecess;
          if (dCliff <= alcoveEdge) {
            const k = Math.max(0, Math.min(1, dCliff / alcoveEdge));
            const poolBed = -10.8 * gorgeBell * (1 - k * 0.25);
            return poolBed + Math.sin(s * 0.25 + dCliff * 0.5) * 0.35;
          }
          const dBack = dCliff - alcoveEdge;
          const rockNoise =
            Math.sin(s * 0.09 + dCliff * 0.25) * 1.45 +
            Math.cos(s * 0.21 - dCliff * 0.45) * 0.65;
          return Math.min(30, -10.8 * gorgeBell + Math.pow(dBack, 0.86) * 4.4) + rockNoise;
        }
        const sideDrop =
          lateralOffset > ROAD_HALF_WIDTH
            ? -Math.min(28, Math.pow(Math.max(0, lateralOffset - ROAD_HALF_WIDTH - 1.2), 0.92) * 2.4)
            : 0;
        const bedNoise = Math.sin(s * 0.28 + lateralOffset * 0.55) * 0.35;
        return -11.0 * gorgeBell + sideDrop * 0.55 + bedNoise;
      }
    }

    if (absLat <= ROAD_HALF_WIDTH) {
      const u = absLat / ROAD_HALF_WIDTH;
      const crown = (1 - u * u) * 0.042;
      const waveAmp = season === 'autumn' ? 0.010 : 0.018;
      const wave = Math.sin(s * 0.09 + lateralOffset * 0.32) * waveAmp;
      return crown + wave;
    }

    const tunnelShift = feature?.kind === 'tunnel' && forTerrainMesh ? 0.95 : 0;

    if (lateralOffset < -ROAD_HALF_WIDTH) {
      // Левая сторона: скалистый уступ с острыми многооктавными гранями (ridged noise), контрфорсами и двумя террасами для сосен/кустов
      const d = -lateralOffset - ROAD_HALF_WIDTH;
      const dEff = Math.max(0, d - tunnelShift);
      const rockDitch = -Math.exp(-Math.pow((dEff - 0.38) / 0.36, 2)) * 0.14;
      const bench1 = -Math.exp(-Math.pow((dEff - 4.8) / 1.55, 2)) * 1.9;
      const bench2 = -Math.exp(-Math.pow((dEff - 10.5) / 2.2, 2)) * 2.4;
      const r1 = 1.0 - Math.abs(Math.sin(s * 0.085 + dEff * 0.31));
      const r2 = 1.0 - Math.abs(Math.sin(s * 0.21 - dEff * 0.58 + 1.1));
      const r3 = 1.0 - Math.abs(Math.sin(s * 0.47 + dEff * 1.07 - 0.6));
      const ridged = ((r1 * r1 - 0.5) * 2.6 + (r2 * r2 - 0.5) * 1.35 + (r3 - 0.5) * 0.65) * Math.min(1, dEff / 2.2);
      const buttress =
        (1.0 - Math.abs(Math.sin(s * 0.052 + Math.cos(dEff * 0.18) * 0.8))) * 2.2 * Math.min(1, dEff / 2.6);
      const strata = Math.sin(dEff * 1.18 + Math.sin(s * 0.09) * 1.2) * 0.55 * Math.min(1, dEff / 2.5);
      const cliffRise = Math.min(31, Math.pow(Math.max(0, dEff - 0.65), 0.88) * 3.45);
      return rockDitch + Math.max(0, cliffRise + bench1 + bench2) + buttress * 0.65 + ridged + strata;
    }

    // Правая сторона: ровное гравийно-травяное плечо (1.45 м) под стойки отбойника, далее резкий лесистый обрыв вниз (-20..-38 м)
    const d = lateralOffset - ROAD_HALF_WIDTH;
    const dEff = Math.max(0, d - tunnelShift);
    const shoulder = -Math.min(1.45, dEff) * 0.08;
    const a1 = 1.0 - Math.abs(Math.sin(s * 0.072 - dEff * 0.25));
    const a2 = 1.0 - Math.abs(Math.cos(s * 0.19 + dEff * 0.49));
    const abyssNoise =
      ((a1 * a1 - 0.5) * 1.9 + (a2 - 0.5) * 0.95) * Math.min(1, Math.max(0, dEff - 1.25) / 2.6);
    const drop = -Math.min(38, Math.pow(Math.max(0, dEff - 1.45), 0.94) * 2.95);
    return shoulder + drop + abyssNoise;
  }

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

/** Глубина рыхлого снега (0 = накатанная дорога, 0..1 = рыхлая обочина/сугроб/песок; учитывает ширину авто!) */
export function evalSnowDepth(
  lateralOffset: number,
  season: Season = 'winter',
  location: TrackLocation = 'forest',
  s = 0,
): number {
  const absLat = Math.abs(lateralOffset);
  if (location === 'coastal') {
    if (absLat <= ROAD_HALF_WIDTH - 0.35) return 0;
    if (season === 'winter') {
      return Math.min(0.38, ((absLat - (ROAD_HALF_WIDTH - 0.35)) / 1.8) * 0.38);
    }
    // Летом на песчаном пляже справа — лёгкая вязкость песка
    if (lateralOffset > ROAD_HALF_WIDTH + 0.5 && evalCoastalCoveFactor(s) >= 0.52) {
      return Math.min(0.42, 0.15 + ((lateralOffset - (ROAD_HALF_WIDTH + 0.5)) / 8.0) * 0.27);
    }
    return 0;
  }
  if (location === 'mountain') {
    if (season === 'autumn') return 0;
    if (absLat <= ROAD_HALF_WIDTH - 0.45) return 0;
    return Math.min(0.34, ((absLat - (ROAD_HALF_WIDTH - 0.45)) / 1.45) * 0.34);
  }
  if (absLat <= ROAD_HALF_WIDTH - 0.85) return 0;
  if (absLat <= ROAD_HALF_WIDTH + 0.15) {
    return ((absLat - (ROAD_HALF_WIDTH - 0.85)) / 1.0) * 0.32;
  }
  return Math.min(1, 0.32 + ((absLat - (ROAD_HALF_WIDTH + 0.15)) / 2.4) * 0.68);
}

export class RallyTrack {
  public readonly samples: TrackSample[] = [];
  public readonly treeColliders: TreeCollider[] = [];
  public readonly features: MountainFeatureSpan[] = [];
  public readonly guardrails: GuardrailSpan[] = [];
  public readonly headlands: number[] = [];
  public readonly step = 2.0; // 2 метра между узлами
  public readonly totalLength: number;
  public readonly seed: number;
  public readonly mode: 'sprint' | 'rally';
  public readonly season: Season;
  public readonly location: TrackLocation;

  constructor(
    mode: 'sprint' | 'rally',
    seed = 201434,
    season: Season = 'winter',
    location: TrackLocation = 'forest',
  ) {
    this.mode = mode;
    this.seed = seed;
    this.season = season;
    this.location = location;
    const targetLen = mode === 'sprint' ? SPRINT_DISTANCE + 360 : 8400;
    this.generate(targetLen, seed);
    this.totalLength = this.samples[this.samples.length - 1].s;
  }

  public getFeatureAtS(s: number): MountainFeatureSpan | null {
    for (let i = 0; i < this.features.length; i++) {
      const f = this.features[i];
      if (s >= f.sStart && s <= f.sEnd) return f;
      if (f.sStart > s) break;
    }
    return null;
  }

  public hasGuardrailAtS(s: number): boolean {
    return this.getGuardrailSpanAtS(s) !== null;
  }

  public getGuardrailSpanAtS(s: number): GuardrailSpan | null {
    for (let i = 0; i < this.guardrails.length; i++) {
      const g = this.guardrails[i];
      if (s >= g.sStart && s <= g.sEnd) return g;
      if (g.sStart > s) break;
    }
    return null;
  }

  /**
   * Возвращает поперечную координату внутренней грани металлического отбойника / каменного парапета в точке s
   * с учётом отогнутых торцов и плавного 5.5 м раструба захода, чтобы авто на обочине
   * не могло проскочить за спинку отбойника и «насадиться» на его торец.
   */
  public getGuardrailWallLatAtS(s: number, currentLat = 0): number | null {
    if (this.location !== 'mountain' && this.location !== 'coastal') return null;
    const baseWallLat = this.location === 'coastal' ? COASTAL_PARAPET_LAT : MOUNTAIN_GUARDRAIL_LAT;
    for (let i = 0; i < this.guardrails.length; i++) {
      const g = this.guardrails[i];
      if (s >= g.sStart && s <= g.sEnd) {
        const endDist = Math.min(s - g.sStart, g.sEnd - s);
        const flare = g.style === 'stone' ? 0 : endDist < 2.4 ? (1 - endDist / 2.4) * 0.18 : 0;
        return baseWallLat + flare;
      }
      if (s >= g.sStart - 5.5 && s < g.sStart) {
        if (this.getFeatureAtS(s) === null && currentLat <= baseWallLat + 1.45) {
          const u = (g.sStart - s) / 5.5;
          return baseWallLat + (g.style === 'stone' ? 0 : 0.18) + u * 1.25;
        }
        return null;
      }
      if (g.sStart > s + 5.5) break;
    }
    return null;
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
    let estHeading = 0;

    if (this.location === 'mountain') {
      while (cursor < targetLen - 180) {
        // Короткий/средний перегон между затяжными серпантинными дугами и шпильками
        const straightLen = 40 + rand() * 45;
        cursor += straightLen;
        if (cursor >= targetLen - 180) break;

        // Строго ограничиваем увод курса вокруг +Z (±1.88 рад), чтобы трасса НИКОГДА не пересекала сама себя!
        let dir: number;
        if (estHeading > 1.10) dir = -1;
        else if (estHeading < -1.10) dir = 1;
        else dir = rand() < 0.80 ? -lastDir : lastDir;
        lastDir = dir;

        const roll = rand();
        let len: number;
        let peak: number;
        if (roll < 0.45) {
          // Затяжная дуга для долгого управляемого дрифта (2-3 передача)
          len = 110 + rand() * 65;
          peak = 0.012 + rand() * 0.008;
        } else if (roll < 0.85) {
          // Широкая горная шпилька
          len = 72 + rand() * 28;
          peak = 0.022 + rand() * 0.008;
        } else {
          // Быстрый переклад между связками
          len = 65 + rand() * 35;
          peak = 0.010 + rand() * 0.006;
        }

        // Гарантируем |estHeading + dir * 0.5 * peak * len| <= 1.88
        const maxDelta = 1.88 - Math.sign(dir) * estHeading;
        if (maxDelta <= 0.15) {
          dir = -dir;
          lastDir = dir;
        }
        const safeDelta = Math.max(0.2, 1.88 - dir * estHeading);
        const maxPeak = (2 * safeDelta) / len;
        peak = Math.min(peak, maxPeak);

        segs.push({ sStart: cursor, sEnd: cursor + len, peakCurvature: dir * peak });
        estHeading += dir * 0.5 * peak * len;
        cursor += len;
      }
    } else if (this.location === 'coastal') {
      while (cursor < targetLen - 180) {
        const straightLen = 48 + rand() * 58;
        cursor += straightLen;
        if (cursor >= targetLen - 180) break;

        // Строго ограничиваем курс в [-0.92, +0.92] рад, чтобы океан справа ВСЕГДА оставался открытым до горизонта!
        let dir: number;
        if (estHeading > 0.58) dir = -1;
        else if (estHeading < -0.58) dir = 1;
        else dir = rand() < 0.80 ? -lastDir : lastDir;
        lastDir = dir;

        const roll = rand();
        let len: number;
        let peak: number;
        if (roll < 0.50) {
          // Скоростные прибрежные S-связки и затяжные дуги
          len = 95 + rand() * 70;
          peak = 0.008 + rand() * 0.007;
        } else if (roll < 0.84) {
          // Широкий вираж вдоль мыса
          len = 80 + rand() * 40;
          peak = 0.015 + rand() * 0.008;
        } else {
          // Закрученная шпилька на скалистом выступе
          len = 64 + rand() * 22;
          peak = 0.022 + rand() * 0.008;
        }

        const maxDelta = 0.92 - Math.sign(dir) * estHeading;
        if (maxDelta <= 0.14) {
          dir = -dir;
          lastDir = dir;
        }
        const safeDelta = Math.max(0.18, 0.92 - dir * estHeading);
        const maxPeak = (2 * safeDelta) / len;
        peak = Math.min(peak, maxPeak);

        segs.push({ sStart: cursor, sEnd: cursor + len, peakCurvature: dir * peak });
        estHeading += dir * 0.5 * peak * len;
        cursor += len;
      }
    } else {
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

    // Для горного серпантина планируем непересекающиеся деревянные мосты (с водопадами) и скальные тоннели
    if (this.location === 'mountain') {
      const maxAbsCurv = (s0: number, s1: number): number => {
        const i0 = Math.max(0, Math.floor(s0 / this.step));
        const i1 = Math.min(numSteps, Math.ceil(s1 / this.step));
        let m = 0;
        for (let i = i0; i <= i1; i++) {
          const a = Math.abs(rawCurv[i]);
          if (a > m) m = a;
        }
        return m;
      };
      const overlapsBlocked = (s0: number, s1: number): boolean => {
        if (s0 < 160 || s1 > targetLen - 180) return true;
        // Запрещаем попадание на финишную арку спринта [2420, 2570]
        if (s0 <= 2570 && s1 >= 2420) return true;
        for (const f of this.features) {
          if (s0 < f.sEnd + 65 && s1 > f.sStart - 65) return true;
        }
        return false;
      };

      let fCursor = 210 + rand() * 90;
      let nextKind: 'bridge' | 'tunnel' = 'bridge';
      while (fCursor < targetLen - 250) {
        const desiredLen =
          nextKind === 'bridge'
            ? 38 + Math.round(rand() * 10)
            : 58 + Math.round(rand() * 24);
        const curvLimit = nextKind === 'bridge' ? 0.011 : 0.015;
        let placed = false;
        // Ищем ближайшее плавное окно в радиусе +260 м (сначала строгое, затем чуть более гибкое для гарантии количества!)
        for (let attempt = 0; attempt < 2 && !placed; attempt++) {
          const lim = attempt === 0 ? curvLimit : curvLimit + 0.008;
          for (let offset = 0; offset <= 260; offset += 10) {
            const s0 = fCursor + offset;
            const s1 = s0 + desiredLen;
            if (overlapsBlocked(s0, s1)) continue;
            if (maxAbsCurv(s0, s1) <= lim) {
              this.features.push({ kind: nextKind, sStart: s0, sEnd: s1 });
              fCursor = s1 + (nextKind === 'bridge' ? 320 : 280) + rand() * 140;
              nextKind = nextKind === 'bridge' ? 'tunnel' : 'bridge';
              placed = true;
              break;
            }
          }
        }
        if (!placed) {
          fCursor += 180;
          nextKind = nextKind === 'bridge' ? 'tunnel' : 'bridge';
        }
      }
      this.features.sort((a, b) => a.sStart - b.sStart);
    }

    // Для прибрежной трассы: морские бетонные эстакады над прибоем + скалистые мысы с маяками
    if (this.location === 'coastal') {
      const overlapsBlocked = (s0: number, s1: number): boolean => {
        if (s0 < 160 || s1 > targetLen - 180) return true;
        if (s0 <= 2570 && s1 >= 2420) return true;
        for (const f of this.features) {
          if (s0 < f.sEnd + 180 && s1 > f.sStart - 180) return true;
        }
        return false;
      };

      // Ищем подходящие возвышенные участки (cove < 0.44) под изогнутые эстакады над водой
      let vCursor = 660;
      while (vCursor < targetLen - 260) {
        const desiredLen = 58 + Math.round(rand() * 24);
        let placed = false;
        for (let off = 0; off <= 380; off += 12) {
          const s0 = vCursor + off;
          const s1 = s0 + desiredLen;
          const sMid = (s0 + s1) * 0.5;
          if (overlapsBlocked(s0, s1)) continue;
          if (evalCoastalCoveFactor(sMid) < 0.44) {
            this.features.push({ kind: 'viaduct', sStart: s0, sEnd: s1 });
            vCursor = s1 + 780 + rand() * 340;
            placed = true;
            break;
          }
        }
        if (!placed) vCursor += 220;
      }
      this.features.sort((a, b) => a.sStart - b.sStart);

      // Островные маяки далеко в море (первый виден уже в начале трассы около s ≈ 340..420 м!)
      const tooCloseToViaductOrHeadland = (sc: number): boolean => {
        for (const f of this.features) {
          if (sc >= f.sStart - 75 && sc <= f.sEnd + 75) return true;
        }
        for (const hs of this.headlands) {
          if (Math.abs(sc - hs) < 680) return true;
        }
        return false;
      };
      for (let sc = 340; sc < targetLen - 220; sc += 30) {
        if (evalCoastalCoveFactor(sc) < 0.65 && !tooCloseToViaductOrHeadland(sc)) {
          this.headlands.push(sc);
          if (this.headlands.length >= 7) break;
        }
      }
    }

    const evalHeightMountain = (s: number): number => {
      const ramp = Math.min(1, s / 60);
      return (
        (Math.sin(s * 0.0032 + phase1) * 11.5 +
          Math.sin(s * 0.0086 + phase2) * 4.6 +
          Math.cos(s * 0.019 + phase3) * 1.2) *
        ramp
      );
    };

    const evalFinalHeight = (s: number): number => {
      if (this.location === 'coastal') {
        for (const f of this.features) {
          if (f.kind !== 'viaduct') continue;
          const pad = 16;
          if (s >= f.sStart - pad && s <= f.sEnd + pad) {
            const mid = (f.sStart + f.sEnd) * 0.5;
            const flatY = evalCoastalRoadHeight(mid);
            const rawY = evalCoastalRoadHeight(s);
            if (s >= f.sStart && s <= f.sEnd) return flatY;
            const t =
              s < f.sStart
                ? (s - (f.sStart - pad)) / pad
                : ((f.sEnd + pad) - s) / pad;
            const blend = t * t * (3 - 2 * t);
            return rawY + (flatY - rawY) * blend;
          }
        }
        return evalCoastalRoadHeight(s);
      }
      if (this.location !== 'mountain') return evalHeight(s);
      // Плавно выравниваем продольный уклон на деревянных мостах через овраги
      for (const f of this.features) {
        if (f.kind !== 'bridge') continue;
        const pad = 14;
        if (s >= f.sStart - pad && s <= f.sEnd + pad) {
          const mid = (f.sStart + f.sEnd) * 0.5;
          const flatY = evalHeightMountain(mid);
          const rawY = evalHeightMountain(s);
          if (s >= f.sStart && s <= f.sEnd) return flatY;
          const t =
            s < f.sStart
              ? (s - (f.sStart - pad)) / pad
              : ((f.sEnd + pad) - s) / pad;
          const blend = t * t * (3 - 2 * t);
          return rawY + (flatY - rawY) * blend;
        }
      }
      return evalHeightMountain(s);
    };

    for (let i = 0; i <= numSteps; i++) {
      const s = i * this.step;
      const k = rawCurv[i];
      const y = evalFinalHeight(s);
      const yNext = evalFinalHeight(s + this.step);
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

    // Автоматическая расстановка металлических отбойников (W-beam) вдоль края обрыва на серпантине
    if (this.location === 'mountain') {
      const guardMask = new Uint8Array(numSteps + 1);
      const padTurn = Math.ceil(20 / this.step);
      for (let i = 0; i <= numSteps; i++) {
        if (Math.abs(rawCurv[i]) >= 0.0058) {
          const i0 = Math.max(0, i - padTurn);
          const i1 = Math.min(numSteps, i + padTurn);
          for (let j = i0; j <= i1; j++) guardMask[j] = 1;
        }
      }
      // Подходы к порталам мостов и тоннелей (16 м до и после)
      for (const f of this.features) {
        const b0 = Math.max(0, Math.floor((f.sStart - 16) / this.step));
        const b1 = Math.min(numSteps, Math.ceil(f.sStart / this.step));
        for (let j = b0; j <= b1; j++) guardMask[j] = 1;
        const a0 = Math.max(0, Math.floor(f.sEnd / this.step));
        const a1 = Math.min(numSteps, Math.ceil((f.sEnd + 16) / this.step));
        for (let j = a0; j <= a1; j++) guardMask[j] = 1;
      }
      // Вычитаем внутренность мостов и тоннелей (у них свои деревянные перила / каменные стены)
      for (const f of this.features) {
        const i0 = Math.max(0, Math.floor((f.sStart + 0.5) / this.step));
        const i1 = Math.min(numSteps, Math.ceil((f.sEnd - 0.5) / this.step));
        for (let j = i0; j <= i1; j++) guardMask[j] = 0;
      }

      const rawSpans: GuardrailSpan[] = [];
      let inSpan = false;
      let startS = 0;
      for (let i = 0; i <= numSteps; i++) {
        if (guardMask[i] && !inSpan) {
          inSpan = true;
          startS = i * this.step;
        } else if (!guardMask[i] && inSpan) {
          inSpan = false;
          rawSpans.push({ sStart: startS, sEnd: (i - 1) * this.step, side: 1 });
        }
      }
      if (inSpan) {
        rawSpans.push({ sStart: startS, sEnd: numSteps * this.step, side: 1 });
      }
      // Сливаем короткие разрывы < 22 м (если между ними нет моста/тоннеля)
      for (const sp of rawSpans) {
        const prev = this.guardrails[this.guardrails.length - 1];
        const hasFeatureBetween =
          prev &&
          this.features.some((f) => f.sEnd > prev.sEnd - 1 && f.sStart < sp.sStart + 1);
        if (prev && !hasFeatureBetween && sp.sStart - prev.sEnd < 22) {
          prev.sEnd = sp.sEnd;
        } else if (sp.sEnd - sp.sStart >= 4) {
          this.guardrails.push({ ...sp });
        }
      }
      // Притягиваем края отбойников точно к границам мостов и тоннелей (убираем зазоры 1.5–3.9 м у порталов!)
      for (const g of this.guardrails) {
        for (const f of this.features) {
          if (f.sStart >= g.sEnd && f.sStart - g.sEnd <= 4.5) {
            g.sEnd = f.sStart;
          }
          if (g.sStart >= f.sEnd && g.sStart - f.sEnd <= 4.5) {
            g.sStart = f.sEnd;
          }
        }
      }
    }

    // Расстановка каменных парапетов (на высоких утёсах) и W-отбойников (на виражах и подходах к эстакадам) на побережье
    if (this.location === 'coastal') {
      // 0 = открытый пляж, 1 = стальной отбойник, 2 = каменный парапет
      const kindMask = new Uint8Array(numSteps + 1);
      for (let i = 0; i <= numSteps; i++) {
        const s = i * this.step;
        const cove = evalCoastalCoveFactor(s);
        if (cove < 0.46) {
          kindMask[i] = 2; // каменный парапет вдоль скального обрыва (как на референсе 3!)
        } else if ((cove < 0.72 && Math.abs(rawCurv[i]) >= 0.0075) || Math.abs(rawCurv[i]) >= 0.0125) {
          kindMask[i] = 1; // стальной W-отбойник на виражах
        }
      }
      // Подходы к эстакадам (18 м до и после)
      for (const f of this.features) {
        const b0 = Math.max(0, Math.floor((f.sStart - 18) / this.step));
        const b1 = Math.min(numSteps, Math.ceil(f.sStart / this.step));
        for (let j = b0; j <= b1; j++) if (kindMask[j] === 0) kindMask[j] = 1;
        const a0 = Math.max(0, Math.floor(f.sEnd / this.step));
        const a1 = Math.min(numSteps, Math.ceil((f.sEnd + 18) / this.step));
        for (let j = a0; j <= a1; j++) if (kindMask[j] === 0) kindMask[j] = 1;
      }
      // Вычитаем сами эстакады (у них свои перила)
      for (const f of this.features) {
        const i0 = Math.max(0, Math.floor((f.sStart + 0.5) / this.step));
        const i1 = Math.min(numSteps, Math.ceil((f.sEnd - 0.5) / this.step));
        for (let j = i0; j <= i1; j++) kindMask[j] = 0;
      }

      let curVal = 0;
      let startS = 0;
      for (let i = 0; i <= numSteps; i++) {
        if (kindMask[i] !== curVal) {
          if (curVal > 0) {
            const endS = (i - 1) * this.step;
            if (endS - startS >= 6) {
              this.guardrails.push({
                sStart: startS,
                sEnd: endS,
                side: 1,
                style: curVal === 2 ? 'stone' : 'metal',
              });
            }
          }
          curVal = kindMask[i];
          startS = i * this.step;
        }
      }
      if (curVal > 0 && numSteps * this.step - startS >= 6) {
        this.guardrails.push({
          sStart: startS,
          sEnd: numSteps * this.step,
          side: 1,
          style: curVal === 2 ? 'stone' : 'metal',
        });
      }
      // Притягиваем края парапетов/отбойников к концам эстакад
      for (const g of this.guardrails) {
        for (const f of this.features) {
          if (f.sStart >= g.sEnd && f.sStart - g.sEnd <= 4.5) g.sEnd = f.sStart;
          if (g.sStart >= f.sEnd && g.sStart - f.sEnd <= 4.5) g.sStart = f.sEnd;
        }
      }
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

    // Резервный глобальный поиск при большом скачке (>20 м, например после телепортации или респавна)
    if (bestD2 > 400) {
      let coarseIdx = bestIdx;
      for (let i = 0; i < n; i += 6) {
        const p = this.samples[i].pos;
        const dx = worldPos.x - p.x;
        const dz = worldPos.z - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          coarseIdx = i;
        }
      }
      bestIdx = coarseIdx;
      for (let i = Math.max(0, coarseIdx - 8); i <= Math.min(n - 1, coarseIdx + 8); i++) {
        const p = this.samples[i].pos;
        const dx = worldPos.x - p.x;
        const dz = worldPos.z - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestIdx = i;
        }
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

    const feature = this.getFeatureAtS(exactS);
    const hlArg = this.location === 'coastal' ? this.headlands : undefined;
    const hCenter = evalCrossSectionHeight(exactS, lateralOffset, this.season, this.location, feature, false, hlArg);
    const hDelta = 0.85;
    const hRight = evalCrossSectionHeight(exactS, lateralOffset + hDelta, this.season, this.location, feature, false, hlArg);
    const hLeft = evalCrossSectionHeight(exactS, lateralOffset - hDelta, this.season, this.location, feature, false, hlArg);
    const snowDepth = evalSnowDepth(lateralOffset, this.season, this.location, exactS);

    // Зимой в лесу машина продавливает рыхлый сугроб; на серпантине и побережье идёт по твёрдому основанию
    const rawSupport = (hCenter * 0.55 + (hLeft + hRight) * 0.225);
    const snowSink =
      this.location === 'forest' && this.season === 'winter' && snowDepth > 0.01
        ? Math.min(0.46, Math.max(0, rawSupport - 0.04) * (0.48 + snowDepth * 0.24))
        : 0;
    const hSupport = rawSupport - snowSink;

    const terrainSlopeLat =
      (this.location === 'mountain' && feature?.kind === 'bridge') ||
      (this.location === 'coastal' && feature?.kind === 'viaduct')
        ? 0
        : ((hRight - hLeft) / (2 * hDelta)) * (this.season === 'winter' ? 1.0 - snowDepth * 0.58 : 0.85);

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
