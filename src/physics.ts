import * as THREE from 'three';
import {
  COASTAL_CLIFF_TOE_LAT,
  COASTAL_VIADUCT_RAIL_LAT,
  evalCoastalCoveFactor,
  MOUNTAIN_BRIDGE_RAIL_LAT,
  MOUNTAIN_CLIFF_TOE_LAT,
  MOUNTAIN_TUNNEL_WALL_LAT,
  RallyTrack,
  ROAD_HALF_WIDTH,
  SEA_LEVEL_Y,
  SNOWBANK_MAX_LAT,
} from './track';
import type { TrackProjection } from './track';

export interface CarInput {
  throttle: number;  // 0..1
  brake: number;     // 0..1
  steer: number;     // -1 (влево) .. +1 (вправо)
  handbrake: boolean;
}

export interface CarPhysicsState {
  pos: THREE.Vector3;
  heading: number;        // рад, 0 = +Z, +вправо
  vx: number;
  vz: number;
  yawRate: number;
  speedMs: number;
  speedKmh: number;
  slipAngle: number;      // угол бокового заноса (рад)
  driftIntensity: number; // 0..1 для звука, следов и HUD
  rearWheelSlip: number;  // 0..1 пробуксовка задних колёс под газом/ручником
  gear: number;           // 1..6, 0 = R
  gearLabel: string;
  rpm: number;
  turboBoost: number;     // 0..1 давление наддува
  bodyRoll: number;       // крен кузова (рад)
  bodyPitch: number;      // клевок кузова (рад)
  terrainRoll: number;    // крен от склона сугроба (рад)
  roadBumpY: number;
  steerSmoothed: number;  // -1..+1
  frontSteerRad: number;  // реальный угол передних колёс (рад)
  frontWheelSpin: number; // суммарный угол вращения передних колёс (рад)
  rearWheelSpin: number;  // суммарный угол вращения задних колёс (рад)
  distanceS: number;      // прогресс по трассе (м)
  odometerM: number;
  lateralOffset: number;
  snowDepth: number;      // 0 = дорога, 0..1 = глубина в сугробе
  snowSplash: number;     // 0..1 всплеск снега на капот/стекло при въезде в сугроб
  impactImpulse: number;  // >0 в кадре удара о дерево/сильную кочку
  barrierHitKind: 'metal' | 'wood' | 'rock' | null;
  barrierHitImpulse: number;      // 0..1 пик удара о барьер
  barrierScrapeIntensity: number; // 0..1 скольжение вдоль барьера (искры + скрежет)
  cliffRespawned: boolean;
  suspensionBump: number; // >0 удар подвески
  braking: boolean;
  justShifted: boolean;
  justLiftedThrottle: boolean; // резкий сброс газа (блоу-офф + попсы выхлопа)
  justPulledHandbrake: boolean;
  projection: TrackProjection;
}

const GEAR_RATIOS = [3.62, 2.38, 1.72, 1.31, 1.04, 0.84]; // 6-ст. BMW M2
const FINAL_DRIVE = 3.46;

// Параметры шасси спортивного купе BMW M4 Competition G82 (RWD, ~1.78 т — живой баланс веса и манёвренности!)
const MASS = 1780;
const IZ = 3250;
const LF = 1.38;
const LR = 1.47;
const WHEELBASE = LF + LR;
const GRAVITY = 9.81;

/** Нелинейная кривая боковой силы шины (упрощённая формула Пасейки для зимнего ралли) */
function pacejkaLateral(alpha: number, fz: number, mu: number, stiffness: number, shape: number): number {
  const peak = mu * fz;
  return -peak * Math.sin(shape * Math.atan(stiffness * alpha));
}

/**
 * Честная двухосевая динамика заднеприводной BMW M2 на зимней трассе:
 * - Независимые углы увода передней и задней осей + круг сцепления (friction circle)
 * - Перенос веса при торможении/разгоне (можно закидывать машину в поворот контрсмещением!)
 * - Реальный сочный RWD-дрифт под газом и ручником с управляемым контррулением
 * - Свободный вылет в 3D-сугробы (вязкое торможение, крен на сугробе, увод руля, без "отбойника"!)
 * - Реальные столкновения только со стволами деревьев в глубине леса
 */
export class RallyCarPhysics {
  public state: CarPhysicsState;
  private track: RallyTrack;
  private hintIdx = 0;
  private shiftCooldown = 0;
  private bumpPhase = 0;
  private prevThrottle = 0;
  private prevHandbrake = false;
  private prevGroundY = 0;
  private smoothGroundY = 0;
  private impactPitchKick = 0;
  private impactRollKick = 0;
  private wasOnBarrier = false;

  constructor(track: RallyTrack) {
    this.track = track;
    this.state = this.createInitialState(track);
    this.prevGroundY = this.state.pos.y;
    this.smoothGroundY = this.state.pos.y;
    this.impactPitchKick = 0;
    this.impactRollKick = 0;
    this.wasOnBarrier = false;
  }

