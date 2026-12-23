import * as THREE from 'three';

export interface CockpitNavState {
  upcomingPoints: Array<{ x: number; y: number }>;
  arrow: string;
  severity: 'straight' | 'gentle' | 'medium' | 'sharp' | 'hairpin';
  distanceText: string;
  recommendedKmh: number;
  label: string;
  progressText: string;
  progressFrac: number;
  elapsedText: string;
  headingRad: number;
  inSnowbank: boolean;
  stereoText: string;
  timeText?: string;
}

export interface CockpitUpdateState {
  speedKmh: number;
  rpm: number;
  gearLabel: string;
  steerAngle: number;
  handbrake: boolean;
  lightsOn: boolean;
  wipersOn: boolean;
  snowIntensity: number;
  blizzardGust?: number;
  snowSplash: number;
  driftIntensity: number;
  slipAngleDeg: number;
  turboBoost: number;
  odometerKm: number;
  showHands: boolean;
  glareIntensity?: number;
  lampLight?: number;
  lampColor?: THREE.Color;
  nightFactor?: number;
  latG?: number;
  longG?: number;
  nav?: CockpitNavState;
  dt: number;
  onWiperSweep?: () => void;
}

export interface CockpitMaterials {
  windshieldMat: THREE.ShaderMaterial;
  sideWindowMat: THREE.ShaderMaterial;
  mirrorLeftMat: THREE.ShaderMaterial;
  mirrorRightMat: THREE.ShaderMaterial;
  mirrorCenterMat: THREE.ShaderMaterial;
  clusterMat: THREE.MeshBasicMaterial;
  navMat: THREE.MeshBasicMaterial;
}

export interface CockpitRig {
  root: THREE.Group;
  headlightsRoot: THREE.Group;
  materials: CockpitMaterials;
  update: (state: CockpitUpdateState) => void;
  setLights: (on: boolean) => void;
  setWiperPhaseForTest: (phaseRad: number) => void;
  alignWithBmwGeometry: (info: {
    windshieldBox: THREE.Box3;
    windshieldTiltX: number;
    windshieldSlantH: number;
    wiperPivotLeft: THREE.Vector3;
    wiperPivotRight: THREE.Vector3;
    leftMirrorCenter: THREE.Vector3;
    rightMirrorCenter: THREE.Vector3;
    centerMirrorBottom: THREE.Vector3;
  }) => void;
  renderMirrors: (
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    bmwModelHolder: THREE.Object3D,
  ) => void;
  dispose: () => void;
}

/** Живое зеркало для родного 3D-полотна BMW M4 (отражение по X, антиблик, микро-капли воды с рефракцией) */
function createMirrorMaterial(
  rt: THREE.WebGLRenderTarget,
  withRainDrops = false,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    uniforms: {
      tDiffuse: { value: rt.texture },
      uDrops: { value: withRainDrops ? 1.0 : 0.0 },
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
      uniform float uDrops;
      varying vec2 vUv;

      vec2 hash22(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.xx + p3.yz) * p3.zy);
      }

      void main() {
        vec2 muv = vec2(1.0 - vUv.x, vUv.y);
        vec2 d = muv - 0.5;
        muv = 0.5 + d * (1.0 + dot(d, d) * 0.12);

        vec2 refractOff = vec2(0.0);
        float dropRim = 0.0;
        float dropSpec = 0.0;
        if (uDrops > 0.5) {
          vec2 grid = vUv * vec2(13.0, 8.2);
          vec2 id = floor(grid);
          vec2 f = fract(grid) - 0.5;
          vec2 rnd = hash22(id);
          if (rnd.x > 0.30) {
            vec2 center = (rnd - 0.5) * 0.52;
            float rad = 0.14 + rnd.y * 0.21;
            vec2 delta = f - center;
            float dist = length(delta);
            if (dist < rad) {
              float t = 1.0 - dist / rad;
              refractOff = (delta / max(rad, 0.001)) * 0.036 * t;
              dropRim = smoothstep(rad * 0.42, rad, dist) * 0.56;
              dropSpec = smoothstep(0.42, 0.94, dot(normalize(delta + 0.0001), normalize(vec2(-0.3, 0.85)))) * t * 0.78;
            }
          }
        }

        vec3 col = texture2D(tDiffuse, clamp(muv + refractOff, 0.002, 0.998)).rgb;
        col *= vec3(0.93, 0.96, 1.0);
        col = mix(col, col * 0.62, dropRim);
        col += vec3(0.85, 0.92, 1.0) * dropSpec;

        // Мягкое затемнение тонкой фаски по краям зеркального элемента
        float edge = smoothstep(0.0, 0.05, vUv.x) * smoothstep(1.0, 0.95, vUv.x)
                   * smoothstep(0.0, 0.06, vUv.y) * smoothstep(1.0, 0.94, vUv.y);
        col *= mix(0.50, 1.0, edge);
        col += vec3(0.04, 0.06, 0.08) * smoothstep(0.55, 1.0, vUv.y);
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }
    `,
  });
}

/**
 * GLSL-шейдер для родных 3D боковых окон BMW M4 с РЕАЛЬНОЙ 2D-физической текстурой капель и струек (uSideDropMap):
 * - Никаких круглых «мыльных пузырей» и тёмных ободков!
 * - Чистая оптическая полупрозрачность воды по градиенту толщины капли (как на эталонных скринах 2–4):
 *   на стоянке капли медленно стекают вниз, а с ростом скорости вытягиваются и растекаются длинными глянцевыми струйками назад!
 */
function createSideWindowMaterial(sideDropTex: THREE.CanvasTexture, texW: number, texH: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uSideDropMap: { value: sideDropTex },
      uTexel: { value: new THREE.Vector2(1 / texW, 1 / texH) },
      uSpeedKmh: { value: 0 },
      uSnowIntensity: { value: 0.75 },
      uNightFactor: { value: 0.0 },
      uLampLight: { value: 0.0 },
      uLampColor: { value: new THREE.Color(0xffb45c) },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform sampler2D uSideDropMap;
      uniform vec2 uTexel;
      uniform float uSpeedKmh;
      uniform float uSnowIntensity;
      uniform float uNightFactor;
      uniform float uLampLight;
      uniform vec3 uLampColor;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;

      float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      void main() {
        vec3 V = normalize(vViewPos);
        vec3 N = normalize(vNormalView);
        float fresnel = pow(1.0 - abs(dot(N, V)), 2.6);

        // Деликатный оттенок чистого бокового стекла без мутной плёнки
        vec3 glassCol = mix(vec3(0.22, 0.28, 0.35), vec3(0.78, 0.85, 0.93), smoothstep(0.15, 0.95, vUv.y));
        float alpha = 0.04 + fresnel * 0.12;

        // Очень лёгкий иней у самых краёв уплотнителя
        float border = smoothstep(0.08, 0.0, vUv.y) * 0.35 + smoothstep(0.90, 1.0, vUv.y) * 0.45;
        float frost = clamp(border * (0.25 + hash12(floor(vUv * vec2(260.0, 110.0))) * 0.35) * (0.4 + uSnowIntensity * 0.5), 0.0, 0.24);
        glassCol = mix(glassCol, vec3(0.86, 0.91, 0.97), frost);
        alpha = max(alpha, frost * 0.55);

        // Сэмплируем реальную карту воды: R = объёмные капли, G = влажные следы/ручейки
        vec4 tap = texture2D(uSideDropMap, vUv);
        float dropH = tap.r;
        float trailH = tap.g;

        // Оптический градиент поверхности воды (для натурального преломления/блика БЕЗ чёрного контура пузыря!)
        float hL = texture2D(uSideDropMap, vUv - vec2(uTexel.x, 0.0)).r;
        float hR = texture2D(uSideDropMap, vUv + vec2(uTexel.x, 0.0)).r;
        float hD = texture2D(uSideDropMap, vUv - vec2(0.0, uTexel.y)).r;
        float hU = texture2D(uSideDropMap, vUv + vec2(0.0, uTexel.y)).r;
        vec2 grad = vec2(hR - hL, hU - hD);
        float slope = clamp(length(grad) * 3.2, 0.0, 1.0);
        // Мягкий блик воды снизу/сверху (как на реальных стеклянных каплях в референсе!)
        float specTop = clamp(grad.y * 3.4 - grad.x * 1.1, 0.0, 1.0);
        float specBot = clamp(-grad.y * 2.2 + grad.x * 0.9, 0.0, 1.0);

        // 1) Деликатные полупрозрачные глянцевые водные струйки (как на эталоне 4 — чистая вода, не белые полосы!)
        float spNorm = clamp(uSpeedKmh / 110.0, 0.0, 1.0);
        float trailMask = smoothstep(0.05, 0.72, trailH);
        vec3 trailCol = mix(vec3(0.72, 0.80, 0.90), vec3(0.95, 0.98, 1.0), trailMask * 0.65);
        float trailAlpha = trailMask * (0.19 + spNorm * 0.14);
        glassCol = mix(glassCol, trailCol, clamp(trailAlpha * 2.0, 0.0, 0.62));
        alpha = clamp(alpha + trailAlpha, 0.0, 0.62);

        // 2) Натуральные полупрозрачные капли воды (без тёмных ободков «мыльных пузырей»!)
        float body = smoothstep(0.07, 0.76, dropH);
        vec3 waterCol = mix(vec3(0.72, 0.80, 0.88), vec3(0.98, 1.0, 1.0), clamp(specBot * 0.65 + specTop * 0.95 + body * 0.25, 0.0, 1.0));
        float waterAlpha = clamp(body * 0.25 + slope * 0.30 + specTop * 0.36 + specBot * 0.18, 0.0, 0.66);
        glassCol = mix(glassCol, waterCol, clamp(waterAlpha * 1.35, 0.0, 0.82));
        alpha = clamp(alpha + waterAlpha * 0.72, 0.0, 0.70);

        // Честное потемнение бокового стекла в темноте и живая ЦВЕТНАЯ волна (янтарь ДНаТ / холод LED) при проезде под фонарём!
        float sideLit = clamp(uLampLight, 0.0, 1.0);
        vec3 sideNight = vec3(0.14, 0.18, 0.24) + uLampColor * sideLit * 1.05;
        glassCol *= mix(vec3(1.0), sideNight, uNightFactor);
        alpha *= mix(1.0, 0.42 + sideLit * 0.62, uNightFactor);
        gl_FragColor = vec4(clamp(glassCol, 0.0, 1.0), alpha);
      }
    `,
  });
}

/** Классическая подвесная «ёлочка»-ароматизатор на нитке под салонным зеркалом */
function createAirFreshenerTree(): THREE.Group {
  const pivot = new THREE.Group();
  const stringMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0012, 0.0012, 0.056, 5),
    new THREE.MeshBasicMaterial({ color: 0x22262c }),
  );
  stringMesh.position.y = -0.028;
  pivot.add(stringMesh);

  const shape = new THREE.Shape();
  shape.moveTo(0, 0.044);
  shape.lineTo(0.014, 0.018);
  shape.lineTo(0.008, 0.018);
  shape.lineTo(0.022, -0.008);
  shape.lineTo(0.012, -0.008);
  shape.lineTo(0.028, -0.036);
  shape.lineTo(0.005, -0.036);
  shape.lineTo(0.005, -0.048);
  shape.lineTo(-0.005, -0.048);
  shape.lineTo(-0.005, -0.036);
  shape.lineTo(-0.028, -0.036);
  shape.lineTo(-0.012, -0.008);
  shape.lineTo(-0.022, -0.008);
  shape.lineTo(-0.008, 0.018);
  shape.lineTo(-0.014, 0.018);
  shape.closePath();

  const treeGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.0025, bevelEnabled: false });
  treeGeo.translate(0, -0.10, -0.0012);
  const treeMat = new THREE.MeshStandardMaterial({
    color: 0x111a14,
    roughness: 0.92,
    metalness: 0.02,
  });
  pivot.add(new THREE.Mesh(treeGeo, treeMat));
  return pivot;
}