  public reset(track: RallyTrack): void {
    this.track = track;
    this.hintIdx = 0;
    this.shiftCooldown = 0;
    this.prevThrottle = 0;
    this.prevHandbrake = false;
    this.state = this.createInitialState(track);
    this.prevGroundY = this.state.pos.y;
    this.smoothGroundY = this.state.pos.y;
    this.impactPitchKick = 0;
    this.impactRollKick = 0;
    this.wasOnBarrier = false;
  }

  public teleport(s: number, lateralOffset = 0): void {
    const sp = this.track.sampleAtS(s);
    const st = this.state;
    st.pos.set(
      sp.pos.x + sp.right.x * lateralOffset,
      sp.pos.y,
      sp.pos.z + sp.right.z * lateralOffset,
    );
    this.hintIdx = Math.max(0, Math.min(this.track.samples.length - 1, Math.floor(s / this.track.step)));
    const pr = this.track.project(st.pos, this.hintIdx);
    this.hintIdx = pr.index;
    st.pos.y = pr.groundY;
    this.smoothGroundY = pr.groundY;
    this.prevGroundY = pr.groundY;
    st.projection = pr;
    st.heading = sp.heading;
    st.distanceS = pr.s;
    st.lateralOffset = pr.lateralOffset;
    st.vx = 0;
    st.vz = 0;
    st.yawRate = 0;
    st.speedMs = 0;
    st.speedKmh = 0;
    this.wasOnBarrier = false;
  }

  private createInitialState(track: RallyTrack): CarPhysicsState {
    const start = track.sampleAtS(4);
    const pos = start.pos.clone();
    const proj = track.project(pos, 0);
    pos.y = proj.groundY;
    return {
      pos,
      heading: start.heading,
      vx: 0,
      vz: 0,
      yawRate: 0,
      speedMs: 0,
      speedKmh: 0,
      slipAngle: 0,
      driftIntensity: 0,
      rearWheelSlip: 0,
      gear: 1,
      gearLabel: '1',
      rpm: 920,
      turboBoost: 0,
      bodyRoll: 0,
      bodyPitch: 0,
      terrainRoll: 0,
      roadBumpY: 0,
      steerSmoothed: 0,
      frontSteerRad: 0,
      frontWheelSpin: 0,
      rearWheelSpin: 0,
      distanceS: start.s,
      odometerM: 0,
      lateralOffset: 0,
      snowDepth: 0,
      snowSplash: 0,
      impactImpulse: 0,
      barrierHitKind: null,
      barrierHitImpulse: 0,
      barrierScrapeIntensity: 0,
      cliffRespawned: false,
      suspensionBump: 0,
      braking: false,
      justShifted: false,
      justLiftedThrottle: false,
      justPulledHandbrake: false,
      projection: proj,
    };
  }