/**
 * Создаёт материалы и логику стёкол/зеркал/дворников, которые накладываются
 * ПРЯМО НА РОДНЫЕ 3D-СТЁКЛА И РОДНЫЕ 3D-ЗЕРКАЛА BMW M4 (никаких кривых плоскостей!)
 */
export function createCockpitRig(): CockpitRig {
  const root = new THREE.Group();
  root.name = 'car_cockpit_fx_rig';

  // === 1. УЮТНО-ТЁМНЫЙ САЛОН НОЧЬЮ + ЖИВАЯ ЦВЕТНАЯ ВОЛНА СВЕТА ПО ТОРПЕДЕ ПРИ ПРОЕЗДЕ ПОД ФОНАРЁМ! ===
  const cabinBounceLight = new THREE.PointLight(0x88a8cc, 0.04, 2.2, 1.6);
  cabinBounceLight.position.set(0.0, 0.92, -0.15);
  root.add(cabinBounceLight);

  // Пробегающий отсвет уличного фонаря (янтарный ДНаТ или холодный LED) по алькантаре торпеды и дверной карте!
  const cabinLampWaveLight = new THREE.PointLight(0xffb45c, 0.0, 3.6, 1.5);
  cabinLampWaveLight.position.set(0.22, 1.24, 0.45);
  root.add(cabinLampWaveLight);

  // === 1B. ЖИВАЯ ЦИФРОВАЯ ПРИБОРКА BMW M4 LIVE COCKPIT PROFESSIONAL (1024×384) ===
  const dashCanvas = document.createElement('canvas');
  dashCanvas.width = 1024;
  dashCanvas.height = 384;
  const dCtx = dashCanvas.getContext('2d')!;
  const dashTex = new THREE.CanvasTexture(dashCanvas);
  dashTex.colorSpace = THREE.SRGBColorSpace;
  dashTex.anisotropy = 4;

  const clusterMat = new THREE.MeshBasicMaterial({
    map: dashTex,
    fog: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  function redrawLiveCockpit(
    speedKmh: number,
    rpm: number,
    gearLabel: string,
    lightsOn: boolean,
    handbrake: boolean,
    odoKm: number,
    driftIntensity: number,
    slipDeg: number,
    turboBoost: number,
  ) {
    const ctx = dCtx;
    ctx.fillStyle = '#070a10';
    ctx.fillRect(0, 0, 1024, 384);

    // Мягкий фирменный градиентный фон BMW M Track Mode
    const bg = ctx.createRadialGradient(512, 220, 40, 512, 210, 460);
    bg.addColorStop(0, '#121a28');
    bg.addColorStop(0.7, '#090d16');
    bg.addColorStop(1, '#04060a');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1024, 384);

    const rpmFrac = Math.max(0, Math.min(1, rpm / 8000));
    const spdFrac = Math.max(0, Math.min(1, speedKmh / 280));

    // Верхняя полоса гоночных Shift-Lights (вспыхивает от 5600 до 7200 RPM!)
    const segCount = 14;
    for (let i = 0; i < segCount; i++) {
      const thresh = 0.65 + (i / segCount) * 0.28;
      const lit = rpmFrac >= thresh;
      const col = i < 6 ? '#32e67a' : i < 10 ? '#ffb72b' : '#ff2a2a';
      ctx.fillStyle = lit ? col : 'rgba(255,255,255,0.08)';
      const sx = 282 + i * 33;
      ctx.fillRect(sx, 26, 26, 12);
    }

    // === ЛЕВАЯ УГЛОВАТАЯ ШКАЛА СКОРОСТИ BMW M4 ===
    ctx.save();
    ctx.lineCap = 'butt';
    // Базовая дуга
    ctx.strokeStyle = 'rgba(130, 160, 195, 0.22)';
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.moveTo(270, 315);
    ctx.lineTo(135, 315);
    ctx.lineTo(75, 195);
    ctx.lineTo(135, 84);
    ctx.lineTo(295, 84);
    ctx.stroke();

    // Активное заполнение скорости (сине-голубой M градиент)
    const spdGrad = ctx.createLinearGradient(75, 315, 295, 84);
    spdGrad.addColorStop(0, '#1c6be8');
    spdGrad.addColorStop(0.6, '#38b6ff');
    spdGrad.addColorStop(1, '#e8f6ff');
    ctx.strokeStyle = spdGrad;
    ctx.lineWidth = 22;
    ctx.setLineDash([spdFrac * 590, 800]);
    ctx.beginPath();
    ctx.moveTo(270, 315);
    ctx.lineTo(135, 315);
    ctx.lineTo(75, 195);
    ctx.lineTo(135, 84);
    ctx.lineTo(295, 84);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // Деления и цифры скорости слева
    const spdMarks = [
      { v: '0', x: 162, y: 292 },
      { v: '60', x: 112, y: 242 },
      { v: '120', x: 108, y: 185 },
      { v: '180', x: 138, y: 130 },
      { v: '260', x: 222, y: 114 },
    ];
    ctx.fillStyle = '#9bb4ce';
    ctx.font = '700 20px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'center';
    for (const m of spdMarks) ctx.fillText(m.v, m.x, m.y);

    // Цифровой спидометр слева
    ctx.fillStyle = '#f4f9ff';
    ctx.font = '800 72px "Consolas", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(String(Math.round(speedKmh)), 245, 224);
    ctx.fillStyle = '#7f99b5';
    ctx.font = '700 18px "Segoe UI", Arial, sans-serif';
    ctx.fillText('KM/H', 245, 252);

    // === ПРАВАЯ УГЛОВАТАЯ ШКАЛА ТАХОМЕТРА BMW M4 (0..8 ×1000) ===
    ctx.save();
    ctx.strokeStyle = 'rgba(130, 160, 195, 0.22)';
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.moveTo(754, 315);
    ctx.lineTo(889, 315);
    ctx.lineTo(949, 195);
    ctx.lineTo(889, 84);
    ctx.lineTo(729, 84);
    ctx.stroke();

    // Красная отсечка 7000–8000 RPM сверху справа
    ctx.strokeStyle = 'rgba(255, 42, 34, 0.55)';
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.moveTo(860, 84);
    ctx.lineTo(729, 84);
    ctx.stroke();

    // Активное заполнение оборотов
    const rpmGrad = ctx.createLinearGradient(949, 315, 729, 84);
    rpmGrad.addColorStop(0, '#ff8828');
    rpmGrad.addColorStop(0.7, '#ff3a28');
    rpmGrad.addColorStop(1, '#ff1818');
    ctx.strokeStyle = rpmGrad;
    ctx.lineWidth = 22;
    ctx.setLineDash([rpmFrac * 590, 800]);
    ctx.beginPath();
    ctx.moveTo(754, 315);
    ctx.lineTo(889, 315);
    ctx.lineTo(949, 195);
    ctx.lineTo(889, 84);
    ctx.lineTo(729, 84);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    const rpmMarks = [
      { v: '1', x: 862, y: 292 },
      { v: '3', x: 912, y: 242 },
      { v: '5', x: 916, y: 185 },
      { v: '7', x: 882, y: 130 },
      { v: '8', x: 785, y: 114 },
    ];
    ctx.font = '700 22px "Segoe UI", Arial, sans-serif';
    for (const m of rpmMarks) {
      ctx.fillStyle = m.v === '7' || m.v === '8' ? '#ff4238' : '#ffd2a2';
      ctx.fillText(m.v, m.x, m.y);
    }

    // Цифровые RPM справа
    ctx.fillStyle = rpm > 6700 ? '#ff4238' : '#f4f9ff';
    ctx.font = '800 40px "Consolas", monospace';
    ctx.fillText(`${(rpm / 1000).toFixed(1)}`, 778, 212);
    ctx.fillStyle = '#8fa4ba';
    ctx.font = '700 16px "Segoe UI", Arial, sans-serif';
    ctx.fillText('x1000 RPM', 778, 240);

    // === ЦЕНТРАЛЬНЫЙ БЛОК M4 COMPETITION (ПЕРЕДАЧА + БУСТ + ЗАНОС + ТРИКОЛОР ///M) ===
    // Фирменный триколор BMW ///M
    ctx.fillStyle = '#38a7ff';
    ctx.fillRect(464, 72, 30, 8);
    ctx.fillStyle = '#1b49c4';
    ctx.fillRect(497, 72, 30, 8);
    ctx.fillStyle = '#e52521';
    ctx.fillRect(530, 72, 30, 8);

    ctx.fillStyle = '#c4d8ee';
    ctx.font = '700 18px "Segoe UI", Arial, sans-serif';
    ctx.fillText('M4 COMPETITION', 512, 108);

    // Огромная живая передача в центре!
    ctx.fillStyle = '#ff9c38';
    ctx.font = '900 108px "Consolas", monospace';
    ctx.fillText(gearLabel, 512, 224);

    // Полоска наддува турбины (BOOST)
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(422, 254, 180, 12);
    ctx.fillStyle = '#ff8c32';
    ctx.fillRect(422, 254, Math.round(180 * Math.min(1, turboBoost)), 12);
    ctx.fillStyle = '#90a6be';
    ctx.font = '700 15px "Consolas", monospace';
    ctx.fillText(`BOOST ${(turboBoost * 1.4).toFixed(1)} BAR`, 512, 288);

    // Нижняя строка статусов
    ctx.fillStyle = driftIntensity > 0.18 ? '#ff9c38' : '#4ee898';
    ctx.font = '700 19px "Segoe UI", Arial, sans-serif';
    const statusText = driftIntensity > 0.18
      ? `MDM DRIFT ${Math.round(Math.abs(slipDeg))}°`
      : handbrake
        ? '(!) HANDBRAKE'
        : lightsOn
          ? '● SPORT+ · ПТФ'
          : 'SPORT+ · MDM';
    ctx.fillText(statusText, 512, 326);

    ctx.fillStyle = '#7e96b0';
    ctx.font = '600 16px "Consolas", monospace';
    ctx.fillText(`-4°C   ${odoKm.toFixed(1)} KM`, 512, 356);

    dashTex.needsUpdate = true;
  }
  redrawLiveCockpit(0, 920, '1', true, false, 0, 0, 0, 0);

  // === 1C. ЖИВОЙ GPS-НАВИГАТОР НА ЦЕНТРАЛЬНОМ ЭКРАНЕ BMW iDRIVE (1024×448) ===
  const navCanvas = document.createElement('canvas');
  navCanvas.width = 1024;
  navCanvas.height = 448;
  const nCtx = navCanvas.getContext('2d')!;
  const navTex = new THREE.CanvasTexture(navCanvas);
  navTex.colorSpace = THREE.SRGBColorSpace;
  navTex.anisotropy = 4;

  const navMat = new THREE.MeshBasicMaterial({
    map: navTex,
    fog: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  function redrawIdriveNavigator(nav?: CockpitNavState) {
    const ctx = nCtx;
    const W = 1024;
    const H = 448;
    const mapW = 626;

    // Фон навигатора BMW Live Navigation (тёмная зимняя тема)
    ctx.fillStyle = '#09111b';
    ctx.fillRect(0, 0, W, H);

    // === ЛЕВАЯ ЧАСТЬ: ИНТЕРАКТИВНАЯ GPS-КАРТА ТРАССЫ ===
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, mapW, H);
    ctx.clip();

    // Тёмный картографический фон с лёгким радиальным свечением вокруг машины
    const mapBg = ctx.createRadialGradient(mapW * 0.5, H - 72, 24, mapW * 0.5, H * 0.48, 420);
    mapBg.addColorStop(0, '#142538');
    mapBg.addColorStop(0.58, '#0c1724');
    mapBg.addColorStop(1, '#070d16');
    ctx.fillStyle = mapBg;
    ctx.fillRect(0, 0, mapW, H);

    // Координатная сетка GPS-карты (ориентирована по направлению движения)
    const heading = nav?.headingRad ?? 0;
    ctx.strokeStyle = 'rgba(92, 140, 190, 0.11)';
    ctx.lineWidth = 1.5;
    for (let gx = 40; gx < mapW; gx += 68) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, H);
      ctx.stroke();
    }
    for (let gy = 36; gy < H; gy += 68) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(mapW, gy);
      ctx.stroke();
    }

    // Кольца дальности GPS (50 м, 100 м, 160 м) вокруг курсора машины
    const originX = mapW * 0.5;
    const originY = H - 104;
    const scale = 1.72;
    ctx.strokeStyle = 'rgba(110, 175, 235, 0.16)';
    ctx.lineWidth = 1.8;
    for (const rM of [50, 110, 170]) {
      ctx.beginPath();
      ctx.arc(originX, originY, rM * scale, Math.PI, Math.PI * 2);
      ctx.stroke();
    }

    // Линия предстоящей раллийной трассы (до 210 м вперёд!)
    const pts = nav?.upcomingPoints ?? [];
    if (pts.length >= 2) {
      const sev = nav?.severity ?? 'straight';
      const routeAccent =
        sev === 'hairpin' ? '#ff4444' : sev === 'sharp' ? '#ff9c38' : '#32b8ff';

      // 1) Тёмная подложка-окантовка дороги (обочина)
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(8, 16, 26, 0.92)';
      ctx.lineWidth = 34;
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const px = originX + pts[i].x * scale;
        const py = originY - pts[i].y * scale;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();

      // 2) Полотно трассы
      ctx.strokeStyle = '#253c56';
      ctx.lineWidth = 24;
      ctx.stroke();

      // 3) Светящаяся активная линия маршрута GPS (BMW Blue -> Amber/Red перед поворотом!)
      const rGrad = ctx.createLinearGradient(0, originY, 0, 28);
      rGrad.addColorStop(0, '#38b8ff');
      rGrad.addColorStop(0.55, routeAccent);
      rGrad.addColorStop(1, 'rgba(56, 184, 255, 0.16)');
      ctx.strokeStyle = rGrad;
      ctx.lineWidth = 12;
      ctx.stroke();

      // 4) Тонкая яркая осевая
      ctx.strokeStyle = 'rgba(235, 248, 255, 0.72)';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([10, 10]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Мягкий GPS-ореол и фирменная стрелка-курсор BMW внизу карты
    const cursorGlow = ctx.createRadialGradient(originX, originY, 4, originX, originY, 34);
    cursorGlow.addColorStop(0, 'rgba(56, 184, 255, 0.55)');
    cursorGlow.addColorStop(1, 'rgba(56, 184, 255, 0)');
    ctx.fillStyle = cursorGlow;
    ctx.beginPath();
    ctx.arc(originX, originY, 34, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#091522';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(originX, originY - 22);
    ctx.lineTo(originX + 16, originY + 14);
    ctx.lineTo(originX, originY + 6);
    ctx.lineTo(originX - 16, originY + 14);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Верхняя плашка компаса и масштаба на карте
    const dirs = ['С', 'СВ', 'В', 'ЮВ', 'Ю', 'ЮЗ', 'З', 'СЗ'];
    const deg = (((-heading * 180) / Math.PI) % 360 + 360) % 360;
    const compass = dirs[Math.round(deg / 45) % 8];

    ctx.fillStyle = 'rgba(10, 18, 28, 0.82)';
    ctx.fillRect(16, 16, 166, 38);
    ctx.strokeStyle = 'rgba(92, 168, 238, 0.38)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(16, 16, 166, 38);
    ctx.fillStyle = '#52c4ff';
    ctx.font = '800 20px "Consolas", monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`▲ ${compass} ${String(Math.round(deg)).padStart(3, '0')}°`, 28, 42);

    ctx.fillStyle = 'rgba(10, 18, 28, 0.78)';
    ctx.fillRect(mapW - 116, 16, 100, 34);
    ctx.fillStyle = '#9db8d4';
    ctx.font = '700 17px "Consolas", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('200 м', mapW - 66, 39);

    if (nav?.inSnowbank) {
      ctx.fillStyle = 'rgba(255, 118, 36, 0.90)';
      ctx.fillRect(16, H - 52, 148, 34);
      ctx.fillStyle = '#0c1016';
      ctx.font = '800 18px "Segoe UI", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('⚠ СУГРОБ', 90, H - 29);
    }

    ctx.restore();

    // === ПРАВАЯ ЧАСТЬ: ПАНЕЛЬ ШТУРМАНА + ПРОГРЕСС + МАГНИТОЛА ===
    const panelGrad = ctx.createLinearGradient(mapW, 0, W, H);
    panelGrad.addColorStop(0, '#101824');
    panelGrad.addColorStop(1, '#090e16');
    ctx.fillStyle = panelGrad;
    ctx.fillRect(mapW, 0, W - mapW, H);

    // Вертикальный разделитель с мягкой подсветкой BMW
    ctx.fillStyle = 'rgba(72, 152, 232, 0.35)';
    ctx.fillRect(mapW, 0, 3, H);

    // Фирменная верхняя полоска BMW ///M
    ctx.fillStyle = '#38a7ff';
    ctx.fillRect(mapW + 22, 18, 40, 6);
    ctx.fillStyle = '#1b49c4';
    ctx.fillRect(mapW + 66, 18, 40, 6);
    ctx.fillStyle = '#e52521';
    ctx.fillRect(mapW + 110, 18, 40, 6);

    ctx.fillStyle = '#8fa8c2';
    ctx.font = '700 17px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`${nav?.timeText ?? '13:00'} · −4°C`, W - 22, 30);

    // Блок ближайшего поворота (крупная стрелка + расстояние)
    const sev = nav?.severity ?? 'straight';
    const arrowColor =
      sev === 'hairpin' ? '#ff4a4a' : sev === 'sharp' ? '#ff9e38' : sev === 'medium' ? '#ffd052' : '#56d2ff';
    const boxBg =
      sev === 'hairpin'
        ? 'rgba(255, 58, 58, 0.18)'
        : sev === 'sharp'
          ? 'rgba(255, 156, 56, 0.16)'
          : 'rgba(56, 184, 255, 0.13)';

    ctx.fillStyle = boxBg;
    ctx.fillRect(mapW + 20, 48, W - mapW - 40, 168);
    ctx.strokeStyle = arrowColor;
    ctx.lineWidth = 2.5;
    ctx.strokeRect(mapW + 20, 48, W - mapW - 40, 168);

    // Огромная стрелка поворота слева в карточке
    ctx.fillStyle = arrowColor;
    ctx.font = '900 94px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(nav?.arrow ?? '↑', mapW + 86, 154);

    // Дистанция до поворота и рекомендуемая скорость справа в карточке
    ctx.fillStyle = '#f5faff';
    ctx.font = '900 50px "Consolas", monospace';
    ctx.textAlign = 'left';
    ctx.fillText(nav?.distanceText ?? '120+ м', mapW + 148, 118);

    ctx.fillStyle = arrowColor;
    ctx.font = '700 24px "Segoe UI", Arial, sans-serif';
    ctx.fillText(`≈ ${nav?.recommendedKmh ?? 110} км/ч`, mapW + 148, 156);

    ctx.fillStyle = '#d2e2f2';
    ctx.font = '700 21px "Segoe UI", Arial, sans-serif';
    ctx.fillText(nav?.label ?? 'Прямик', mapW + 148, 194);

    // Блок прогресса спецучастка и времени (с отступом от нижней рамки iDrive!)
    ctx.fillStyle = '#9bb2c9';
    ctx.font = '600 18px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(nav?.progressText ?? '0 / 2500 м', mapW + 22, 248);

    ctx.fillStyle = '#eaf4ff';
    ctx.font = '700 22px "Consolas", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(nav?.elapsedText ?? '0:00.00', W - 22, 248);

    // Полоса прогресса маршрута
    const barW = W - mapW - 44;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.fillRect(mapW + 22, 260, barW, 11);
    const pGrad = ctx.createLinearGradient(mapW + 22, 0, W - 22, 0);
    pGrad.addColorStop(0, '#2ea8ff');
    pGrad.addColorStop(1, '#ff9c42');
    ctx.fillStyle = pGrad;
    ctx.fillRect(mapW + 22, 260, Math.round(barW * Math.max(0, Math.min(1, nav?.progressFrac ?? 0))), 11);

    // Нижняя строка аудио / магнитолы BMW iDrive (поднята выше нижней рамки экрана!)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.fillRect(mapW + 20, 290, W - mapW - 40, 82);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(mapW + 20, 290, W - mapW - 40, 82);

    ctx.fillStyle = '#52c4ff';
    ctx.font = '700 16px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('♫ АУДИО · iDRIVE MEDIA (O)', mapW + 34, 320);

    ctx.fillStyle = '#dce8f5';
    ctx.font = '600 20px "Consolas", monospace';
    const trk = (nav?.stereoText || 'GPS НАВИГАЦИЯ АКТИВНА').slice(0, 24);
    ctx.fillText(trk, mapW + 34, 354);

    navTex.needsUpdate = true;
  }
  redrawIdriveNavigator();

  // === 2. 3 ЖИВЫХ КАМЕРЫ И ВЫСОКОЧЁТКИЕ MSAA RENDER-TARGET ДЛЯ РОДНЫХ ЗЕРКАЛ BMW M4 ===
  const rtLeft = new THREE.WebGLRenderTarget(512, 320, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, samples: 4 });
  const rtRight = new THREE.WebGLRenderTarget(384, 240, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, samples: 4 });
  const rtCenter = new THREE.WebGLRenderTarget(512, 180, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, samples: 4 });

  const camLeft = new THREE.PerspectiveCamera(46, 512 / 320, 0.25, 220);
  const camRight = new THREE.PerspectiveCamera(48, 384 / 240, 0.25, 220);
  const camCenter = new THREE.PerspectiveCamera(42, 512 / 180, 0.35, 220);

  camLeft.position.set(1.06, 1.00, 0.42);
  camLeft.rotation.set(0.02, 0.14, 0);
  camRight.position.set(-1.06, 1.00, 0.42);
  camRight.rotation.set(0.02, -0.16, 0);
  camCenter.position.set(0.0, 1.24, -0.95);
  camCenter.rotation.set(-0.04, 0, 0);
  root.add(camLeft, camRight, camCenter);

  const mirrorLeftMat = createMirrorMaterial(rtLeft, true);
  const mirrorRightMat = createMirrorMaterial(rtRight, true);
  const mirrorCenterMat = createMirrorMaterial(rtCenter, false);

  // Подвесная «ёлочка»-ароматизатор под салонным зеркалом
  const freshenerPivot = createAirFreshenerTree();
  freshenerPivot.position.set(0.0, 1.20, 0.36);
  root.add(freshenerPivot);
  let freshRoll = 0;
  let freshRollVel = 0;
  let freshPitch = 0;
  let freshPitchVel = 0;

  // === 3. GLSL-ШЕЙДЕР ЗИМНЕГО ЛОБОВОГО СТЕКЛА (1024×512): МЕЛКИЕ СНЕЖИНКИ, ДЕЛИКАТНЫЕ МИКРО-КАПЛИ И РЕАЛЬНАЯ ОЧИСТКА ЩЁТКАМИ! ===
  // Каналы uDropMap:
  //   R = персистентный слой снежинок и лёгкой зимней изморози (реально стирается по траектории 3D-дворников!)
  //   G = свежие тонкие разводы влаги от резинки дворников (испаряются за ~1.5 с и сияют в контровом свете)
  //   B = мелкие полупрозрачные капли воды и тонкие струйки, бегущие вверх на скорости (тоже реально стираются дворниками!)
  const WS_W = 1024;
  const WS_H = 512;
  const wsCanvas = document.createElement('canvas');
  wsCanvas.width = WS_W;
  wsCanvas.height = WS_H;
  const wsCtx = wsCanvas.getContext('2d')!;
  const wsTex = new THREE.CanvasTexture(wsCanvas);
  wsTex.minFilter = THREE.LinearFilter;
  wsTex.magFilter = THREE.LinearFilter;

  const windshieldMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uDropMap: { value: wsTex },
      uTime: { value: 0 },
      uSnowIntensity: { value: 0.75 },
      uGlare: { value: 0.45 },
      uLampLight: { value: 0.0 },
      uLampColor: { value: new THREE.Color(0xffb45c) },
      uNightFactor: { value: 0.0 },
      uWiperAngle: { value: 0.0 },
      uWsAspect: { value: 1.85 },
      uTexel: { value: new THREE.Vector2(1 / WS_W, 1 / WS_H) },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform sampler2D uDropMap;
      uniform float uTime;
      uniform float uSnowIntensity;
      uniform float uGlare;
      uniform float uLampLight;
      uniform vec3 uLampColor;
      uniform float uNightFactor;
      uniform float uWiperAngle;
      uniform float uWsAspect;
      uniform vec2 uTexel;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;

      float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x),
          mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        vec4 tap = texture2D(uDropMap, vUv);
        float settledDrop = tap.r; // осевшие на стекле прозрачные капли-линзы тающего снега + верхняя роса вне зоны щёток!
        float wiperVeil = tap.g;   // мягкий полупрозрачный влажный веер-дымка сразу за резинкой дворника (~1 с)
        float runDrop = tap.b;     // бегущие на скорости капли-«головастики» + их тонкие короткие прозрачные хвостики!

        // Единая карта толщины прозрачной воды (и осевшие капли R, и бегущие головастики B — ВСЕ как настоящие стеклянные линзы!)
        float waterH = max(settledDrop, runDrop);
        vec2 gStep = uTexel * 1.1;
        vec4 tL = texture2D(uDropMap, vUv - vec2(gStep.x, 0.0));
        vec4 tR = texture2D(uDropMap, vUv + vec2(gStep.x, 0.0));
        vec4 tD = texture2D(uDropMap, vUv - vec2(0.0, gStep.y));
        vec4 tU = texture2D(uDropMap, vUv + vec2(0.0, gStep.y));
        float hL = max(tL.r, tL.b);
        float hR = max(tR.r, tR.b);
        float hD = max(tD.r, tD.b);
        float hU = max(tU.r, tU.b);
        vec2 wGrad = vec2(hR - hL, hU - hD);
        // Оптика прозрачной капли-линзы и «головастика» (как в «−34°»):
        // тёмная глубина преломления по нижней/боковой грани + тончайший хрустальный блик с противоположной стороны!
        float topGlint = pow(clamp(wGrad.y * 2.8 + wGrad.x * 2.0, 0.0, 1.0), 1.65);
        float botShadow = clamp(-wGrad.y * 2.9 - wGrad.x * 2.1, 0.0, 1.0);
        float rimRing = clamp(length(wGrad) * 1.8, 0.0, 1.0);

        vec3 V = normalize(vViewPos);
        vec3 N = normalize(vNormalView);
        float fresnel = pow(1.0 - abs(dot(N, V)), 3.0);

        // Кристально чистое автомобильное стекло
        vec3 col = mix(vec3(0.28, 0.35, 0.42), vec3(0.80, 0.86, 0.92), smoothstep(0.0, 1.0, vUv.y));
        float alpha = 0.022 + fresnel * 0.075;

        // Реальная освещённость стекла: солнце днём, мягкая цветная волна фонарей ночью (без пересвета!)
        float sunDirect = clamp(uGlare, 0.0, 1.0) * (1.0 - uNightFactor);
        float lampDirect = clamp(uLampLight, 0.0, 1.0);
        float dayAmbient = (1.0 - uNightFactor) * 0.44;
        float glassLight = clamp(dayAmbient + sunDirect * 0.65 + lampDirect * 0.85, 0.0, 1.10);
        float glareCone = exp(-pow(length((vUv - vec2(0.46, 0.64)) * vec2(1.35, 1.15)), 2.0) * 2.2) * (sunDirect + lampDirect * 0.85);

        // 1) Невесомый полупрозрачный влажный веер-дымка сразу за резинкой дворника (как на кадре 0:59 и 1:15 — 5..12% alpha, НИКОГДА не слепит!)
        float veilStrength = clamp(wiperVeil, 0.0, 1.0);
        float veilAlpha = veilStrength * (0.048 + glareCone * 0.075 + lampDirect * 0.055);
        vec3 veilCol = mix(vec3(0.56, 0.62, 0.70), mix(vec3(0.88, 0.86, 0.82), uLampColor, 0.55), clamp(lampDirect * 0.8 + glareCone * 0.4, 0.0, 0.85));
        col = mix(col, veilCol, clamp(veilAlpha * 3.0, 0.0, 0.45));
        alpha = max(alpha, clamp(veilAlpha, 0.0, 0.13));

        // 2) Прозрачные стеклянные капли-линзы (и осевшая роса, и бегущие головастики с тонкими сужающимися хвостиками!):
        // Само тело капли — максимально прозрачное тёмно-стеклянное преломление (БЕЗ белой молочности!), объём дают тёмный край + тонкий блик!
        float dropBody = smoothstep(0.06, 0.84, waterH);
        float headWeight = smoothstep(0.32, 0.76, waterH);
        float specLight = clamp(0.42 + glassLight * 0.72, 0.42, 1.15);

        vec3 glintTint = mix(vec3(0.84, 0.90, 0.96), mix(vec3(1.0, 0.96, 0.90), uLampColor, 0.78), clamp(lampDirect * 1.1, 0.0, 0.88));
        // Тёмное стеклянное преломление внутри капли + деликатный хрустальный блик только на самом верхнем крае
        vec3 waterCol = mix(vec3(0.05, 0.08, 0.12), glintTint, clamp(topGlint * 1.35 + rimRing * 0.12 * specLight, 0.0, 1.0));
        float waterAlpha = clamp(
          dropBody * (0.045 + headWeight * 0.075) + botShadow * (0.28 + headWeight * 0.14) + topGlint * (0.38 * specLight),
          0.0,
          0.52
        );
        col = mix(col, waterCol, clamp(botShadow * 0.85 + topGlint * 1.15 + dropBody * 0.30, 0.0, 0.90));
        alpha = clamp(alpha + waterAlpha, 0.0, 0.62);

        // Естественное освещение стекла ночью и днём (без пересвета под фонарями!)
        vec3 darkNightCol = vec3(0.26, 0.31, 0.38) + vec3(0.62, 0.68, 0.78) * topGlint + vec3(0.14, 0.16, 0.20) * veilStrength;
        vec3 lampTint = uLampColor * lampDirect * 0.58;
        vec3 dayTint = mix(vec3(0.68, 0.75, 0.84), vec3(1.02, 0.99, 0.94), clamp(sunDirect, 0.0, 1.0));
        vec3 finalLight = mix(dayTint, darkNightCol + lampTint, uNightFactor);
        col *= finalLight;
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), alpha);
      }
    `,
  });

  // === 3B. РЕАЛЬНАЯ 2D-ФИЗИЧЕСКАЯ СИМУЛЯЦИЯ КАПЕЛЬ И СТРУЕК НА БОКОВЫХ СТЁКЛАХ (1024×384, соотношение сторон ~1:1 с окном BMW!) ===
  const SW_W = 1024;
  const SW_H = 384;
  const swCanvas = document.createElement('canvas');
  swCanvas.width = SW_W;
  swCanvas.height = SW_H;
  const swCtx = swCanvas.getContext('2d')!;
  const swTex = new THREE.CanvasTexture(swCanvas);
  swTex.minFilter = THREE.LinearFilter;
  swTex.magFilter = THREE.LinearFilter;

  const swTrailCanvas = document.createElement('canvas');
  swTrailCanvas.width = SW_W;
  swTrailCanvas.height = SW_H;
  const swTrCtx = swTrailCanvas.getContext('2d')!;

  const sideWindowMat = createSideWindowMaterial(swTex, SW_W, SW_H);

  interface SideDrop {
    x: number;
    y: number;
    px: number;
    py: number;
    r: number;
    vx: number;
    vy: number;
    val: number;
    phase: number;
    mobility: number;
    weight: number; // 0..1: тяжёлые капли стекают вниз даже на стоянке, мелкие держатся росой!
  }
  const sideDrops: SideDrop[] = [];
  const spawnSideDrop = (randomPos: boolean): SideDrop => {
    const x = randomPos ? Math.random() * SW_W : Math.random() * SW_W * 0.85;
    const y = randomPos ? Math.random() * SW_H : Math.random() * SW_H * 0.88;
    const weight = Math.random();
    // 45% мелкая роса, 35% средние капли, 20% тяжёлые бегущие капли-ручейки
    const r =
      weight < 0.45
        ? 1.1 + Math.random() * 1.1
        : weight < 0.80
          ? 2.2 + Math.random() * 1.5
          : 3.6 + Math.random() * 1.8;
    return {
      x,
      y,
      px: x,
      py: y,
      r,
      vx: 0,
      vy: 0,
      val: 0.48 + Math.random() * 0.46,
      phase: Math.random() * Math.PI * 2,
      mobility: 0.45 + Math.random() * 1.2,
      weight,
    };
  };
  for (let i = 0; i < 440; i++) {
    sideDrops.push(spawnSideDrop(true));
  }

  function redrawSideWindowDrops(speedKmh: number, snowIntensity: number, snowSplash: number, dt: number) {
    // 1) Пополнение свежими капельками тающего снега (внутри тоннеля при snowIntensity=0 новые капли не появляются!)
    const sidePrecipGate = THREE.MathUtils.clamp(snowIntensity * 5.0, 0, 1);
    const spawnRate = ((22 + snowIntensity * 42 + speedKmh * 0.55) * sidePrecipGate + snowSplash * 150) * dt;
    const spawnN = Math.floor(spawnRate) + (Math.random() < spawnRate % 1 ? 1 : 0);
    for (let i = 0; i < spawnN && sideDrops.length < 480; i++) {
      sideDrops.push(spawnSideDrop(false));
    }

    // 2) Плавное испарение старых водных дорожек (с 60 км/ч ручейки длиннее и выраженнее по мере роста скорости!)
    const sideFlowExcess = Math.max(0, speedKmh - 58);
    const sideHighSpeed = Math.min(1.4, sideFlowExcess / 115);
    const speedNorm = Math.min(1, speedKmh / 160);
    const fadeAmt = THREE.MathUtils.lerp(0.055, 0.018, Math.min(1, sideHighSpeed));
    swTrCtx.fillStyle = `rgba(0, 0, 0, ${fadeAmt.toFixed(4)})`;
    swTrCtx.fillRect(0, 0, SW_W, SW_H);

    // 3) Настоящая физика капель на боковом стекле:
    //    - До 60 км/ч: тяжёлые и средние капли спокойно стекают вниз (+y) с едва заметным отклонением.
    //    - С 60 км/ч и выше: набегающий воздух всё сильнее срывает их назад (+x) и растягивает в длинные ручейки!
    const mildDriftWind = Math.max(0, Math.min(speedKmh, 58) - 22) * 0.28;
    const windForce = mildDriftWind + Math.pow(sideFlowExcess, 1.44) * 0.85;

    for (let i = sideDrops.length - 1; i >= 0; i--) {
      const d = sideDrops[i];
      d.px = d.x;
      d.py = d.y;

      // Порог срыва капли с места зависит от её размера (крупные стекают вниз даже на 0 км/ч!)
      const sizeFactor = Math.max(0.08, (d.r - 1.2) / 3.8);
      // Реалистичное «шагающее» движение капли по стеклу (то притормозит, то сорвётся и побежит!)
      const stickWave = Math.sin(simTime * (1.8 + d.mobility * 2.1) + d.phase);
      const stickSlip = stickWave > -0.25 ? 0.35 + 0.65 * Math.max(0, stickWave) : 0.08;

      // Гравитация вниз (+y): до 60 км/ч стекают вниз; выше 60 км/ч встречный поток выравнивает струйки горизонтально назад
      let targetVy = 0;
      if (d.r > 2.0) {
        const gravBase = (9.0 + sizeFactor * 30.0) * d.mobility * stickSlip;
        const aeroLift = Math.min(0.92, sideHighSpeed * 0.92);
        targetVy = gravBase * (1.0 - aeroLift) + Math.sin(d.phase) * 1.8;
      }

      // Встречный поток воздуха назад по стеклу (+x): активное растекание с 60 км/ч и прогрессивно сильнее с ростом скорости!
      let targetVx = 0;
      if (speedKmh >= 60) {
        const minDropR = THREE.MathUtils.lerp(2.1, 1.15, Math.min(1, sideHighSpeed));
        const moveThresh = d.r >= minDropR ? 1.0 : Math.max(0, (d.r - minDropR + 0.45) / 0.45);
        targetVx = windForce * (0.34 + sizeFactor * 1.25) * d.mobility * (0.50 + 0.50 * stickSlip) * moveThresh;
      } else if (speedKmh > 22 && d.r > 2.2) {
        targetVx = mildDriftWind * sizeFactor * d.mobility;
      } else if (d.r > 2.2) {
        targetVx = Math.sin(d.phase) * 1.2;
      }

      d.vx += (targetVx - d.vx) * Math.min(1, dt * 6.5);
      d.vy += (targetVy - d.vy) * Math.min(1, dt * 6.5);
      d.x += d.vx * dt;
      d.y += d.vy * dt;

      // Если капля скатилась за край стекла — перерождаем новую свежую каплю
      if (d.x > SW_W + 16 || d.y > SW_H + 16 || d.y < -16) {
        if (sideDrops.length <= 445) {
          const fresh = spawnSideDrop(false);
          if (speedKmh > 25 && Math.random() < 0.72) {
            fresh.x = Math.random() * SW_W * 0.25; // новые капли чаще залетают с переднего края окна!
            fresh.y = Math.random() * SW_H * 0.92;
          } else {
            fresh.x = Math.random() * SW_W;
            fresh.y = Math.random() * SW_H * 0.22; // на стоянке появляются сверху и стекают вниз!
          }
          fresh.px = fresh.x;
          fresh.py = fresh.y;
          sideDrops[i] = fresh;
        } else {
          sideDrops.splice(i, 1);
        }
        continue;
      }

      // Оставляем тонкий влажный след-струйку позади движущейся капли (в канале G!)
      const stepDist = Math.hypot(d.x - d.px, d.y - d.py);
      if (stepDist > 0.22 && (speedKmh >= 60 ? d.r > 1.35 : d.r > 1.85)) {
        const streakBoost = Math.min(1, sideHighSpeed);
        const streakIntensity = Math.round(d.val * (120 + streakBoost * 95));
        swTrCtx.strokeStyle = `rgba(0, ${streakIntensity}, 0, ${(0.30 + streakBoost * 0.42).toFixed(2)})`;
        // Чем выше скорость выше 60 км/ч, тем тоньше и длиннее натянутая ветром струйка!
        swTrCtx.lineWidth = Math.max(0.7, d.r * THREE.MathUtils.lerp(0.54, 0.26, streakBoost));
        swTrCtx.lineCap = 'round';
        swTrCtx.beginPath();
        swTrCtx.moveTo(d.px, d.py);
        swTrCtx.lineTo(d.x, d.y);
        swTrCtx.stroke();
      }
    }

    // 4) Собираем итоговую карту воды боковых окон (R = капли, G = влажные струйки)
    swCtx.globalCompositeOperation = 'source-over';
    swCtx.fillStyle = '#000000';
    swCtx.fillRect(0, 0, SW_W, SW_H);

    swCtx.globalCompositeOperation = 'lighter';
    swCtx.drawImage(swTrailCanvas, 0, 0);

    // Компенсация соотношения сторон бокового окна (~3.5:1) vs канваса (1024/384 = 2.67:1) -> rx *= 0.76 чтобы капли были идеально круглыми!
    const aspectFixX = 0.76;
    for (let i = 0; i < sideDrops.length; i++) {
      const d = sideDrops[i];
      const spd = Math.hypot(d.vx, d.vy);
      // Начиная с 60 км/ч и сильнее с ростом скорости капли вытягиваются вдоль потока!
      const stretch = 1.0 + Math.min(6.4, spd * 0.020 + sideHighSpeed * sideHighSpeed * (d.r > 1.5 ? 2.6 : 0.9));
      const ang = spd > 4.0 ? Math.atan2(d.vy, d.vx) : Math.PI * 0.5;

      const majorR = d.r * stretch;
      const minorR = d.r * Math.max(0.42, 1.0 / Math.pow(stretch, 0.42));

      swCtx.save();
      swCtx.translate(d.x, d.y);
      swCtx.scale(aspectFixX, 1.0);
      swCtx.rotate(ang);

      // Каплевидный/вытянутый мягкий профиль воды (головка толще, хвост плавно сходит на нет)
      const g = swCtx.createRadialGradient(majorR * 0.22, 0, 0.1, 0, 0, majorR);
      const rCol = Math.round(d.val * 245);
      g.addColorStop(0, `rgba(${rCol}, 0, 0, 0.95)`);
      g.addColorStop(0.58, `rgba(${Math.round(rCol * 0.65)}, 0, 0, 0.70)`);
      g.addColorStop(1, 'rgba(0, 0, 0, 0)');
      swCtx.fillStyle = g;
      swCtx.beginPath();
      swCtx.ellipse(0, 0, majorR, minorR, 0, 0, Math.PI * 2);
      swCtx.fill();
      swCtx.restore();
    }
    swCtx.globalCompositeOperation = 'source-over';
    swTex.needsUpdate = true;
  }

  // === 4. РЕАЛИСТИЧНЫЕ 3D-ДВОРНИКИ BMW M4 (СТРОГО СНАРУЖИ СТЕКЛА, ПРАВИЛЬНАЯ ДЛИНА — НЕ ТОРЧАТ НАД КРЫШЕЙ!) ===
  // Единые константы, синхронизированные 1:1 между 3D-щётками и реальным стиранием снега на текстуре!
  const WIPER_SPECS = [
    // Водительский (левый): крепление у левого края, взмах до 95° (параллельно левой стойке, останавливается ~6 см ниже крыши!)
    { uPivot: 0.08, vPivot: -0.02, rMinFrac: 0.14, rMaxFrac: 0.90, angMin: 0.05, angMax: 1.62 },
    // Пассажирский (правый): крепление по центру, взмах до 89° (останавливается чуть левее зеркала, ~7 см ниже крыши!)
    { uPivot: 0.49, vPivot: -0.02, rMinFrac: 0.14, rMaxFrac: 0.86, angMin: 0.05, angMax: 1.54 },
  ] as const;

  const wiperArmMat = new THREE.MeshStandardMaterial({ color: 0x0b0e12, roughness: 0.56, metalness: 0.35, envMapIntensity: 0.25 });
  const wiperRubberMat = new THREE.MeshStandardMaterial({ color: 0x15181e, roughness: 0.88, metalness: 0.04, envMapIntensity: 0.15 });
  const wiperPivots: THREE.Group[] = [];
  let wsAspectJs = 1.85;

  const rebuildWiperMeshes = (slantH: number) => {
    for (let i = 0; i < 2; i++) {
      let wp = wiperPivots[i];
      if (!wp) {
        wp = new THREE.Group();
        root.add(wp);
        wiperPivots.push(wp);
      } else {
        while (wp.children.length > 0) {
          const ch = wp.children[0];
          wp.remove(ch);
          if (ch instanceof THREE.Mesh) ch.geometry.dispose();
        }
      }
      const spec = WIPER_SPECS[i];
      const totalReach = slantH * spec.rMaxFrac;
      const rMin = slantH * spec.rMinFrac;
      const bladeLen = totalReach - rMin;
      const bladeCenterX = -(rMin + bladeLen * 0.5);

      // Поводок с реалистичным изгибом (J-крючок, как на референсе!) от основания к центру щётки
      const armBaseLen = Math.abs(bladeCenterX) * 0.72;
      const armBase = new THREE.Mesh(new THREE.BoxGeometry(armBaseLen, 0.0085, 0.007), wiperArmMat);
      armBase.position.set(-armBaseLen * 0.5, -0.012, 0.008);
      armBase.castShadow = true;
      wp.add(armBase);

      // Колено-переход к креплению в центре щётки
      const elbowLen = Math.hypot(Math.abs(bladeCenterX) - armBaseLen, 0.018);
      const elbow = new THREE.Mesh(new THREE.BoxGeometry(elbowLen, 0.0075, 0.0065), wiperArmMat);
      elbow.position.set(-(armBaseLen + Math.abs(bladeCenterX)) * 0.5, -0.003, 0.007);
      elbow.rotation.z = -Math.atan2(0.018, Math.max(0.02, Math.abs(bladeCenterX) - armBaseLen));
      wp.add(elbow);

      // Центральный крепёжный замок щётки
      const clip = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.012, 0.011), wiperArmMat);
      clip.position.set(bladeCenterX, 0.004, 0.007);
      wp.add(clip);

      // Тонкий аэродинамический профиль щётки точно по рабочему отрезку [rMin .. totalReach]
      const spoiler = new THREE.Mesh(new THREE.BoxGeometry(bladeLen, 0.010, 0.0065), wiperArmMat);
      spoiler.position.set(bladeCenterX, 0.006, 0.004);
      spoiler.castShadow = true;
      wp.add(spoiler);

      // Резиновое лезвие, скользящее по стеклу
      const rubber = new THREE.Mesh(new THREE.BoxGeometry(bladeLen, 0.006, 0.007), wiperRubberMat);
      rubber.position.set(bladeCenterX, 0.005, -0.001);
      wp.add(rubber);
    }
  };
  rebuildWiperMeshes(0.70);

  // === 5. МОЩНЫЙ КОНТРАСТНЫЙ БЛИЖНИЙ СВЕТ С ДИНАМИЧЕСКИМИ ТЕНЯМИ + ШИРОКИЕ ПТФ BMW M4 ===
  // Отдельная группа на carRoot — работает и в салоне, и от 3-го лица, и с капота!
  const headlightsRoot = new THREE.Group();
  headlightsRoot.name = 'bmw_headlights_root';

  // Главный тенеобразующий прожектор ближнего света (строго перед бампером z=2.50 -> ноль самозатенения кузова BMW!)
  // Работает ТОЛЬКО в сумерках и ночью; на рассвете, днём и на закате полностью выключен!
  const headlightShadowSpot = new THREE.SpotLight(0xfff5e2, 0, 92, Math.PI * 0.37, 0.60, 1.20);
  headlightShadowSpot.position.set(0.0, 0.72, 2.50);
  const headlightShadowTarget = new THREE.Object3D();
  headlightShadowTarget.position.set(0.0, -0.34, 24.0);
  headlightsRoot.add(headlightShadowTarget);
  headlightShadowSpot.target = headlightShadowTarget;
  headlightShadowSpot.visible = false;
  headlightShadowSpot.castShadow = false;
  headlightShadowSpot.shadow.mapSize.set(1536, 1536);
  headlightShadowSpot.shadow.camera.near = 0.55;
  headlightShadowSpot.shadow.camera.far = 82;
  headlightShadowSpot.shadow.focus = 0.92;
  headlightShadowSpot.shadow.bias = -0.0004;
  headlightShadowSpot.shadow.normalBias = 0.04;
  headlightsRoot.add(headlightShadowSpot);

  const headlights: THREE.SpotLight[] = [];
  for (const sx of [-0.68, 0.68]) {
    // Мягкая боковая досветка от левой и правой фары (формирует ширину светового конуса, не вымывая контраст теней!)
    const spot = new THREE.SpotLight(0xfff4e0, 0, 85, Math.PI * 0.34, 0.72, 1.24);
    spot.position.set(sx, 0.70, 2.24);
    spot.visible = false;
    const target = new THREE.Object3D();
    target.position.set(sx * 0.65, -0.32, 23);
    headlightsRoot.add(target);
    spot.target = target;
    headlightsRoot.add(spot);
    headlights.push(spot);
  }
  // Широкий ближний залив ПТФ перед капотом и по обочинам (мягко подсвечивает сугробы у самых колёс)
  const fogFillLight = new THREE.SpotLight(0xfff0d4, 0, 34, Math.PI * 0.48, 0.92, 1.42);
  fogFillLight.position.set(0.0, 0.48, 2.26);
  fogFillLight.visible = false;
  const fogFillTarget = new THREE.Object3D();
  fogFillTarget.position.set(0.0, -0.45, 11.5);
  headlightsRoot.add(fogFillTarget);
  fogFillLight.target = fogFillTarget;
  headlightsRoot.add(fogFillLight);

  // === 6. РЕАЛЬНАЯ СИМУЛЯЦИЯ СНЕЖИНОК, НАЛИПАНИЯ И ЖИВОЙ ОЧИСТКИ ДВОРНИКАМИ (1024×512) ===
  interface WaterDrop {
    x: number;
    y: number;
    px: number;
    py: number;
    r: number;
    val: number;
    vx: number;
    vy: number;
    phase: number;
    mobility: number;
    trail: Array<{ x: number; y: number }>;
  }
  const waterDrops: WaterDrop[] = [];

  // Персистентный слой снежинок и зимнего инея (канал R) — реально накапливается и реально стирается щёткой!
  const snowCanvas = document.createElement('canvas');
  snowCanvas.width = WS_W;
  snowCanvas.height = WS_H;
  const snCtx = snowCanvas.getContext('2d')!;

  // Слой временных разводов от резинки дворника (канал G)
  const streakCanvas = document.createElement('canvas');
  streakCanvas.width = WS_W;
  streakCanvas.height = WS_H;
  const stCtx = streakCanvas.getContext('2d')!;

  // Слой тонких водных струек вверх (канал B)
  const trailCanvas = document.createElement('canvas');
  trailCanvas.width = WS_W;
  trailCanvas.height = WS_H;
  const trCtx = trailCanvas.getContext('2d')!;

  // Чистый буфер канала B для отрисовки «головастиков» через source-over (без паразитного сложения яркости на стыках сегментов!)
  const dropLayerCanvas = document.createElement('canvas');
  dropLayerCanvas.width = WS_W;
  dropLayerCanvas.height = WS_H;
  const dlCtx = dropLayerCanvas.getContext('2d')!;

  // Рисует гладкую полупрозрачную каплю-линзу тающего снега в канал R (округлая выпуклая линза, НЕ белая клякса!)
  const paintSnowflake = (x: number, y: number, r: number, alpha: number) => {
    // Компенсация соотношения сторон канваса (1024×512) vs лобового (aspect ~1.85): rx чуть уже ry -> идеально круглые капли!
    const rx = r * 0.94;
    const ry = r;
    snCtx.save();
    snCtx.translate(x, y);
    snCtx.scale(rx / ry, 1);
    const g = snCtx.createRadialGradient(0, 0, 0.08, 0, 0, ry);
    g.addColorStop(0, `rgba(255, 0, 0, ${alpha.toFixed(2)})`);
    g.addColorStop(0.66, `rgba(235, 0, 0, ${(alpha * 0.76).toFixed(2)})`);
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    snCtx.fillStyle = g;
    snCtx.beginPath();
    snCtx.arc(0, 0, ry, 0, Math.PI * 2);
    snCtx.fill();
    snCtx.restore();
  };

  // Начальная деликатная роса прозрачных капелек-линз на лобовом + аккуратная верхняя полоса вне зоны щёток (как на 0:03, 0:15, 1:11!)
  for (let i = 0; i < 160; i++) {
    const x = Math.random() * WS_W;
    const y = Math.random() * WS_H;
    const isBig = Math.random() < 0.25;
    const r = isBig ? 2.2 + Math.random() * 1.4 : 1.2 + Math.random() * 1.1;
    const a = isBig ? 0.78 + Math.random() * 0.20 : 0.52 + Math.random() * 0.34;
    paintSnowflake(x, y, r, a);
  }
  // Верхняя неочищаемая роса из мелких прозрачных капелек (после 1-го взмаха сразу остаётся естественная дуга, без оранжевых пятен!)
  for (let i = 0; i < 420; i++) {
    const x = Math.random() * WS_W;
    const y = Math.pow(Math.random(), 1.9) * WS_H * 0.32;
    const r = 1.0 + Math.random() * 1.65;
    const a = 0.55 + Math.random() * 0.38;
    paintSnowflake(x, y, r, a);
  }

  for (let i = 0; i < 34; i++) {
    const x = Math.random() * WS_W;
    const y = Math.random() * WS_H;
    waterDrops.push({
      x,
      y,
      px: x,
      py: y,
      r: 2.1 + Math.random() * 1.55,
      val: 0.78 + Math.random() * 0.22,
      vx: 0,
      vy: 0,
      phase: Math.random() * Math.PI * 2,
      mobility: 0.58 + Math.random() * 1.02,
      trail: [{ x, y }],
    });
  }

  // Прерывистый (интервальный) режим дворников как в референсе «−34°»:
  // 1.22 с чёткий взмах вверх-вниз (1:1 с /audio/wiper.mp3) + 3.45 с спокойная пауза в припаркованном положении!
  // При влёте в сугроб (snowSplash > 0.25) дворники мгновенно делают внеочередной взмах!
  const WIPER_ACTIVE_SEC = 1.22;
  const WIPER_PAUSE_SEC = 3.45;
  const WIPER_CYCLE_SEC = WIPER_ACTIVE_SEC + WIPER_PAUSE_SEC;
  let wiperTimer = 0;
  let wiperCycleTriggered = false;
  let frameCounter = 0;
  let mirrorTick = 0;
  let prevAngles: [number, number] = [WIPER_SPECS[0].angMin, WIPER_SPECS[1].angMin];
  let simTime = 0;

  /** Переводит полярную точку щётки (pivot + r, angle) в точные пиксели 2D-канваса лобового */
  const wiperToCanvas = (specIdx: number, rFrac: number, angleRad: number): [number, number] => {
    const sp = WIPER_SPECS[specIdx];
    const u = sp.uPivot + (Math.cos(angleRad) * rFrac) / wsAspectJs;
    const v = sp.vPivot + Math.sin(angleRad) * rFrac;
    return [u * WS_W, (1 - v) * WS_H];
  };

  /** Реально стирает сектор снежинок, капель и струек строго по траектории движения 3D-дворника! */
  const wipeSectorOnCanvases = (specIdx: number, a0: number, a1: number) => {
    const sp = WIPER_SPECS[specIdx];
    const lo = Math.min(a0, a1) - 0.025;
    const hi = Math.max(a0, a1) + 0.025;
    const steps = Math.max(4, Math.ceil((hi - lo) / 0.04));

    const buildSectorPath = (ctx: CanvasRenderingContext2D, rIn: number, rOut: number) => {
      ctx.beginPath();
      for (let s = 0; s <= steps; s++) {
        const a = lo + ((hi - lo) * s) / steps;
        const [x, y] = wiperToCanvas(specIdx, rOut, a);
        if (s === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      for (let s = steps; s >= 0; s--) {
        const a = lo + ((hi - lo) * s) / steps;
        const [x, y] = wiperToCanvas(specIdx, rIn, a);
        ctx.lineTo(x, y);
      }
      ctx.closePath();
    };

    // 1) МГНОВЕННОЕ И ЧИСТОЕ ФИЗИЧЕСКОЕ СТИРАНИЕ ОСЕВШИХ СНЕЖИНОК ПО ХОДУ ЩЁТКИ!
    snCtx.save();
    snCtx.globalCompositeOperation = 'destination-out';
    snCtx.fillStyle = 'rgba(0, 0, 0, 0.99)';
    buildSectorPath(snCtx, sp.rMinFrac, sp.rMaxFrac);
    snCtx.fill();
    snCtx.restore();

    // 2) МГНОВЕННОЕ СТИРАНИЕ ВОДНЫХ СТРУЕК НА СТЕКЛЕ!
    trCtx.save();
    trCtx.globalCompositeOperation = 'destination-out';
    trCtx.fillStyle = 'rgba(0, 0, 0, 0.98)';
    buildSectorPath(trCtx, sp.rMinFrac, sp.rMaxFrac);
    trCtx.fill();
    trCtx.restore();

    // 3) Стираем все подвижные микро-капли воды, попавшие под лезвие щётки!
    for (let i = waterDrops.length - 1; i >= 0; i--) {
      const d = waterDrops[i];
      const du = (d.x / WS_W - sp.uPivot) * wsAspectJs;
      const dv = (1 - d.y / WS_H) - sp.vPivot;
      const r = Math.hypot(du, dv);
      if (r >= sp.rMinFrac && r <= sp.rMaxFrac) {
        const ang = Math.atan2(dv, du);
        if (ang >= lo && ang <= hi) {
          waterDrops.splice(i, 1);
        }
      }
    }

    // 4) Аккуратная мелкая роса прозрачных капелек вдоль самого внешнего края взмаха щётки (формирует чёткую живую дугу!)
    if (Math.random() < 0.65) {
      const [tipX, tipY] = wiperToCanvas(specIdx, sp.rMaxFrac + 0.006 + Math.random() * 0.020, a1);
      paintSnowflake(
        tipX + (Math.random() - 0.5) * 6,
        tipY + (Math.random() - 0.5) * 5,
        1.1 + Math.random() * 1.3,
        0.52 + Math.random() * 0.34,
      );
    }

    // 5) МЯГКИЙ ПОЛУПРОЗРАЧНЫЙ ВЛАЖНЫЙ ВЕЕР-ДЫМКА ЗА РЕЗИНКОЙ (как на кадре 0:59 и 1:15 — БЕЗ ярких линий-рельс, испаряется за ~1 с!)
    //    Сначала обновляем сектор мягкой полупрозрачной влаги (globalCompositeOperation = 'source-over' НЕ накапливает муть выше 0.45!)
    stCtx.save();
    stCtx.globalCompositeOperation = 'source-over';
    stCtx.fillStyle = 'rgba(0, 125, 0, 0.38)';
    buildSectorPath(stCtx, sp.rMinFrac, sp.rMaxFrac);
    stCtx.fill();
    stCtx.restore();

    // Поверх влажного веера — 13 сверхмягких, еле заметных концентрических микро-дуг (чисто текстура резинки, НЕ яркие полосы!)
    const arcSteps = Math.max(4, Math.ceil(Math.abs(a1 - a0) / 0.045));
    for (let k = 0; k < 13; k++) {
      const rf = sp.rMinFrac + ((k + 0.5) / 13) * (sp.rMaxFrac - sp.rMinFrac);
      const isAlt = k % 3 === 1;
      stCtx.strokeStyle = isAlt ? 'rgba(0, 195, 0, 0.22)' : 'rgba(0, 155, 0, 0.13)';
      stCtx.lineWidth = isAlt ? 2.2 : 1.4;
      stCtx.beginPath();
      for (let s = 0; s <= arcSteps; s++) {
        const ang = a0 + ((a1 - a0) * s) / arcSteps;
        const [rx, ry] = wiperToCanvas(specIdx, rf, ang);
        if (s === 0) stCtx.moveTo(rx, ry);
        else stCtx.lineTo(rx, ry);
      }
      stCtx.stroke();
    }
  };

  function redrawWindshieldDrops(
    angles: [number, number],
    snowIntensity: number,
    snowSplash: number,
    speedKmh: number,
    slipAngleDeg: number,
    dt: number,
    blizzardGust = 0,
  ) {
    simTime += dt;

    // Порог аэродинамического растекания: уверенный старт РОВНО с 60 км/ч (уже на 62–70 км/ч хорошо видно!), и всё сильнее к 100–180+ км/ч!
    const speedAbove60 = Math.max(0, speedKmh - 58);
    const flowOn = THREE.MathUtils.smoothstep(speedKmh, 56, 63); // 0 до 56 км/ч, 0.5 на ~60 км/ч, 1.0 уже на 63 км/ч!
    const highBoost = THREE.MathUtils.clamp(speedAbove60 / 90, 0, 1.55); // растёт от 60 до ~200 км/ч
    const highBoost01 = Math.min(1, highBoost);
    const speedNorm = Math.min(1, speedKmh / 160);

    // Физический угол набегающего потока в заносе: при скольжении корпуса вправо (+slip) ветер бьёт справа и сдувает капли влево (-x) и наоборот!
    const driftFlowRad = THREE.MathUtils.clamp(
      THREE.MathUtils.degToRad(slipAngleDeg) * 1.25 * Math.min(1, speedKmh / 45),
      -1.08,
      1.08,
    );
    const windDirX = -Math.sin(driftFlowRad);
    const windDirY = -Math.cos(driftFlowRad);

    // A) Накопление осевших капель-линз: на стоянке и до 58 км/ч капли НЕ исчезают — реально копятся без дворников!
    //    С 60 км/ч центральная зона постепенно срывается потоком воздуха, а верхняя роса вне щёток сохраняется!
    if (flowOn > 0.05) {
      snCtx.save();
      snCtx.globalCompositeOperation = 'destination-out';
      const snowMeltRate = flowOn * (0.005 + highBoost01 * 0.015);
      snCtx.fillStyle = `rgba(0, 0, 0, ${Math.min(0.026, snowMeltRate).toFixed(4)})`;
      snCtx.fillRect(0, WS_H * 0.25, WS_W, WS_H * 0.75);
      snCtx.restore();
    }

    // Оседание тающих снежинок в виде объёмных прозрачных капель-линз (как на 0:03, 0:15, 0:47, 1:07!)
    // На скорости >= 60 км/ч одновременно бежит ~32..48 изящных «головастиков» с короткими сужающимися хвостиками!
    const maxDrops = Math.round(28 + flowOn * 12 + highBoost01 * 12);
    const wsPrecipGate = THREE.MathUtils.clamp(snowIntensity * 5.0, 0, 1);
    const flakeRate = ((24 + snowIntensity * 68 + blizzardGust * 65 + speedKmh * 0.35) * wsPrecipGate + snowSplash * 280) * dt;
    const flakeCount = Math.floor(flakeRate) + (Math.random() < flakeRate % 1 ? 1 : 0);
    for (let i = 0; i < flakeCount; i++) {
      const x = Math.random() * WS_W;
      const y = Math.random() < 0.24 ? Math.random() * WS_H * 0.24 : Math.random() * WS_H;
      const isSplash = snowSplash > 0.15 && Math.random() < 0.55;
      const isBig = Math.random() < 0.28;
      const r = isSplash
        ? 2.4 + Math.random() * 2.0
        : isBig
          ? 2.1 + Math.random() * 1.4
          : 1.15 + Math.random() * 1.05;
      const a = isSplash
        ? 0.80 + Math.random() * 0.18
        : isBig
          ? 0.72 + Math.random() * 0.24
          : 0.50 + Math.random() * 0.32;
      // До 60 км/ч оседают прозрачными каплями-линзами; с 60 км/ч часть сразу становится бегущими «головастиками»!
      const instantFlowChance = flowOn * (0.42 + highBoost01 * 0.32);
      if (Math.random() > instantFlowChance * 0.75) {
        paintSnowflake(x, y, r, a);
      }

      if (flowOn > 0.2 && waterDrops.length < maxDrops && Math.random() < instantFlowChance) {
        const initSpd = 64 + speedAbove60 * 2.0;
        const dropR = 2.15 + Math.random() * (1.45 + highBoost01 * 0.30);
        waterDrops.push({
          x,
          y,
          px: x,
          py: y,
          r: dropR,
          val: 0.80 + Math.random() * 0.20,
          vx: windDirX * initSpd,
          vy: windDirY * initSpd,
          phase: Math.random() * Math.PI * 2,
          mobility: 0.65 + Math.random() * 0.85,
          trail: [{ x, y }],
        });
      }
    }

    // Спавн живых подвижных капель-«головастиков» (уверенный старт с 60 км/ч, в основном из нижней/средней части стекла!)
    const dropRate = (8 + snowIntensity * 16 + blizzardGust * 12 + flowOn * 24 + speedAbove60 * 0.36 + snowSplash * 75) * dt;
    const dropCount = Math.floor(dropRate) + (Math.random() < dropRate % 1 ? 1 : 0);
    for (let i = 0; i < dropCount && waterDrops.length < maxDrops; i++) {
      const x = Math.random() * WS_W;
      const y = flowOn > 0.2 && Math.random() < 0.78
        ? WS_H * (0.42 + Math.random() * 0.55)
        : Math.random() * WS_H;
      const dropR = 2.1 + Math.random() * (1.65 + highBoost01 * 0.25);
      waterDrops.push({
        x,
        y,
        px: x,
        py: y,
        r: dropR,
        val: 0.78 + Math.random() * 0.22,
        vx: 0,
        vy: 0,
        phase: Math.random() * Math.PI * 2,
        mobility: 0.62 + Math.random() * 0.92,
        trail: [{ x, y }],
      });
    }

    // Быстрое естественное испарение влажного веера дворников (~1.0–1.2 с, как на 0:59 -> 1:00!)
    stCtx.fillStyle = `rgba(0, 0, 0, ${Math.min(0.11, 0.056 + speedNorm * 0.032).toFixed(4)})`;
    stCtx.fillRect(0, 0, WS_W, WS_H);

    // Быстрое высыхание едва заметного остаточного следа влаги позади кончика хвоста (~0.35 с)
    const trailFade = flowOn > 0.1
      ? THREE.MathUtils.lerp(0.24, 0.14, highBoost01)
      : 0.24;
    trCtx.fillStyle = `rgba(0, 0, 0, ${trailFade.toFixed(4)})`;
    trCtx.fillRect(0, 0, WS_W, WS_H);

    // B) Реальная очистка стекла обеими 3D-щётками строго по их текущему движению!
    for (let i = 0; i < 2; i++) {
      if (Math.abs(angles[i] - prevAngles[i]) > 0.004) {
        wipeSectorOnCanvases(i, prevAngles[i], angles[i]);
      }
      prevAngles[i] = angles[i];
    }

    // C) Честная аэродинамика капель-«головастиков» (как на 0:15, 0:47, 1:07):
    //    - 0..35 км/ч: крупные капли спокойно ползут ВНИЗ под тяжестью, оставляя короткий хвостик.
    //    - 35..57 км/ч: держатся на месте.
    //    - С 60 км/ч и выше: уверенно бегут вверх с естественным веером к стойкам и живым изгибом по дуге в заносах!
    const upForceBase = flowOn * (88.0 + Math.pow(speedAbove60, 1.26) * 2.25);
    // Компактная, натуральная длина хвоста головастика (~18–26 px на 60 км/ч, ~28–44 px на 90 км/ч, ~44–62 px на 140+ км/ч!)
    const maxTailPxBase = flowOn > 0.15
      ? THREE.MathUtils.lerp(22, 54, highBoost01)
      : 12;

    for (let i = waterDrops.length - 1; i >= 0; i--) {
      const d = waterDrops[i];
      d.px = d.x;
      d.py = d.y;

      const sizeFactor = Math.max(0.35, (d.r - 1.5) / 2.2);
      const speedVar = 0.80 + 0.20 * Math.sin(simTime * 1.4 + d.phase);

      let targetVx = 0;
      let targetVy = 0;

      const minFlowDropR = THREE.MathUtils.lerp(2.1, 1.75, highBoost01);
      if (flowOn > 0.15 && d.r >= minFlowDropR) {
        const flowSpd = upForceBase * (0.55 + sizeFactor * 0.85) * d.mobility * speedVar;
        // Естественное расхождение от центра лобового веером к левой и правой стойкам (как на 0:15 и 1:07!)
        const edgeFan = (d.x / WS_W - 0.5) * (58 + speedAbove60 * 1.35) * (0.6 + sizeFactor * 0.6) * flowOn;
        targetVx = flowSpd * windDirX + edgeFan;
        targetVy = flowSpd * windDirY;
      } else if (speedKmh < 38 && d.r > 2.4) {
        const stickWave = Math.sin(simTime * (1.8 + d.mobility * 1.6) + d.phase);
        const stickSlip = stickWave > -0.2 ? 0.35 + 0.65 * Math.max(0, stickWave) : 0.08;
        const gravScale = 1.0 - Math.min(1, speedKmh / 38);
        targetVy = (14.0 + sizeFactor * 22.0) * gravScale * d.mobility * stickSlip;
        targetVx = 0;
      }

      d.vy += (targetVy - d.vy) * Math.min(1, dt * 8.5);
      d.vx += (targetVx - d.vx) * Math.min(1, dt * 8.5);
      d.x += d.vx * dt;
      d.y += d.vy * dt;

      if (d.y < -20 || d.y > WS_H + 20 || d.x < -20 || d.x > WS_W + 20) {
        waterDrops.splice(i, 1);
        continue;
      }

      const moveDist = Math.hypot(d.x - d.px, d.y - d.py);
      // Обновляем реальную траекторию хвоста головастика (строго компактный и плавный!)
      if (moveDist > 0.45) {
        const lastPt = d.trail[d.trail.length - 1];
        if (!lastPt || Math.hypot(d.x - lastPt.x, d.y - lastPt.y) >= 1.8) {
          d.trail.push({ x: d.x, y: d.y });
        } else {
          lastPt.x = d.x;
          lastPt.y = d.y;
        }
        const maxTailPx = maxTailPxBase * (0.68 + sizeFactor * 0.52);
        let accLen = 0;
        let cutIdx = 0;
        for (let k = d.trail.length - 1; k > 0; k--) {
          accLen += Math.hypot(d.trail[k].x - d.trail[k - 1].x, d.trail[k].y - d.trail[k - 1].y);
          if (accLen > maxTailPx) {
            cutIdx = k - 1;
            break;
          }
        }
        if (cutIdx > 0) d.trail.splice(0, cutIdx);
        if (d.trail.length > 22) d.trail.splice(0, d.trail.length - 22);
      } else if (d.trail.length > 1) {
        d.trail.shift();
      }

      // Сверхтонкий остаточный влажный след на trailCanvas (почти невидимый, быстро высыхает)
      if (moveDist > 0.45 && (flowOn > 0.15 ? d.r >= minFlowDropR : d.r > 2.4)) {
        const bStrength = Math.round(d.val * (78 + highBoost01 * 32));
        trCtx.strokeStyle = `rgba(0, 0, ${bStrength}, 0.24)`;
        trCtx.lineWidth = Math.max(0.7, d.r * 0.18);
        trCtx.lineCap = 'round';
        trCtx.beginPath();
        trCtx.moveTo(d.px, d.py);
        trCtx.lineTo(d.x, d.y);
        trCtx.stroke();
      }
    }

    // D) Собираем 3 независимых канала:
    //    сначала в чистом dropLayerCanvas (через source-over, БЕЗ сложения сегментов!) рисуем идеальных головастиков (канал B),
    //    а затем объединяем R + G + B в wsCanvas!
    dlCtx.globalCompositeOperation = 'source-over';
    dlCtx.clearRect(0, 0, WS_W, WS_H);
    dlCtx.drawImage(trailCanvas, 0, 0);
    dlCtx.lineCap = 'round';

    for (let i = 0; i < waterDrops.length; i++) {
      const d = waterDrops[i];
      const speedPx = Math.hypot(d.vx, d.vy);
      const bCol = Math.round(d.val * 245);

      // 1) Изящный сужающийся хвостик «головастика» (у шеи ~0.58*r, быстро сходит на тончайший кончик ~0.10*r!)
      const tr = d.trail;
      const segs = tr.length - 1;
      if (segs >= 1) {
        for (let s = 0; s < segs; s++) {
          const p0 = tr[s];
          const p1 = tr[s + 1];
          // t = 0 у кончика хвоста, t = 1 у шеи головки
          const t = (s + 0.5) / segs;
          const taper = Math.pow(t, 1.75);
          const w = Math.max(0.65, d.r * (0.12 + taper * 0.62));
          const bTail = Math.round(bCol * (0.18 + taper * 0.52));
          dlCtx.strokeStyle = `rgba(0, 0, ${bTail}, ${(0.22 + taper * 0.62).toFixed(2)})`;
          dlCtx.lineWidth = w;
          dlCtx.beginPath();
          dlCtx.moveTo(p0.x, p0.y);
          dlCtx.lineTo(p1.x, p1.y);
          dlCtx.stroke();
        }
      }

      // 2) Аккуратная выпуклая стеклянная головка «головастика» (вытянута каплевидно на 1.1..1.45× по вектору движения!)
      const stretch = 1.0 + Math.min(0.48, speedPx * 0.0018 + flowOn * 0.12 + highBoost01 * 0.18);
      const angle = speedPx > 3.5 ? Math.atan2(d.vy, d.vx) - Math.PI * 0.5 : 0;
      const rx = d.r * Math.max(0.80, 0.96 / Math.sqrt(stretch));
      const ry = d.r * stretch;

      dlCtx.save();
      dlCtx.translate(d.x, d.y);
      dlCtx.rotate(angle);
      dlCtx.scale(rx / ry, 1);
      const grad = dlCtx.createRadialGradient(0, 0, 0.10, 0, 0, ry);
      grad.addColorStop(0, `rgba(0, 0, ${bCol}, 0.98)`);
      grad.addColorStop(0.64, `rgba(0, 0, ${Math.round(bCol * 0.72)}, 0.82)`);
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      dlCtx.fillStyle = grad;
      dlCtx.beginPath();
      dlCtx.arc(0, 0, ry, 0, Math.PI * 2);
      dlCtx.fill();
      dlCtx.restore();
    }

    wsCtx.globalCompositeOperation = 'source-over';
    wsCtx.fillStyle = '#000000';
    wsCtx.fillRect(0, 0, WS_W, WS_H);

    wsCtx.globalCompositeOperation = 'lighter';
    wsCtx.drawImage(snowCanvas, 0, 0);
    wsCtx.drawImage(streakCanvas, 0, 0);
    wsCtx.drawImage(dropLayerCanvas, 0, 0);
    wsCtx.globalCompositeOperation = 'source-over';
    wsTex.needsUpdate = true;
  }

  /** Вычисляет плавные углы обеих щёток из нормализованного прогресса взмаха t ∈ [0..1] (0->пик->0) */
  const evalWiperAngles = (sweepNorm: number): [number, number] => {
    const a0 = WIPER_SPECS[0].angMin + sweepNorm * (WIPER_SPECS[0].angMax - WIPER_SPECS[0].angMin);
    const a1 = WIPER_SPECS[1].angMin + sweepNorm * (WIPER_SPECS[1].angMax - WIPER_SPECS[1].angMin);
    return [a0, a1];
  };

  return {
    root,
    headlightsRoot,
    materials: {
      windshieldMat,
      sideWindowMat,
      mirrorLeftMat,
      mirrorRightMat,
      mirrorCenterMat,
      clusterMat,
      navMat,
    },
    setLights(on: boolean) {
      headlightShadowSpot.visible = on;
      if (!on) headlightShadowSpot.castShadow = false;
      for (const l of headlights) l.visible = on;
      fogFillLight.visible = on;
    },
    setWiperPhaseForTest(phaseRad: number) {
      // phaseRad ∈ [0..2π]: 0 = парковка, π = верхняя точка взмаха (1:1 синхронно со стиранием снежинок!)
      const sweepNorm = (1 - Math.cos(phaseRad)) * 0.5;
      const angles = evalWiperAngles(sweepNorm);
      wiperPivots[0].rotation.z = -angles[0];
      wiperPivots[1].rotation.z = -angles[1];
      redrawWindshieldDrops(angles, 0.78, 0, 65, 0, 0.04);
    },
    alignWithBmwGeometry({
      windshieldBox,
      windshieldTiltX,
      windshieldSlantH,
      wiperPivotLeft,
      wiperPivotRight,
      leftMirrorCenter,
      rightMirrorCenter,
      centerMirrorBottom,
    }) {
      // Перестраиваем полноразмерные 3D-дворники строго под наклонную высоту родного лобового BMW M4!
      const wSpan = Math.max(0.1, windshieldBox.max.x - windshieldBox.min.x);
      wsAspectJs = wSpan / Math.max(0.1, windshieldSlantH);
      windshieldMat.uniforms.uWsAspect.value = wsAspectJs;

      rebuildWiperMeshes(windshieldSlantH);
      wiperPivots[0].position.copy(wiperPivotLeft);
      wiperPivots[1].position.copy(wiperPivotRight);
      for (const wp of wiperPivots) {
        wp.rotation.x = -windshieldTiltX;
      }

      camLeft.position.set(leftMirrorCenter.x + 0.08, leftMirrorCenter.y, leftMirrorCenter.z - 0.08);
      camRight.position.set(rightMirrorCenter.x - 0.08, rightMirrorCenter.y, rightMirrorCenter.z - 0.08);
      freshenerPivot.position.set(centerMirrorBottom.x, centerMirrorBottom.y, centerMirrorBottom.z + 0.005);
    },
    renderMirrors(renderer, scene, bmwModelHolder) {
      const prevCockpitVis = root.visible;
      const prevCarVis = bmwModelHolder.visible;
      const prevRT = renderer.getRenderTarget();
      const prevShadowAuto = renderer.shadowMap.autoUpdate;

      renderer.shadowMap.autoUpdate = false;
      root.visible = false;
      bmwModelHolder.visible = false;

      camLeft.updateMatrixWorld();
      camRight.updateMatrixWorld();
      camCenter.updateMatrixWorld();

      mirrorTick++;
      if (mirrorTick % 2 === 0) {
        renderer.setRenderTarget(rtLeft);
        renderer.render(scene, camLeft);
        renderer.setRenderTarget(rtCenter);
        renderer.render(scene, camCenter);
      } else {
        renderer.setRenderTarget(rtRight);
        renderer.render(scene, camRight);
        renderer.setRenderTarget(rtCenter);
        renderer.render(scene, camCenter);
      }

      renderer.setRenderTarget(prevRT);
      renderer.shadowMap.autoUpdate = prevShadowAuto;
      root.visible = prevCockpitVis;
      bmwModelHolder.visible = prevCarVis;
    },
    update(state: CockpitUpdateState) {
      // Интервальный режим дворников как в «−34°»: чёткий взмах 1.22 с + пауза 3.45 с внизу (+ мгновенный взмах при залпе снега из сугроба!)
      let sweepNorm = 0;
      if (state.wipersOn && state.snowSplash > 0.26 && wiperTimer >= WIPER_ACTIVE_SEC + 0.35) {
        wiperTimer = 0;
        wiperCycleTriggered = false;
      }
      if (state.wipersOn || wiperTimer > 0.005) {
        if (!wiperCycleTriggered && wiperTimer < WIPER_ACTIVE_SEC) {
          wiperCycleTriggered = true;
          if (state.wipersOn) state.onWiperSweep?.();
        }
        wiperTimer += state.dt;
        if (wiperTimer < WIPER_ACTIVE_SEC) {
          const p = (wiperTimer / WIPER_ACTIVE_SEC) * Math.PI * 2;
          sweepNorm = (1 - Math.cos(p)) * 0.5;
        } else if (!state.wipersOn) {
          wiperTimer = 0;
          wiperCycleTriggered = false;
          sweepNorm = 0;
        } else if (wiperTimer >= WIPER_CYCLE_SEC) {
          wiperTimer -= WIPER_CYCLE_SEC;
          wiperCycleTriggered = false;
          sweepNorm = 0;
        }
      }
      const wiperAngles = evalWiperAngles(sweepNorm);
      wiperPivots[0].rotation.z = -wiperAngles[0];
      wiperPivots[1].rotation.z = -wiperAngles[1];

      const latTarget = THREE.MathUtils.clamp((state.latG ?? 0) * 0.55 + state.steerAngle * 0.14, -0.55, 0.55);
      const longTarget = THREE.MathUtils.clamp((state.longG ?? 0) * 0.35, -0.35, 0.35);
      freshRollVel += ((latTarget - freshRoll) * 28 - freshRollVel * 3.8) * state.dt;
      freshRoll += freshRollVel * state.dt;
      freshPitchVel += ((longTarget - freshPitch) * 28 - freshPitchVel * 4.2) * state.dt;
      freshPitch += freshPitchVel * state.dt;
      freshenerPivot.rotation.z = freshRoll;
      freshenerPivot.rotation.x = freshPitch;

      const nf = state.nightFactor ?? 0;
      const curLampAmt = state.lampLight ?? 0.0;
      windshieldMat.uniforms.uTime.value += state.dt;
      windshieldMat.uniforms.uSnowIntensity.value = state.snowIntensity;
      windshieldMat.uniforms.uGlare.value = state.glareIntensity ?? 0.35;
      windshieldMat.uniforms.uLampLight.value = curLampAmt;
      if (state.lampColor) {
        windshieldMat.uniforms.uLampColor.value.copy(state.lampColor);
        sideWindowMat.uniforms.uLampColor.value.copy(state.lampColor);
        cabinLampWaveLight.color.copy(state.lampColor);
      }
      windshieldMat.uniforms.uNightFactor.value = nf;
      windshieldMat.uniforms.uWiperAngle.value = wiperAngles[0];

      // Ближний свет BMW M4 и динамические тени работают ТОЛЬКО в сумерках и ночью (nf >= 0.50)!
      // На рассвете (0.28), днём (0.0) и на закате (0.34) ближний свет полностью выключен!
      const duskGain = THREE.MathUtils.smoothstep(nf, 0.50, 0.95);
      const activeLowBeam = state.lightsOn && nf >= 0.50;
      headlightShadowSpot.visible = activeLowBeam;
      headlightShadowSpot.castShadow = activeLowBeam;
      headlightShadowSpot.intensity = activeLowBeam ? THREE.MathUtils.lerp(112.0, 174.0, duskGain) : 0;
      headlightShadowSpot.distance = THREE.MathUtils.lerp(78, 92, duskGain);

      const targetSpotInt = activeLowBeam ? THREE.MathUtils.lerp(14.0, 22.0, duskGain) : 0;
      const targetSpotDist = THREE.MathUtils.lerp(72, 86, duskGain);
      for (const spot of headlights) {
        spot.visible = activeLowBeam;
        spot.intensity = targetSpotInt;
        spot.distance = targetSpotDist;
      }
      fogFillLight.visible = activeLowBeam;
      fogFillLight.intensity = activeLowBeam ? THREE.MathUtils.lerp(12.0, 18.0, duskGain) : 0;

      // Уютно-тёмный салон ночью + деликатная цветная волна от проезжающих фонарей по торпеде и дверной карте!
      cabinBounceLight.intensity = THREE.MathUtils.lerp(0.05, 0.042, nf);
      cabinLampWaveLight.intensity = nf * curLampAmt * 0.85;

      sideWindowMat.uniforms.uSpeedKmh.value = state.speedKmh;
      sideWindowMat.uniforms.uSnowIntensity.value = state.snowIntensity;
      sideWindowMat.uniforms.uNightFactor.value = nf;
      sideWindowMat.uniforms.uLampLight.value = curLampAmt;

      frameCounter++;
      if (frameCounter % 2 === 0) {
        redrawLiveCockpit(
          state.speedKmh,
          state.rpm,
          state.gearLabel,
          activeLowBeam,
          state.handbrake,
          state.odometerKm,
          state.driftIntensity,
          state.slipAngleDeg,
          state.turboBoost,
        );
        redrawWindshieldDrops(
          wiperAngles,
          state.snowIntensity,
          state.snowSplash,
          state.speedKmh,
          state.slipAngleDeg,
          state.dt * 2,
          state.blizzardGust ?? 0,
        );
        redrawSideWindowDrops(
          state.speedKmh,
          state.snowIntensity,
          state.snowSplash,
          state.dt * 2,
        );
      }
      if (state.nav && frameCounter % 3 === 0) {
        redrawIdriveNavigator(state.nav);
      }
    },
    dispose() {
      rtLeft.dispose();
      rtRight.dispose();
      rtCenter.dispose();
    },
  };
}