  public step(input: CarInput, rawDt: number): CarPhysicsState {
    const totalDt = Math.min(rawDt, 0.045);
    const s = this.state;

    s.impactImpulse = 0;
    s.barrierHitKind = null;
    s.barrierHitImpulse = 0;
    s.barrierScrapeIntensity = 0;
    s.cliffRespawned = false;
    s.suspensionBump = 0;
    s.justShifted = false;
    s.justLiftedThrottle =
      this.prevThrottle > 0.65 && input.throttle < 0.10 && s.rpm > 5000 && s.speedKmh > 35;
    s.justPulledHandbrake = !this.prevHandbrake && input.handbrake;
    this.prevThrottle = input.throttle;
    this.prevHandbrake = input.handbrake;
    s.braking = input.brake > 0.08 || input.handbrake;

    // 2 физические под-итерации за кадр для стабильности модели шин на любой скорости!
    const subSteps = 2;
    const dt = totalDt / subSteps;

    let finalLongAccel = 0;
    let finalLatAccel = 0;

    for (let stepIdx = 0; stepIdx < subSteps; stepIdx++) {
      // 1. Отзывчивое рулевое управление: плавный вход в поворот + быстрое контрруление в дрифте
      const speedNorm = Math.min(1, s.speedKmh / 145);
      const isCounterSteering =
        Math.abs(s.slipAngle) > 0.12 && Math.sign(input.steer) === Math.sign(s.slipAngle);
      const returningToCenter = input.steer === 0;
      const steerRate = isCounterSteering
        ? 9.0
        : returningToCenter
          ? 6.0
          : 3.6 - speedNorm * 1.1;
      s.steerSmoothed += (input.steer - s.steerSmoothed) * Math.min(1, dt * steerRate);

      // Прогрессивный нелинейный отклик руля (мягкий вход около нуля, уверенный выворот на полном нажатии)
      const steerShaped =
        Math.sign(s.steerSmoothed) *
        (0.60 * Math.abs(s.steerSmoothed) + 0.40 * s.steerSmoothed * s.steerSmoothed);

      // Максимальный выворот передних колёс (увеличенный угол 33° на контррулении для уверенного выхода)
      const maxWheelAngle = isCounterSteering
        ? 0.58
        : THREE.MathUtils.lerp(0.45, 0.19, speedNorm);
      // Положительный steer = поворот вправо (+heading)
      // В нашей СК: forward=(-sin h, cos h), right=(-cos h, -sin h), +yawRate поворачивает вправо!
      const delta = steerShaped * maxWheelAngle;
      s.frontSteerRad = delta;

      // 2. Локальные векторы авто
      const fx = -Math.sin(s.heading);
      const fz = Math.cos(s.heading);
      const rx = -Math.cos(s.heading);
      const rz = -Math.sin(s.heading);

      let vLong = s.vx * fx + s.vz * fz;
      let vLat = s.vx * rx + s.vz * rz;

      // 3. Состояние покрытия под колёсами (зимой — зимник/сугроб; осенью — мокрый асфальт в листьях/влажная обочина!)
      const isAutumn = this.track.season === 'autumn';
      const snowDepth = s.projection.snowDepth;
      s.snowDepth = snowDepth;

      const baseMuRoad = isAutumn ? 0.74 : 0.68;
      const baseMuSnow = isAutumn ? 0.56 : 0.54;
      const snowCurve = Math.pow(snowDepth, 1.85);
      const muSurface = THREE.MathUtils.lerp(baseMuRoad, baseMuSnow, snowCurve);

      // 4. Продольные силы (тяжёлый BMW M4: уверенный, но весомый и реалистичный разгон по снегу!)
      const maxSpeedMs = 52.0; // ~187 км/ч
      let fDrive = 0;
      if (input.throttle > 0.02) {
        const speedRatio = Math.max(0, vLong / maxSpeedMs);
        // Более тяжёлый и размеренный разгон, в 1-2 передаче ощущается пробуксовка на снегу!
        const gearTorqueBoost =
          s.gear <= 1 ? 1.12 : s.gear === 2 ? 0.98 : s.gear === 3 ? 0.86 : 0.74;
        const rawDrive = MASS * 7.6 * gearTorqueBoost * (1 - speedRatio * 0.56) * input.throttle;
        fDrive = rawDrive;
      }

      let fBrake = 0;
      if (input.brake > 0.02) {
        if (vLong > 0.75) {
          fBrake = -MASS * 9.4 * input.brake * (0.62 + muSurface * 0.58);
        } else {
          // Задний ход (помогает вылезти из глубокого сугроба!)
          fDrive -= MASS * 4.8 * input.brake;
        }
      }

      // Сопротивление обочины (зимой — рыхлый сугроб, осенью — мягкая влажная лиственная обочина)
      const offroadMul = isAutumn ? 0.62 : 1.0;
      const deepSnowDrag =
        snowDepth > 0.08
          ? (0.18 * snowCurve + 0.044 * snowCurve * Math.abs(vLong)) * MASS * offroadMul
          : 0;
      const aeroAndRoll = (0.32 + 0.0048 * Math.abs(vLong)) * MASS;
      const fDragLong = -(aeroAndRoll + deepSnowDrag) * Math.sign(vLong) * Math.min(1, Math.abs(vLong) / 0.7);
      // Мягкое боковое сопротивление в рыхлом снегу — касание обочины в дрифте прощается, а глубоко в сугробе корму сочно носит!
      const fDragLat =
        snowDepth > 0.08 ? -vLat * MASS * (0.48 * snowCurve) : 0;

      // Продольный уклон дороги
      const fSlopeLong = -MASS * GRAVITY * s.projection.sample.slope * 0.85;

      // Ручник тормозит задние колёса
      const fHandbrake = input.handbrake ? -MASS * 4.4 * Math.sign(vLong) * Math.min(1, Math.abs(vLong) / 1.0) : 0;

      // 5. Статические + динамические нагрузки на оси (Weight Transfer тяжёлого кузова!)
      const estAx = (fDrive + fBrake + fHandbrake + fDragLong) / MASS;
      const transfer = THREE.MathUtils.clamp((MASS * estAx * 0.56) / WHEELBASE, -4200, 4200);
      const fzFront = Math.max(2400, (MASS * GRAVITY * (LR / WHEELBASE)) - transfer);
      const fzRear = Math.max(2400, (MASS * GRAVITY * (LF / WHEELBASE)) + transfer);

      // 6. Круг сцепления задней оси (RWD пробуксовка в сугробах и сильный контролируемый занос!)
      // Продольной тяги хватает для бодрого выезда на 25–45 км/ч, но задние колёса сильно буксуют и срываются в занос!
      const maxRearTraction = muSurface * fzRear * 1.08;
      const rearDriveClamped = THREE.MathUtils.clamp(fDrive, -maxRearTraction, maxRearTraction);
      const excessTorque = Math.max(0, Math.abs(fDrive) - maxRearTraction * 0.52);
      const snowBogSlip = snowDepth > 0.10 && input.throttle > 0.15 ? snowDepth * input.throttle * 0.96 : 0;
      const powerOversteerSlip = THREE.MathUtils.clamp(
        Math.max(excessTorque / Math.max(1, maxRearTraction * 0.80), snowBogSlip),
        0,
        1,
      );

      // Живое зимнее сцепление: корму легко и сочно несёт в заносе, при отпускании газа/ручника зацеп естественно возвращается
      const recoveringDrift = !input.handbrake && (isCounterSteering || input.throttle < 0.20);
      let muFront = muSurface * (isCounterSteering ? 1.10 : 1.05);
      let muRear = muSurface * (0.95 - snowDepth * 0.40);

      if (input.handbrake) {
        muRear *= 0.23;
      } else if (powerOversteerSlip > 0.05 && Math.abs(vLong) > 1.0) {
        const slipDrop = recoveringDrift ? 0.30 : 0.43 + snowDepth * 0.16;
        muRear *= 1.0 - powerOversteerSlip * slipDrop;
      }

      // При торможении задняя ось дополнительно разгружается (trail braking)
      if (input.brake > 0.2 && vLong > 4.0) {
        muFront *= 1.08;
        muRear *= 0.88;
      }

      // 7. Углы увода осей (мягкая, весомая угловая жёсткость зимней шины — никаких резких срывов!)
      const vRef = Math.max(3.2, Math.abs(vLong));
      const signV = vLong >= -0.05 ? 1 : -1;

      const alphaFront = Math.atan2(vLat + s.yawRate * LF, vRef) - delta * signV;
      const alphaRear = Math.atan2(vLat - s.yawRate * LR, vRef);

      let fyFront = pacejkaLateral(alphaFront, fzFront, muFront, 3.85, 1.32);
      let fyRear = pacejkaLateral(alphaRear, fzRear, muRear, 3.65, 1.30);

      // На околонулевой скорости плавно масштабируем боковые силы
      const lowSpeedScale = Math.min(1, Math.hypot(vLong, vLat) / 1.8);
      fyFront *= lowSpeedScale;
      fyRear *= lowSpeedScale;

      // 8. Живой, свободный зимний RWD-дрифт (золотая середина: сочный угол 20–38° без «рельс», но честно слушается контрруля!)
      const slipNow = Math.abs(vLong) > 2.0 ? Math.atan2(vLat, Math.abs(vLong)) : 0;
      const absSlip = Math.abs(slipNow);
      let driftAssistTorque = 0;

      // Сочный вход в силовой занос (не душит до 36°, отключается при контррулении)
      if (vLong > 2.8 && input.throttle > 0.35 && Math.abs(s.steerSmoothed) > 0.18 && !isCounterSteering) {
        const angleRoom = THREE.MathUtils.clamp(1.0 - absSlip / 0.68, 0.25, 1.0);
        driftAssistTorque +=
          steerShaped * input.throttle * angleRoom * (1.0 + snowDepth * 0.34) * 1680 * Math.min(1, vLong / 12);
      }

      // Деликатная помощь контрруления (чувствуется в руках, но не «выдёргивает» машину по рельсам!)
      if (isCounterSteering && absSlip > 0.12 && vLong > 2.2) {
        const csStrength = Math.min(1, absSlip / 0.42) * Math.abs(steerShaped) * Math.min(1, vLong / 11);
        driftAssistTorque += Math.sign(slipNow) * csStrength * 1950;
      }

      // Мягкий естественный самовозврат кастором при сбросе газа
      if (!input.handbrake && input.throttle < 0.20 && absSlip > 0.10 && vLong > 2.5) {
        driftAssistTorque += slipNow * Math.min(1, vLong / 12) * 1350;
      }

      // Мягкий честный анти-спин только на критических углах > 38° (0.66 рад):
      // не мешает держать глубокий занос, но не даёт улететь в неуправляемый волчок и НЕ мешает выруливать обратно!
      if (absSlip > 0.66 && vLong > 2.0) {
        const excess = absSlip - 0.66;
        driftAssistTorque += Math.sign(slipNow) * excess * 4600;
        if (s.yawRate * slipNow < 0) {
          driftAssistTorque -= s.yawRate * (1100 + excess * 3600);
        }
      }

      // Очень деликатный увод только при глубоком заходе в сугроб — касание обочины в заносе НЕ затягивает и не разворачивает!
      let snowPullTorque = 0;
      if (snowDepth > 0.34 && snowDepth < 0.88 && Math.abs(vLong) > 4.5) {
        const bankSide = Math.sign(s.projection.lateralOffset);
        snowPullTorque = bankSide * ((snowDepth - 0.34) / 0.54) * Math.min(1, Math.abs(vLong) / 20) * 420;
      }

      // 9. Суммарные ускорения и угловой момент
      const fLongTotal =
        rearDriveClamped * Math.cos(delta * 0.25) +
        fBrake +
        fHandbrake +
        fDragLong +
        fSlopeLong -
        fyFront * Math.sin(delta) * 0.40;

      const fLatTotal = fyFront * Math.cos(delta) + fyRear + fDragLat;
      const extraYawDamp = recoveringDrift && absSlip > 0.12 ? 220 : 0;
      const yawTorque =
        fyFront * LF * Math.cos(delta) -
        fyRear * LR +
        driftAssistTorque +
        snowPullTorque -
        s.yawRate * (880 + snowDepth * 360 + extraYawDamp);

      const ax = fLongTotal / MASS + s.yawRate * vLat;
      const ay = fLatTotal / MASS - s.yawRate * vLong;
      const yawAccel = yawTorque / IZ;

      vLong += ax * dt;
      vLat += ay * dt;
      s.yawRate += yawAccel * dt;

      // Защита от паразитного дрейфа на нулевой скорости
      if (Math.hypot(vLong, vLat) < 0.18 && input.throttle < 0.02 && input.brake < 0.02) {
        vLong = 0;
        vLat = 0;
        s.yawRate *= 0.7;
      }

      vLong = THREE.MathUtils.clamp(vLong, -11, maxSpeedMs);
      vLat = THREE.MathUtils.clamp(vLat, -24, 24);
      s.yawRate = THREE.MathUtils.clamp(s.yawRate, -2.0, 2.0);

      s.heading += s.yawRate * dt;

      // Возвращаемся в мировые координаты
      const nfx = -Math.sin(s.heading);
      const nfz = Math.cos(s.heading);
      const nrx = -Math.cos(s.heading);
      const nrz = -Math.sin(s.heading);

      s.vx = nfx * vLong + nrx * vLat;
      s.vz = nfz * vLong + nrz * vLat;

      const stepX = s.vx * dt;
      const stepZ = s.vz * dt;
      s.pos.x += stepX;
      s.pos.z += stepZ;
      s.odometerM += Math.hypot(stepX, stepZ);

      // Проекция на трассу и рельеф сугробов
      const proj = this.track.project(s.pos, this.hintIdx);
      this.hintIdx = proj.index;
      s.projection = proj;
      s.distanceS = proj.s;
      s.lateralOffset = proj.lateralOffset;

      // 10. Жёсткие 3-сферные столкновения всего кузова (передний бампер + центр + задний бампер) со ВСЕМИ деревьями и столбами!
      const trees = this.track.treeColliders;
      const hullOffsets = [1.62, 0.0, -1.62];
      const hullRadius = 0.94;
      for (let t = 0; t < trees.length; t++) {
        const tr = trees[t];
        // Быстрая предварительная отсечка по расстоянию до центра машины (< 4.2 м)
        const cdx = s.pos.x - tr.x;
        const cdz = s.pos.z - tr.z;
        if (cdx * cdx + cdz * cdz > 17.64) continue;

        for (let hIdx = 0; hIdx < 3; hIdx++) {
          const off = hullOffsets[hIdx];
          const hx = s.pos.x + nfx * off;
          const hz = s.pos.z + nfz * off;
          const dx = hx - tr.x;
          const dz = hz - tr.z;
          const minDist = hullRadius + tr.radius;
          const d2 = dx * dx + dz * dz;
          if (d2 < minDist * minDist && d2 > 0.00001) {
            const dist = Math.sqrt(d2);
            const nx = dx / dist;
            const nz = dz / dist;
            const overlap = minDist - dist;
            s.pos.x += nx * overlap;
            s.pos.z += nz * overlap;

            const vInto = s.vx * nx + s.vz * nz;
            if (vInto < -0.35) {
              const hitSpeed = -vInto;
              // Выравнивание удара: 1.0 = прямой лобовой/задний удар в ствол, 0.0 = чисто скользящий боковой
              const hitAlign = Math.abs(nx * nfx + nz * nfz);
              const hitStrength = THREE.MathUtils.clamp((hitSpeed - 0.5) / 13.5, 0.06, 1.0);
              s.impactImpulse = Math.max(s.impactImpulse, hitStrength);

              // Жёсткий неупругий удар о массивный ствол: при лобовом попадании машину почти намертво гасит,
              // с коротким тяжёлым отбросом и сильным клевком кузова; при скользящем — жёстко швыряет в разворот!
              const restitution = THREE.MathUtils.lerp(1.18, 1.06, hitAlign);
              s.vx -= nx * vInto * restitution;
              s.vz -= nz * vInto * restitution;

              const postDamp = THREE.MathUtils.lerp(0.58, 0.14, hitAlign * Math.min(1, hitStrength * 1.25));
              s.vx *= postDamp;
              s.vz *= postDamp;

              // Резкий разворот кузова при ударе углом бампера о ствол!
              const rxHit = hx - s.pos.x;
              const rzHit = hz - s.pos.z;
              const torqueSign = rxHit * nz - rzHit * nx;
              s.yawRate += THREE.MathUtils.clamp(torqueSign * hitSpeed * 0.28, -3.4, 3.4);

              // Жёсткий клевок носом вперёд (или назад при ударе кормой) + ударный крен кузова!
              const frontOrRear = nx * nfx + nz * nfz >= 0 ? -1 : 1; // +1 при лобовом ударе (нормаль смотрит назад)
              const sideSign = Math.sign(nx * nrx + nz * nrz) || 1;
              this.impactPitchKick = THREE.MathUtils.clamp(
                this.impactPitchKick + frontOrRear * hitStrength * (0.065 + hitAlign * 0.075),
                -0.14,
                0.15,
              );
              this.impactRollKick = THREE.MathUtils.clamp(
                this.impactRollKick + sideSign * hitStrength * 0.13,
                -0.16,
                0.16,
              );

              // При жёстком ударе мотор резко теряет обороты, а с веток ели на лобовое обрушивается шапка снега!
              if (hitStrength > 0.24) {
                s.rpm = Math.max(920, s.rpm * (1.0 - hitStrength * 0.55));
                if (hitAlign > 0.45 && hitStrength > 0.40 && s.gear > 1) {
                  s.gear = 1;
                  s.gearLabel = '1';
                }
                s.snowSplash = Math.max(s.snowSplash, Math.min(1, 0.52 + hitStrength * 0.50));
              }
            }
          }
        }
      }

      if (this.track.location === 'mountain' || this.track.location === 'coastal') {
        const isCoastal = this.track.location === 'coastal';
        const feat = this.track.getFeatureAtS(proj.s);
        // Точная боковая полуширина ориентированного габарита BMW M4 (OBB) относительно оси дороги
        const relYaw = s.heading - proj.sample.heading;
        const carHalfLat = Math.min(
          2.36,
          Math.abs(Math.cos(relYaw)) * 0.98 + Math.abs(Math.sin(relYaw)) * 2.32,
        );
        let leftLimit: { lat: number; kind: 'metal' | 'wood' | 'rock' };
        let rightLimit: { lat: number; kind: 'metal' | 'wood' | 'rock' } | null;

        if (isCoastal) {
          const cove = evalCoastalCoveFactor(proj.s);
          if (feat?.kind === 'viaduct') {
            leftLimit = { lat: Math.min(-1.15, -COASTAL_VIADUCT_RAIL_LAT + 0.06 + carHalfLat), kind: 'metal' };
            rightLimit = { lat: Math.max(1.15, COASTAL_VIADUCT_RAIL_LAT - 0.06 - carHalfLat), kind: 'metal' };
          } else {
            const leftWallLat = cove < 0.55 ? COASTAL_CLIFF_TOE_LAT : ROAD_HALF_WIDTH + 3.2;
            leftLimit = { lat: Math.min(-1.15, -leftWallLat + 0.06 + carHalfLat), kind: 'rock' };
            const guardSpan = this.track.getGuardrailSpanAtS(proj.s);
            const guardWallLat = this.track.getGuardrailWallLatAtS(proj.s, proj.lateralOffset);
            rightLimit =
              guardWallLat !== null
                ? {
                    lat: Math.max(1.15, guardWallLat - 0.06 - carHalfLat),
                    kind: guardSpan?.style === 'stone' ? 'rock' : 'metal',
                  }
                : null;
          }
        } else {
          const leftWallLat =
            feat?.kind === 'bridge'
              ? MOUNTAIN_BRIDGE_RAIL_LAT
              : feat?.kind === 'tunnel'
                ? MOUNTAIN_TUNNEL_WALL_LAT
                : MOUNTAIN_CLIFF_TOE_LAT;
          leftLimit = {
            lat: Math.min(-1.15, -leftWallLat + 0.06 + carHalfLat),
            kind: feat?.kind === 'bridge' ? 'wood' : 'rock',
          };
          const guardWallLat = this.track.getGuardrailWallLatAtS(proj.s, proj.lateralOffset);
          rightLimit =
            feat?.kind === 'bridge'
              ? { lat: Math.max(1.15, MOUNTAIN_BRIDGE_RAIL_LAT - 0.06 - carHalfLat), kind: 'wood' }
              : feat?.kind === 'tunnel'
                ? { lat: Math.max(1.15, MOUNTAIN_TUNNEL_WALL_LAT - 0.06 - carHalfLat), kind: 'rock' }
                : guardWallLat !== null
                  ? { lat: Math.max(1.15, guardWallLat - 0.06 - carHalfLat), kind: 'metal' }
                  : null;
        }

        let hitOccurred = false;
        let hitSide: -1 | 1 = 1;
        let hitKind: 'metal' | 'wood' | 'rock' = 'rock';
        let limitLat = 0;

        if (proj.lateralOffset < leftLimit.lat) {
          hitOccurred = true;
          hitSide = -1;
          hitKind = leftLimit.kind;
          limitLat = leftLimit.lat;
        } else if (rightLimit && proj.lateralOffset > rightLimit.lat) {
          hitOccurred = true;
          hitSide = 1;
          hitKind = rightLimit.kind;
          limitLat = rightLimit.lat;
        }

        if (hitOccurred) {
          const rx = proj.sample.right.x;
          const rz = proj.sample.right.z;
          const tx = proj.sample.tangent.x;
          const tz = proj.sample.tangent.z;
          const excess = proj.lateralOffset - limitLat;
          s.pos.x -= rx * excess;
          s.pos.z -= rz * excess;
          s.lateralOffset = limitLat;

          const vOut = (s.vx * rx + s.vz * rz) * hitSide;
          let vTan = s.vx * tx + s.vz * tz;
          if (vOut > 0) {
            const vNormNew = -vOut * 0.12;
            vTan *= Math.max(0.88, 1 - 0.55 * dt);
            s.vx = tx * vTan + rx * (hitSide * vNormNew);
            s.vz = tz * vTan + rz * (hitSide * vNormNew);
          } else {
            vTan *= Math.max(0.92, 1 - 0.35 * dt);
          }

          // Мягкое выравнивание курса вдоль барьера — позволяет красиво скользить кормой без «залипания»!
          let diffH = proj.sample.heading - s.heading;
          while (diffH > Math.PI) diffH -= Math.PI * 2;
          while (diffH < -Math.PI) diffH += Math.PI * 2;
          s.heading += diffH * Math.min(1, dt * 3.6);
          s.yawRate *= 0.82;

          s.barrierHitKind = hitKind;
          s.barrierScrapeIntensity = Math.max(
            s.barrierScrapeIntensity,
            THREE.MathUtils.clamp(Math.abs(vTan) / 22, 0.12, 1),
          );
          if (!this.wasOnBarrier || vOut > 2.0) {
            const imp = THREE.MathUtils.clamp(vOut / 10.5, 0.16, 1.0);
            s.barrierHitImpulse = Math.max(s.barrierHitImpulse, imp);
            s.impactImpulse = Math.max(s.impactImpulse, imp * 0.42);
            this.impactRollKick = THREE.MathUtils.clamp(
              this.impactRollKick - hitSide * imp * 0.08,
              -0.14,
              0.14,
            );
          }
          s.projection = this.track.project(s.pos, proj.index);
        } else if (
          !rightLimit &&
          (isCoastal
            ? s.pos.y < SEA_LEVEL_Y - 0.30 || proj.lateralOffset > ROAD_HALF_WIDTH + 24.0
            : proj.lateralOffset > ROAD_HALF_WIDTH + 3.0)
        ) {
          // Безопасный возврат на ось дороги при падении с открытого обрыва или съезде глубоко в океан!
          s.pos.copy(proj.sample.pos);
          s.projection = this.track.project(s.pos, proj.index);
          s.pos.y = s.projection.groundY;
          this.smoothGroundY = s.pos.y;
          this.prevGroundY = s.pos.y;
          s.heading = proj.sample.heading;
          s.vx = 0;
          s.vz = 0;
          s.yawRate = 0;
          s.lateralOffset = 0;
          s.cliffRespawned = true;
          this.wasOnBarrier = false;
          break;
        }
        this.wasOnBarrier = hitOccurred;
      } else if (Math.abs(proj.lateralOffset) > SNOWBANK_MAX_LAT) {
        // Предельная граница глубокого леса (14.5 м от центра дороги)
        const side = Math.sign(proj.lateralOffset);
        const excess = Math.abs(proj.lateralOffset) - SNOWBANK_MAX_LAT;
        s.pos.x -= proj.sample.right.x * side * excess;
        s.pos.z -= proj.sample.right.z * side * excess;
        s.lateralOffset = side * SNOWBANK_MAX_LAT;

        const velOut = (s.vx * proj.sample.right.x + s.vz * proj.sample.right.z) * side;
        if (velOut > 0) {
          s.impactImpulse = Math.max(s.impactImpulse, Math.min(1, velOut / 11));
          s.vx -= proj.sample.right.x * side * velOut * 1.05;
          s.vz -= proj.sample.right.z * side * velOut * 1.05;
          s.vx *= 0.55;
          s.vz *= 0.55;
        }
      }

      // Вращение 3D-колёс (в глубоком сугробе задние колёса заметно буксуют под газом!)
      const wheelR = 0.335;
      s.frontWheelSpin += (vLong / wheelR) * dt;
      const rearSpinSpeed = input.handbrake
        ? 0
        : vLong + powerOversteerSlip * (9.5 + input.throttle * (14.0 + snowDepth * 12.0));
      s.rearWheelSpin += (rearSpinSpeed / wheelR) * dt;
      s.rearWheelSlip = input.handbrake
        ? Math.min(1, Math.abs(vLong) / 8)
        : Math.max(
            powerOversteerSlip * Math.max(0.35, input.throttle),
            Math.abs(alphaRear) > 0.2 ? Math.min(1, Math.abs(alphaRear)) : 0,
          );

      finalLongAccel = ax;
      finalLatAccel = ay;
    }

    // 11. Вертикальная динамика подвески и крен по рельефу сугроба (без дёрганья и подпрыгивания на ровной дороге!)
    const targetGroundY = s.projection.groundY;
    const groundDelta = Math.abs(targetGroundY - this.prevGroundY);
    this.prevGroundY = targetGroundY;
    // Удар подвески срабатывает только при резком перепаде (влет в глубокую яму/бровку сугроба), а не на обычной дороге
    if (groundDelta > 0.14 && s.speedMs > 6) {
      s.suspensionBump = Math.min(1, (groundDelta - 0.10) * 5.0);
    }

    // Жёсткая собранная спортивная M-подвеска: мгновенно отрабатывает полотно без раскачивания «на волнах»!
    this.smoothGroundY += (targetGroundY - this.smoothGroundY) * Math.min(1, totalDt * 18.0);
    const absSpeed = Math.hypot(s.vx, s.vz);
    this.bumpPhase += totalDt * (2.6 + Math.min(16, absSpeed) * 0.42);
    const bumpAmp =
      (Math.min(0.0024, absSpeed * 0.00009) + s.snowDepth * Math.min(0.011, absSpeed * 0.0008));
    s.roadBumpY =
      (Math.sin(this.bumpPhase) * 0.7 + Math.sin(this.bumpPhase * 1.65) * 0.3) * bumpAmp;
    s.pos.y = this.smoothGroundY;

    // Всплеск рыхлого снега при езде и пробуксовке в сугробах
    const targetSplash =
      s.snowDepth > 0.10
        ? Math.min(1, s.snowDepth * (absSpeed / 12 + s.rearWheelSlip * 0.85))
        : 0;
    s.snowSplash += (targetSplash - s.snowSplash) * Math.min(1, totalDt * 7);

    // 12. Производные телеметрии (скорость, угол заноса, крен, КПП, RPM, турбо)
    s.speedMs = absSpeed;
    s.speedKmh = absSpeed * 3.6;

    const fx = -Math.sin(s.heading);
    const fz = Math.cos(s.heading);
    const rx = -Math.cos(s.heading);
    const rz = -Math.sin(s.heading);
    const vLongNow = s.vx * fx + s.vz * fz;
    const vLatNow = s.vx * rx + s.vz * rz;

    s.slipAngle = Math.abs(vLongNow) > 1.8 ? Math.atan2(vLatNow, Math.abs(vLongNow)) : 0;
    s.driftIntensity = Math.max(
      0,
      Math.min(1, (Math.abs(s.slipAngle) - 0.09) / 0.48) * Math.min(1, s.speedKmh / 22),
    );

    // Жёсткая спортивная M-подвеска BMW M4 Competition (Sport+):
    // минимальный собранный крен (до ±1.8°) и быстрое тугое демпфирование без валкости «баржи»!
    const targetTerrainRoll = THREE.MathUtils.clamp(-Math.atan(s.projection.terrainSlopeLat) * 0.36, -0.10, 0.10);
    s.terrainRoll += (targetTerrainRoll - s.terrainRoll) * Math.min(1, totalDt * 11.5);

    const targetDynRoll = THREE.MathUtils.clamp(-finalLatAccel * 0.0026, -0.032, 0.032);
    const targetPitch = THREE.MathUtils.clamp(-finalLongAccel * 0.0019, -0.022, 0.022);
    // Ударный клевок и крен от столкновения с деревом мгновенно встряхивают кузов и упруго затухают!
    this.impactPitchKick *= Math.exp(-totalDt * 8.5);
    this.impactRollKick *= Math.exp(-totalDt * 8.5);
    const suspDamp = Math.abs(this.impactRollKick) > 0.01 || Math.abs(this.impactPitchKick) > 0.01 ? 20.0 : 13.5;
    s.bodyRoll += (targetDynRoll + this.impactRollKick - s.bodyRoll) * Math.min(1, totalDt * suspDamp);
    s.bodyPitch += (targetPitch + this.impactPitchKick - s.bodyPitch) * Math.min(1, totalDt * suspDamp);

    // 13. 6-ступенчатая M-DCT КПП и давление турбины N55
    this.shiftCooldown = Math.max(0, this.shiftCooldown - totalDt);
    if (vLongNow < -0.5) {
      s.gear = 0;
      s.gearLabel = 'R';
      s.rpm = 1150 + Math.abs(vLongNow) * 340;
      s.turboBoost *= Math.exp(-totalDt * 6);
    } else {
      if (s.gear === 0) s.gear = 1;
      const wheelRpm = (Math.max(0, vLongNow) / (2 * Math.PI * 0.335)) * 60;
      const ratio = GEAR_RATIOS[s.gear - 1] * FINAL_DRIVE;
      const slipRpmBoost =
        s.rearWheelSlip * 1750 + input.throttle * (1 - Math.min(1, s.speedKmh / 85)) * 850;
      const targetRpm = Math.max(920, Math.min(7500, wheelRpm * ratio + slipRpmBoost));
      s.rpm += (targetRpm - s.rpm) * Math.min(1, totalDt * 13);

      // Турбина раскручивается под газом выше 2400 RPM
      const targetBoost =
        input.throttle > 0.25 && s.rpm > 2200
          ? Math.min(1, input.throttle * ((s.rpm - 2000) / 3600))
          : 0;
      s.turboBoost += (targetBoost - s.turboBoost) * Math.min(1, totalDt * (targetBoost > s.turboBoost ? 4.5 : 8.5));

      if (this.shiftCooldown <= 0) {
        if ((s.rpm > 6850 && s.rearWheelSlip < 0.72 || s.rpm > 7200) && s.gear < 6) {
          s.gear++;
          s.justShifted = true;
          this.shiftCooldown = 0.28;
        } else if (s.rpm < 2450 && s.gear > 1) {
          s.gear--;
          this.shiftCooldown = 0.28;
        }
      }
      s.gearLabel = String(s.gear);
    }

    return s;
  }
}
