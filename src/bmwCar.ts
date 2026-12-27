import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CockpitMaterials } from './cockpit';
import {
  applyInteriorSurfaceShader,
  createBmwBrushedAluminumMaterial,
  InteriorSurfaceMode,
} from './interiorMaterials';

export interface BmwGeometryInfo {
  windshieldBox: THREE.Box3;
  windshieldTiltX: number;
  windshieldSlantH: number;
  wiperPivotLeft: THREE.Vector3;
  wiperPivotRight: THREE.Vector3;
  leftMirrorCenter: THREE.Vector3;
  rightMirrorCenter: THREE.Vector3;
  centerMirrorBottom: THREE.Vector3;
  stats: {
    windshieldTris: number;
    sideWindowTris: number;
    leftMirrorTris: number;
    rightMirrorTris: number;
    centerMirrorTris: number;
  };
}

export interface BmwCarAsset {
  root: THREE.Group;
  modelHolder: THREE.Group;
  ready: boolean;
  dimensions: THREE.Vector3;
  geoInfo: BmwGeometryInfo;
  inspectMeshes: () => Array<{ name: string; parent: string; mat: string; min: number[]; max: number[] }>;
  setBraking: (braking: boolean, reversing?: boolean) => void;
  setLights: (on: boolean) => void;
  setSeason: (season: 'winter' | 'autumn') => void;
  setDryDriftSmoke: (enabled: boolean) => void;
  emitBarrierSparks: (
    carPos: THREE.Vector3,
    carHeading: number,
    side: -1 | 1,
    intensity: number,
    dt: number,
  ) => void;
  setLicensePlate: (text: string, enabled?: boolean) => void;
  setInteriorMode: (inside: boolean) => void;
  setDynamicEnvMap: (envMap: THREE.Texture | null, nightFactor?: number) => void;
  setReflectionCaptureMode: (capturing: boolean) => void;
  updateWheels: (frontSpinRad: number, rearSpinRad: number, frontSteerRad: number) => void;
  updateSteeringWheel: (steerAngle: number, dt: number) => void;
  updateEffects: (
    carPos: THREE.Vector3,
    carHeading: number,
    speedMs: number,
    driftIntensity: number,
    snowDepth: number,
    dt: number,
    rearWheelSlip?: number,
    nightFactor?: number,
    lampLight?: number,
  ) => void;
}

/** Создаёт процедурную карту отражений пасмурного зимнего дня для блеска ЛКП, салона, стёкол и льда */
export function createDaylightEnvMap(renderer: THREE.WebGLRenderer): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  // Контрастный небесный купол с ярким горизонтом и тёмной линией леса — даёт живые «автомобильные» блики по граням кузова!
  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0.0, '#5a7696');
  grad.addColorStop(0.28, '#9eb7cf');
  grad.addColorStop(0.45, '#e2ecf5');
  grad.addColorStop(0.495, '#f7fbff');
  grad.addColorStop(0.515, '#25313a');
  grad.addColorStop(0.60, '#586978');
  grad.addColorStop(0.82, '#aebcc9');
  grad.addColorStop(1.0, '#6c7a88');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 512);

  const sun = ctx.createRadialGradient(340, 145, 8, 340, 145, 165);
  sun.addColorStop(0, 'rgba(255, 252, 238, 1)');
  sun.addColorStop(0.28, 'rgba(255, 246, 222, 0.65)');
  sun.addColorStop(1, 'rgba(255, 244, 216, 0)');
  ctx.fillStyle = sun;
  ctx.fillRect(150, 0, 380, 330);

  // Мягкие светлые полосы облаков в верхней полусфере для красивого перелива лака clearcoat по крыше и крыльям
  ctx.fillStyle = 'rgba(248, 252, 255, 0.34)';
  for (let i = 0; i < 18; i++) {
    ctx.beginPath();
    ctx.ellipse(i * 62, 105 + Math.sin(i * 1.4) * 42, 74, 16, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const rt = pmrem.fromEquirectangular(tex);
  tex.dispose();
  pmrem.dispose();
  return rt.texture;
}

/** Мягкая текстура облачка снежной пыли */
function createSnowPuffTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 3, 32, 32, 30);
  g.addColorStop(0, 'rgba(246, 251, 255, 0.78)');
  g.addColorStop(0.45, 'rgba(222, 234, 246, 0.36)');
  g.addColorStop(1, 'rgba(215, 226, 236, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface WheelRig {
  steerPivot: THREE.Group;
  spinPivot: THREE.Group;
  isFront: boolean;
}

/** Создаёт процедурный GLSL-материал мягкого рассеянного блика задних фонарей / заднего хода (строго на стекле фары, без смещения сбоку!) */
function createTailFlareMaterial(
  colorHex: number,
  sizeX: number,
  sizeY: number,
  whiteCore = false,
  emitDir: THREE.Vector3 = new THREE.Vector3(0, 0, -1),
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: 0.0 },
      uSize: { value: new THREE.Vector2(sizeX, sizeY) },
      uWhiteCore: { value: whiteCore ? 1.0 : 0.0 },
      uEmitDir: { value: emitDir.clone().normalize() },
    },
    vertexShader: `
      uniform vec2 uSize;
      uniform vec3 uEmitDir;
      varying vec2 vUv;
      varying float vRearFacing;
      void main() {
        vUv = uv;
        // Проверяем, видна ли фара с текущего ракурса камеры по её собственной нормали (uEmitDir)
        vec3 backDirView = normalize((modelViewMatrix * vec4(uEmitDir, 0.0)).xyz);
        vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vec3 toCam = normalize(-mvCenter.xyz);
        vRearFacing = smoothstep(0.08, 0.52, dot(backDirView, toCam));
        // Минимальное смещение к камере (3.5 см), чтобы блик лежал ровно на стекле и не «уплывал» при взгляде сбоку!
        mvCenter.z += 0.035;
        mvCenter.xy += position.xy * uSize;
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uWhiteCore;
      varying vec2 vUv;
      varying float vRearFacing;
      void main() {
        float op = uOpacity * vRearFacing;
        if (op < 0.005) discard;
        vec2 p = vUv * 2.0 - 1.0;
        float edge = smoothstep(1.0, 0.35, abs(p.x)) * smoothstep(1.0, 0.35, abs(p.y));
        float r2 = dot(p, p);
        // Мягкое ядро на стекле фары + широкий рассеянный ореол + деликатная горизонтальная полоска блика
        float core = exp(-r2 * 11.5) * 0.56;
        float halo = exp(-r2 * 3.0) * 0.36;
        float streak = exp(-abs(p.y) * 14.0) * exp(-p.x * p.x * 2.6) * 0.24;
        float lum = (core + halo + streak) * edge * op;
        // Для красных стоп-сигналов НЕ примешиваем белый/жёлтый (иначе ACES уводит красный в оранжевый/розовый!)
        vec3 coreTint = mix(vec3(0.95, 0.0, 0.015), vec3(1.0, 0.98, 0.96), uWhiteCore);
        vec3 col = mix(uColor, coreTint, clamp(core * 0.45, 0.0, 0.45)) * lum;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/** Процедурный 3D-шейдер налипшего зимнего снега на протекторе, в ламелях, на боковинах шин и кромке дисков BMW M4! */
function applyWheelSnowShader(
  mat: THREE.MeshStandardMaterial,
  wheelRadius: number,
  snowUniform: { value: number },
): void {
  const mName = (mat.name || '').toLowerCase();
  // Определяем, это резина шины или литой диск/ступица
  const isRim = mName.includes('rim') || mName.includes('alloy') || mName.includes('chrome') || mName.includes('metal');
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWheelSnow = snowUniform;
    shader.uniforms.uWheelRadius = { value: Math.max(0.22, wheelRadius) };
    shader.uniforms.uIsRim = { value: isRim ? 1.0 : 0.0 };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWheelLocalPos;
        varying vec3 vWheelLocalNorm;
        `,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vWheelLocalPos = position;
        vWheelLocalNorm = normalize(normal);
        `,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWheelSnow;
        uniform float uWheelRadius;
        uniform float uIsRim;
        varying vec3 vWheelLocalPos;
        varying vec3 vWheelLocalNorm;
        float whHash(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y) * p.z);
        }
        float whNoise(vec3 p) {
          vec3 i = floor(p);
          vec3 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float n000 = whHash(i);
          float n100 = whHash(i + vec3(1.0, 0.0, 0.0));
          float n010 = whHash(i + vec3(0.0, 1.0, 0.0));
          float n110 = whHash(i + vec3(1.0, 1.0, 0.0));
          float n001 = whHash(i + vec3(0.0, 0.0, 1.0));
          float n101 = whHash(i + vec3(1.0, 0.0, 1.0));
          float n011 = whHash(i + vec3(0.0, 1.0, 1.0));
          float n111 = whHash(i + vec3(1.0, 1.0, 1.0));
          return mix(
            mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
            mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
            f.z
          );
        }
        `,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float rNorm = length(vWheelLocalPos.yz) / uWheelRadius;
        float treadFace = 1.0 - smoothstep(0.35, 0.78, abs(vWheelLocalNorm.x));
        float sideFace = smoothstep(0.42, 0.82, abs(vWheelLocalNorm.x));
        // Живая 3D-фактура забитых снегом канавок протектора и комков снега на резине (вращается вместе с колесом!)
        float nCoarse = whNoise(vWheelLocalPos * 26.0);
        float nFine = whNoise(vWheelLocalPos * 68.0);
        float treadGroove = 0.5 + 0.5 * sin(atan(vWheelLocalPos.y, vWheelLocalPos.z) * 44.0 + vWheelLocalPos.x * 38.0);
        float snowPattern = nCoarse * 0.58 + nFine * 0.28 + treadGroove * 0.24;

        // 1) Густой снег в протекторе и на беговой дорожке шины (rNorm > 0.84)
        float treadMask = smoothstep(0.82, 0.94, rNorm) * treadFace * smoothstep(0.34, 0.72, snowPattern + uWheelSnow * 0.28);
        // 2) Заснеженная кайма и набрызги на боковине шины (rNorm 0.68..0.95)
        float sidewallMask = smoothstep(0.68, 0.90, rNorm) * sideFace * smoothstep(0.50, 0.84, nCoarse * 0.68 + nFine * 0.32 + uWheelSnow * 0.22);
        // 3) Лёгкий снежный налёт на внешней полке обода диска (не закрашивает весь диск в белый!)
        float rimDust = smoothstep(0.58, 0.76, rNorm) * smoothstep(0.64, 0.90, nCoarse * 0.7 + nFine * 0.3) * 0.45;

        float snowAmt = (uIsRim > 0.5)
          ? clamp((rimDust + sidewallMask * 0.35) * uWheelSnow, 0.0, 0.58)
          : clamp((treadMask * 0.94 + sidewallMask * 0.72 + rimDust * 0.35) * uWheelSnow, 0.0, 0.90);

        vec3 wheelSnowCol = mix(vec3(0.76, 0.82, 0.89), vec3(0.95, 0.97, 1.0), nFine);
        diffuseColor.rgb = mix(diffuseColor.rgb, wheelSnowCol, snowAmt);
        `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float rNormR = length(vWheelLocalPos.yz) / uWheelRadius;
        float snowRoughZone = smoothstep(0.70, 0.92, rNormR) * uWheelSnow;
        roughnessFactor = mix(roughnessFactor, 0.94, clamp(snowRoughZone * (uIsRim > 0.5 ? 0.35 : 0.82), 0.0, 0.88));
        `,
      );
  };
  mat.needsUpdate = true;
}

/** Разбивает меши колёс на 4 независимых 3D-колеса (FL, FR, RL, RR) с точными осями вращения и снегом на шинах */
function splitCombinedWheelsIntoRig(
  sourceMeshes: THREE.Mesh[],
  carRoot: THREE.Group,
  wheelSnowUniform: { value: number },
): WheelRig[] {
  type QuadData = {
    pos: number[];
    norm: number[];
    uv: number[];
    mat: THREE.Material;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    minZ: number;
    maxZ: number;
  };

  const buckets: Array<Map<THREE.Material, QuadData>> = [
    new Map(),
    new Map(),
    new Map(),
    new Map(),
  ];

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const nA = new THREE.Vector3();
  const nB = new THREE.Vector3();
  const nC = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();

  carRoot.updateMatrixWorld(true);
  const rootInv = carRoot.matrixWorld.clone().invert();

  for (const mesh of sourceMeshes) {
    const geo = mesh.geometry;
    const posAttr = geo.getAttribute('position');
    if (!posAttr) continue;
    const normAttr = geo.getAttribute('normal');
    const uvAttr = geo.getAttribute('uv');
    const idxAttr = geo.index;

    const toRoot = new THREE.Matrix4().multiplyMatrices(rootInv, mesh.matrixWorld);
    normalMat.getNormalMatrix(toRoot);

    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const triCount = idxAttr ? idxAttr.count / 3 : posAttr.count / 3;

    for (let t = 0; t < triCount; t++) {
      const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
      const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;

      vA.fromBufferAttribute(posAttr, i0).applyMatrix4(toRoot);
      vB.fromBufferAttribute(posAttr, i1).applyMatrix4(toRoot);
      vC.fromBufferAttribute(posAttr, i2).applyMatrix4(toRoot);

      const cx = (vA.x + vB.x + vC.x) / 3;
      const cz = (vA.z + vB.z + vC.z) / 3;
      const qIdx = (cz >= 0 ? 0 : 2) + (cx >= 0 ? 0 : 1);

      let b = buckets[qIdx].get(mat);
      if (!b) {
        b = {
          pos: [],
          norm: [],
          uv: [],
          mat,
          minX: Infinity,
          maxX: -Infinity,
          minY: Infinity,
          maxY: -Infinity,
          minZ: Infinity,
          maxZ: -Infinity,
        };
        buckets[qIdx].set(mat, b);
      }

      for (const v of [vA, vB, vC]) {
        b.pos.push(v.x, v.y, v.z);
        if (v.x < b.minX) b.minX = v.x;
        if (v.x > b.maxX) b.maxX = v.x;
        if (v.y < b.minY) b.minY = v.y;
        if (v.y > b.maxY) b.maxY = v.y;
        if (v.z < b.minZ) b.minZ = v.z;
        if (v.z > b.maxZ) b.maxZ = v.z;
      }

      if (normAttr) {
        nA.fromBufferAttribute(normAttr, i0).applyMatrix3(normalMat).normalize();
        nB.fromBufferAttribute(normAttr, i1).applyMatrix3(normalMat).normalize();
        nC.fromBufferAttribute(normAttr, i2).applyMatrix3(normalMat).normalize();
        b.norm.push(nA.x, nA.y, nA.z, nB.x, nB.y, nB.z, nC.x, nC.y, nC.z);
      }
      if (uvAttr) {
        b.uv.push(
          uvAttr.getX(i0),
          uvAttr.getY(i0),
          uvAttr.getX(i1),
          uvAttr.getY(i1),
          uvAttr.getX(i2),
          uvAttr.getY(i2),
        );
      }
    }
    mesh.visible = false;
  }

  const rigs: WheelRig[] = [];
  for (let q = 0; q < 4; q++) {
    const map = buckets[q];
    if (map.size === 0) continue;

    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    for (const b of map.values()) {
      minX = Math.min(minX, b.minX);
      maxX = Math.max(maxX, b.maxX);
      minY = Math.min(minY, b.minY);
      maxY = Math.max(maxY, b.maxY);
      minZ = Math.min(minZ, b.minZ);
      maxZ = Math.max(maxZ, b.maxZ);
    }
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const wheelRadius = Math.max(0.28, (maxY - minY) * 0.5, (maxZ - minZ) * 0.5);

    const steerPivot = new THREE.Group();
    steerPivot.position.set(cx, cy, cz);
    const spinPivot = new THREE.Group();
    steerPivot.add(spinPivot);

    for (const b of map.values()) {
      const shifted = new Float32Array(b.pos.length);
      for (let i = 0; i < b.pos.length; i += 3) {
        shifted[i] = b.pos[i] - cx;
        shifted[i + 1] = b.pos[i + 1] - cy;
        shifted[i + 2] = b.pos[i + 2] - cz;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(shifted, 3));
      if (b.norm.length === b.pos.length) {
        g.setAttribute('normal', new THREE.Float32BufferAttribute(b.norm, 3));
      } else {
        g.computeVertexNormals();
      }
      if (b.uv.length === (b.pos.length / 3) * 2) {
        g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      }
      let wheelMat: THREE.Material = b.mat;
      if (b.mat instanceof THREE.MeshStandardMaterial) {
        const cloned = b.mat.clone();
        applyWheelSnowShader(cloned, wheelRadius, wheelSnowUniform);
        wheelMat = cloned;
      }
      const wMesh = new THREE.Mesh(g, wheelMat);
      wMesh.castShadow = true;
      wMesh.receiveShadow = true;
      spinPivot.add(wMesh);
    }

    carRoot.add(steerPivot);
    rigs.push({ steerPivot, spinPivot, isFront: q < 2 });
  }

  return rigs;
}

interface SteeringWheelRig {
  pivot: THREE.Group;
  axis: THREE.Vector3;
}

/**
 * Вырезает РОДНОЙ 3D-руль BMW M4 с 100% точностью:
 * 1) Истинный центр ступицы (hubCenter) берётся СТРОГО по центральной круглой эмблеме BMW на подушке
 *    (Mesheslogo11Mtl при y ∈ [0.81, 0.96] — нижний шильдик ///M отсечён!).
 * 2) Истинная 3D-ось колонки (wheelAxis) вычисляется по нормали этой же центральной эмблемы BMW.
 * 3) В цилиндре вокруг (hubCenter, wheelAxis) захватываются ВСЕ материалы руля (включая M-строчку) до z < 0.43!
 */
function extractSteeringWheelRig(
  wrapper: THREE.Group,
  carRoot: THREE.Group,
): SteeringWheelRig | null {
  carRoot.updateMatrixWorld(true);
  const rootInv = carRoot.matrixWorld.clone().invert();

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const fNorm = new THREE.Vector3();
  const nA = new THREE.Vector3();
  const nB = new THREE.Vector3();
  const nC = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();

  // ШАГ 1: Находим ТОЛЬКО центральную круглую эмблему BMW на подушке (y > 0.80 отсекает шильдик ///M внизу!)
  const hubLogoBox = new THREE.Box3();
  const axisSum = new THREE.Vector3();
  let logoTriCount = 0;

  wrapper.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.visible) return;
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const mName = (mat?.name || '').toLowerCase();
    if (!mName.includes('logo11')) return;

    const posAttr = obj.geometry.getAttribute('position');
    if (!posAttr) return;
    const idxAttr = obj.geometry.index;
    const toRoot = new THREE.Matrix4().multiplyMatrices(rootInv, obj.matrixWorld);
    const triCount = idxAttr ? idxAttr.count / 3 : posAttr.count / 3;

    for (let t = 0; t < triCount; t++) {
      const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
      const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;
      vA.fromBufferAttribute(posAttr, i0).applyMatrix4(toRoot);
      vB.fromBufferAttribute(posAttr, i1).applyMatrix4(toRoot);
      vC.fromBufferAttribute(posAttr, i2).applyMatrix4(toRoot);
      const cx = (vA.x + vB.x + vC.x) / 3;
      const cy = (vA.y + vB.y + vC.y) / 3;
      const cz = (vA.z + vB.z + vC.z) / 3;

      // Строго центральная круглая эмблема BMW на ступице руля (не нижний шильдик ///M!)
      if (cx > 0.28 && cx < 0.44 && cy > 0.80 && cy < 0.96 && cz > 0.08 && cz < 0.38) {
        hubLogoBox.expandByPoint(vA);
        hubLogoBox.expandByPoint(vB);
        hubLogoBox.expandByPoint(vC);
        e1.subVectors(vB, vA);
        e2.subVectors(vC, vA);
        fNorm.crossVectors(e1, e2).normalize();
        if (fNorm.z > 0) fNorm.negate();
        if (Math.abs(fNorm.z) > 0.72) {
          axisSum.add(fNorm);
          logoTriCount++;
        }
      }
    }
  });

  const hubCenter = !hubLogoBox.isEmpty()
    ? hubLogoBox.getCenter(new THREE.Vector3())
    : new THREE.Vector3(0.36, 0.88, 0.25);

  const wheelAxis =
    logoTriCount > 4
      ? new THREE.Vector3(0, axisSum.y, axisSum.z).normalize()
      : new THREE.Vector3(0, 0.28, -0.96).normalize();
  if (wheelAxis.z > 0) wheelAxis.negate();

  // ШАГ 2: Вырезаем 100% треугольников руля вокруг истинного центра эмблемы (НЕ пропускаем livery/body — там может быть M-строчка!)
  interface WheelPart {
    pos: number[];
    norm: number[];
    uv: number[];
    mat: THREE.Material;
  }
  const extractedParts: WheelPart[] = [];
  const rel = new THREE.Vector3();
  const radVec = new THREE.Vector3();
  let totalExtractedTris = 0;

  wrapper.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.visible) return;
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const mName = (mat?.name || '').toLowerCase();
    // Пропускаем только стёкла, приборку и колёса
    if (
      mName.includes('window') ||
      mName.includes('dash') ||
      mName.includes('rim') ||
      mName.includes('caliper')
    ) {
      return;
    }

    const geo = obj.geometry;
    const posAttr = geo.getAttribute('position');
    if (!posAttr) return;
    const normAttr = geo.getAttribute('normal');
    const uvAttr = geo.getAttribute('uv');
    const idxAttr = geo.index;

    const toRoot = new THREE.Matrix4().multiplyMatrices(rootInv, obj.matrixWorld);
    normalMat.getNormalMatrix(toRoot);
    const triCount = idxAttr ? idxAttr.count / 3 : posAttr.count / 3;

    const keepPos: number[] = [];
    const keepNorm: number[] = [];
    const keepUv: number[] = [];
    const wheelPos: number[] = [];
    const wheelNorm: number[] = [];
    const wheelUv: number[] = [];

    let foundInMesh = 0;

    for (let t = 0; t < triCount; t++) {
      const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
      const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;

      vA.fromBufferAttribute(posAttr, i0).applyMatrix4(toRoot);
      vB.fromBufferAttribute(posAttr, i1).applyMatrix4(toRoot);
      vC.fromBufferAttribute(posAttr, i2).applyMatrix4(toRoot);

      const cx = (vA.x + vB.x + vC.x) / 3;
      const cy = (vA.y + vB.y + vC.y) / 3;
      const cz = (vA.z + vB.z + vC.z) / 3;

      rel.set(cx - hubCenter.x, cy - hubCenter.y, cz - hubCenter.z);
      const axial = rel.dot(wheelAxis);
      radVec.copy(rel).addScaledVector(wheelAxis, -axial);
      const radial = radVec.length();

      // Цилиндр строго вокруг истинной ступицы руля (приборка начинается с z = 0.47, так что cz < 0.425 абсолютно безопасно!)
      const inWheel = radial <= 0.215 && axial >= -0.115 && axial <= 0.085 && cz < 0.425;

      if (inWheel) {
        foundInMesh++;
        wheelPos.push(vA.x, vA.y, vA.z, vB.x, vB.y, vB.z, vC.x, vC.y, vC.z);
        if (normAttr) {
          nA.fromBufferAttribute(normAttr, i0).applyMatrix3(normalMat).normalize();
          nB.fromBufferAttribute(normAttr, i1).applyMatrix3(normalMat).normalize();
          nC.fromBufferAttribute(normAttr, i2).applyMatrix3(normalMat).normalize();
          wheelNorm.push(nA.x, nA.y, nA.z, nB.x, nB.y, nB.z, nC.x, nC.y, nC.z);
        }
        if (uvAttr) {
          wheelUv.push(
            uvAttr.getX(i0), uvAttr.getY(i0),
            uvAttr.getX(i1), uvAttr.getY(i1),
            uvAttr.getX(i2), uvAttr.getY(i2),
          );
        }
      } else {
        keepPos.push(
          posAttr.getX(i0), posAttr.getY(i0), posAttr.getZ(i0),
          posAttr.getX(i1), posAttr.getY(i1), posAttr.getZ(i1),
          posAttr.getX(i2), posAttr.getY(i2), posAttr.getZ(i2),
        );
        if (normAttr) {
          keepNorm.push(
            normAttr.getX(i0), normAttr.getY(i0), normAttr.getZ(i0),
            normAttr.getX(i1), normAttr.getY(i1), normAttr.getZ(i1),
            normAttr.getX(i2), normAttr.getY(i2), normAttr.getZ(i2),
          );
        }
        if (uvAttr) {
          keepUv.push(
            uvAttr.getX(i0), uvAttr.getY(i0),
            uvAttr.getX(i1), uvAttr.getY(i1),
            uvAttr.getX(i2), uvAttr.getY(i2),
          );
        }
      }
    }

    if (foundInMesh > 2) {
      totalExtractedTris += foundInMesh;
      const newGeo = new THREE.BufferGeometry();
      newGeo.setAttribute('position', new THREE.Float32BufferAttribute(keepPos, 3));
      if (keepNorm.length === keepPos.length) {
        newGeo.setAttribute('normal', new THREE.Float32BufferAttribute(keepNorm, 3));
      } else {
        newGeo.computeVertexNormals();
      }
      if (keepUv.length === (keepPos.length / 3) * 2) {
        newGeo.setAttribute('uv', new THREE.Float32BufferAttribute(keepUv, 2));
      }
      obj.geometry.dispose();
      obj.geometry = newGeo;

      extractedParts.push({ pos: wheelPos, norm: wheelNorm, uv: wheelUv, mat });
    }
  });

  if (totalExtractedTris < 50) return null;

  const pivot = new THREE.Group();
  pivot.name = 'bmw_m4_steering_pivot';
  pivot.position.copy(hubCenter);

  for (const part of extractedParts) {
    const shifted = new Float32Array(part.pos.length);
    for (let i = 0; i < part.pos.length; i += 3) {
      shifted[i] = part.pos[i] - hubCenter.x;
      shifted[i + 1] = part.pos[i + 1] - hubCenter.y;
      shifted[i + 2] = part.pos[i + 2] - hubCenter.z;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(shifted, 3));
    if (part.norm.length === part.pos.length) {
      g.setAttribute('normal', new THREE.Float32BufferAttribute(part.norm, 3));
    } else {
      g.computeVertexNormals();
    }
    if (part.uv.length === (part.pos.length / 3) * 2) {
      g.setAttribute('uv', new THREE.Float32BufferAttribute(part.uv, 2));
    }
    // Создаём индивидуальную копию материала для руля, чтобы перфорированная кожа вращалась ВМЕСТЕ с ободом!
    let wheelMat: THREE.Material = part.mat;
    if (part.mat instanceof THREE.MeshStandardMaterial) {
      const mName = (part.mat.name || '').toLowerCase();
      if (mName.includes('interior') || mName.includes('black161') || mName.includes('black151') || mName.includes('pillar')) {
        const cloned = part.mat.clone();
        const wheelToCar = new THREE.Matrix4().makeTranslation(hubCenter.x, hubCenter.y, hubCenter.z);
        applyInteriorSurfaceShader(cloned, 'steering_leather', wheelToCar);
        wheelMat = cloned;
      }
    }
    const m = new THREE.Mesh(g, wheelMat);
    m.castShadow = true;
    m.receiveShadow = true;
    pivot.add(m);
  }

  carRoot.add(pivot);
  return { pivot, axis: wheelAxis };
}

/**
 * Выделяет декоративные хром/алюминиевые планки салона (окантовка дефлекторов, дверные ручки, рамка КПП),
 * которые в модели BMW M4 запечены как плоские белые пиксели (225,225,225) в Meshesblack151Mtl (tex_7.png)
 * и Meshesinterior71Mtl (tex_1.png), и назначает им настоящий сатинированный шлифованный алюминий/хром BMW!
 */
function upgradeInteriorChromeTrims(
  wrapper: THREE.Group,
  carRoot: THREE.Group,
  bmwChromeMat: THREE.MeshStandardMaterial,
): void {
  carRoot.updateMatrixWorld(true);
  const rootInv = carRoot.matrixWorld.clone().invert();

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const nA = new THREE.Vector3();
  const nB = new THREE.Vector3();
  const nC = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();

  wrapper.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.visible) return;
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (!(mat instanceof THREE.MeshStandardMaterial)) return;
    const mName = (mat.name || '').toLowerCase();
    const isBlack151 = mName.includes('black151');
    const isInterior71 = mName.includes('interior71');
    if ((!isBlack151 && !isInterior71) || !mat.map || !mat.map.image) return;

    const img = mat.map.image as HTMLImageElement | HTMLCanvasElement | ImageBitmap;
    const imgW = 'naturalWidth' in img ? img.naturalWidth || img.width : img.width;
    const imgH = 'naturalHeight' in img ? img.naturalHeight || img.height : img.height;
    if (!imgW || !imgH) return;

    const c = document.createElement('canvas');
    c.width = imgW;
    c.height = imgH;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(img as CanvasImageSource, 0, 0, imgW, imgH);
    const pixels = ctx.getImageData(0, 0, imgW, imgH).data;

    const geo = obj.geometry;
    const posAttr = geo.getAttribute('position');
    const normAttr = geo.getAttribute('normal');
    const uvAttr = geo.getAttribute('uv');
    if (!posAttr || !uvAttr) return;
    const idxAttr = geo.index;

    const toRoot = new THREE.Matrix4().multiplyMatrices(rootInv, obj.matrixWorld);
    normalMat.getNormalMatrix(toRoot);
    const triCount = idxAttr ? idxAttr.count / 3 : posAttr.count / 3;

    const keepPos: number[] = [];
    const keepNorm: number[] = [];
    const keepUv: number[] = [];
    const chromePos: number[] = [];
    const chromeNorm: number[] = [];
    const chromeUv: number[] = [];

    const frac = (x: number) => ((x % 1) + 1) % 1;
    let chromeTris = 0;

    for (let t = 0; t < triCount; t++) {
      const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
      const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;

      const cu = frac((uvAttr.getX(i0) + uvAttr.getX(i1) + uvAttr.getX(i2)) / 3);
      const cv = frac((uvAttr.getY(i0) + uvAttr.getY(i1) + uvAttr.getY(i2)) / 3);

      const px = Math.min(imgW - 1, Math.max(0, Math.floor(cu * imgW)));
      const py = Math.min(imgH - 1, Math.max(0, Math.floor((mat.map.flipY ? 1 - cv : cv) * imgH)));
      const pIdx = (py * imgW + px) * 4;
      const r = pixels[pIdx];
      const g = pixels[pIdx + 1];
      const b = pixels[pIdx + 2];
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);

      // В Meshesblack151Mtl все хромированные планки (дефлекторы, двери, консоль КПП) ссылаются на белый цвет (225,225,225)!
      const isChromeTri = isBlack151
        ? r > 185 && g > 185 && b > 185 && maxC - minC < 24
        : cv >= 0.15 && cv <= 0.245 && r > 185 && g > 185 && b > 185 && maxC - minC < 24;

      if (isChromeTri) {
        chromeTris++;
        vA.fromBufferAttribute(posAttr, i0).applyMatrix4(toRoot);
        vB.fromBufferAttribute(posAttr, i1).applyMatrix4(toRoot);
        vC.fromBufferAttribute(posAttr, i2).applyMatrix4(toRoot);
        chromePos.push(vA.x, vA.y, vA.z, vB.x, vB.y, vB.z, vC.x, vC.y, vC.z);
        if (normAttr) {
          nA.fromBufferAttribute(normAttr, i0).applyMatrix3(normalMat).normalize();
          nB.fromBufferAttribute(normAttr, i1).applyMatrix3(normalMat).normalize();
          nC.fromBufferAttribute(normAttr, i2).applyMatrix3(normalMat).normalize();
          chromeNorm.push(nA.x, nA.y, nA.z, nB.x, nB.y, nB.z, nC.x, nC.y, nC.z);
        }
        chromeUv.push(vA.x * 2.5 + vA.z * 2.5, vA.y * 2.5, vB.x * 2.5 + vB.z * 2.5, vB.y * 2.5, vC.x * 2.5 + vC.z * 2.5, vC.y * 2.5);
      } else {
        keepPos.push(
          posAttr.getX(i0), posAttr.getY(i0), posAttr.getZ(i0),
          posAttr.getX(i1), posAttr.getY(i1), posAttr.getZ(i1),
          posAttr.getX(i2), posAttr.getY(i2), posAttr.getZ(i2),
        );
        if (normAttr) {
          keepNorm.push(
            normAttr.getX(i0), normAttr.getY(i0), normAttr.getZ(i0),
            normAttr.getX(i1), normAttr.getY(i1), normAttr.getZ(i1),
            normAttr.getX(i2), normAttr.getY(i2), normAttr.getZ(i2),
          );
        }
        keepUv.push(
          uvAttr.getX(i0), uvAttr.getY(i0),
          uvAttr.getX(i1), uvAttr.getY(i1),
          uvAttr.getX(i2), uvAttr.getY(i2),
        );
      }
    }

    if (chromeTris > 10) {
      const keepGeo = new THREE.BufferGeometry();
      keepGeo.setAttribute('position', new THREE.Float32BufferAttribute(keepPos, 3));
      if (keepNorm.length === keepPos.length) {
        keepGeo.setAttribute('normal', new THREE.Float32BufferAttribute(keepNorm, 3));
      } else {
        keepGeo.computeVertexNormals();
      }
      keepGeo.setAttribute('uv', new THREE.Float32BufferAttribute(keepUv, 2));
      obj.geometry.dispose();
      obj.geometry = keepGeo;

      const chGeo = new THREE.BufferGeometry();
      chGeo.setAttribute('position', new THREE.Float32BufferAttribute(chromePos, 3));
      if (chromeNorm.length === chromePos.length) {
        chGeo.setAttribute('normal', new THREE.Float32BufferAttribute(chromeNorm, 3));
      } else {
        chGeo.computeVertexNormals();
      }
      chGeo.setAttribute('uv', new THREE.Float32BufferAttribute(chromeUv, 2));
      const chMesh = new THREE.Mesh(chGeo, bmwChromeMat);
      chMesh.name = `bmw_m4_satin_chrome_${mName}`;
      chMesh.castShadow = true;
      chMesh.receiveShadow = true;
      carRoot.add(chMesh);
    }
  });
}

/**
 * Оживляет ОБА родных дисплея BMW M4 (Object_15, Meshesdash11Mtl):
 * 1) Левый экран (x > 0.165) -> живая цифровая приборка BMW M4 Live Cockpit!
 * 2) Правый экран (x <= 0.165) -> живой GPS-навигатор BMW iDrive с картой трассы и штурманом!
 */
function upgradeLiveDashScreens(
  wrapper: THREE.Group,
  carRoot: THREE.Group,
  clusterMat: THREE.Material,
  navMat: THREE.Material,
): void {
  carRoot.updateMatrixWorld(true);
  const rootInv = carRoot.matrixWorld.clone().invert();
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const fNorm = new THREE.Vector3();

  const clPos: number[] = [];
  const clNorm: number[] = [];
  const clBox = new THREE.Box3();

  const navPos: number[] = [];
  const navNorm: number[] = [];
  const navBox = new THREE.Box3();

  wrapper.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.visible) return;
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const mName = (mat?.name || '').toLowerCase();
    if (!mName.includes('dash11')) return;

    const posAttr = obj.geometry.getAttribute('position');
    if (!posAttr) return;
    const idxAttr = obj.geometry.index;
    const toRoot = new THREE.Matrix4().multiplyMatrices(rootInv, obj.matrixWorld);
    const triCount = idxAttr ? idxAttr.count / 3 : posAttr.count / 3;

    for (let t = 0; t < triCount; t++) {
      const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
      const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;

      vA.fromBufferAttribute(posAttr, i0).applyMatrix4(toRoot);
      vB.fromBufferAttribute(posAttr, i1).applyMatrix4(toRoot);
      vC.fromBufferAttribute(posAttr, i2).applyMatrix4(toRoot);

      e1.subVectors(vB, vA);
      e2.subVectors(vC, vA);
      fNorm.crossVectors(e1, e2).normalize();
      if (fNorm.z > 0) fNorm.negate();

      const cx = (vA.x + vB.x + vC.x) / 3;
      const p = 0.0022;
      const ax = vA.x + fNorm.x * p, ay = vA.y + fNorm.y * p, az = vA.z + fNorm.z * p;
      const bx = vB.x + fNorm.x * p, by = vB.y + fNorm.y * p, bz = vB.z + fNorm.z * p;
      const cxp = vC.x + fNorm.x * p, cyp = vC.y + fNorm.y * p, czp = vC.z + fNorm.z * p;

      if (cx > 0.165) {
        // Левый экран: цифровая приборка за рулём
        clPos.push(ax, ay, az, bx, by, bz, cxp, cyp, czp);
        clNorm.push(fNorm.x, fNorm.y, fNorm.z, fNorm.x, fNorm.y, fNorm.z, fNorm.x, fNorm.y, fNorm.z);
        clBox.expandByPoint(vA);
        clBox.expandByPoint(vB);
        clBox.expandByPoint(vC);
      } else {
        // Правый экран: центральный широкоформатный экран iDrive (живой GPS-навигатор!)
        navPos.push(ax, ay, az, bx, by, bz, cxp, cyp, czp);
        navNorm.push(fNorm.x, fNorm.y, fNorm.z, fNorm.x, fNorm.y, fNorm.z, fNorm.x, fNorm.y, fNorm.z);
        navBox.expandByPoint(vA);
        navBox.expandByPoint(vB);
        navBox.expandByPoint(vC);
      }
    }
  });

  const buildScreen = (pos: number[], norm: number[], box: THREE.Box3, mat: THREE.Material, name: string) => {
    if (pos.length === 0 || box.isEmpty()) return;
    const dx = Math.max(0.01, box.max.x - box.min.x);
    const dy = Math.max(0.01, box.max.y - box.min.y);
    const uvs = new Float32Array((pos.length / 3) * 2);
    for (let i = 0; i < pos.length; i += 3) {
      const vi = (i / 3) * 2;
      // u=0 слева (+X), u=1 справа (-X); v=0 низ, v=1 верх
      uvs[vi] = THREE.MathUtils.clamp((box.max.x - pos[i]) / dx, 0, 1);
      uvs[vi + 1] = THREE.MathUtils.clamp((pos[i + 1] - box.min.y) / dy, 0, 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = name;
    mesh.renderOrder = 2;
    carRoot.add(mesh);
  };

  buildScreen(clPos, clNorm, clBox, clusterMat, 'bmw_m4_live_cluster');
  buildScreen(navPos, navNorm, navBox, navMat, 'bmw_m4_live_idrive_nav');
}

/**
 * Выделяет РОДНЫЕ 3D-поверхности из bmw_m4.glb:
 * 1) Родное лобовое стекло (с точными UV для GLSL-шейдера капель/струек/разводов!)
 * 2) Родные боковые окна (с GLSL-шейдером боковых стёкол, бликами и каплями!)
 * 3) Родное заднее стекло
 * 4) Родные лицевые грани всех 3 зеркал (левое, правое, салонное), повёрнутые к водителю!
 */
function buildNativeGlassAndMirrors(
  wrapper: THREE.Group,
  carRoot: THREE.Group,
  cockpitMats: CockpitMaterials,
): {
  interiorGlassGroup: THREE.Group;
  originalWindowMeshes: THREE.Mesh[];
  geoInfo: BmwGeometryInfo;
} {
  carRoot.updateMatrixWorld(true);
  const rootInv = carRoot.matrixWorld.clone().invert();
  const interiorGlassGroup = new THREE.Group();
  interiorGlassGroup.name = 'bmw_m4_native_glass_and_mirrors';

  const originalWindowMeshes: THREE.Mesh[] = [];

  const wsPos: number[] = [];
  const wsNorm: number[] = [];
  const sidePos: number[] = [];
  const sideNorm: number[] = [];
  const rearPos: number[] = [];
  const rearNorm: number[] = [];

  const wsBox = new THREE.Box3();
  const sideBoxL = new THREE.Box3();
  const sideBoxR = new THREE.Box3();
  let wsNySum = 0;
  let wsNzSum = 0;
  let wsTriCount = 0;

  // Зеркала: собираем треугольники, обращённые назад к водителю (nz < -0.58)
  const mLeftPos: number[] = [];
  const mLeftNorm: number[] = [];
  const mRightPos: number[] = [];
  const mRightNorm: number[] = [];
  const mCenterPos: number[] = [];
  const mCenterNorm: number[] = [];

  const mLeftBox = new THREE.Box3();
  const mRightBox = new THREE.Box3();
  const mCenterBox = new THREE.Box3();

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const fNorm = new THREE.Vector3();
  const nA = new THREE.Vector3();
  const nB = new THREE.Vector3();
  const nC = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();

  wrapper.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.visible) return;
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const mName = (mat?.name || '').toLowerCase();
    const geo = obj.geometry;
    const posAttr = geo.getAttribute('position');
    if (!posAttr) return;
    const normAttr = geo.getAttribute('normal');
    const idxAttr = geo.index;

    const toRoot = new THREE.Matrix4().multiplyMatrices(rootInv, obj.matrixWorld);
    normalMat.getNormalMatrix(toRoot);
    const triCount = idxAttr ? idxAttr.count / 3 : posAttr.count / 3;

    // 1. Разделяем родные стёкла BMW M4 (Mesheswindows1Mtl)
    if (mName.includes('window')) {
      originalWindowMeshes.push(obj);
      for (let t = 0; t < triCount; t++) {
        const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
        const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;

        vA.fromBufferAttribute(posAttr, i0).applyMatrix4(toRoot);
        vB.fromBufferAttribute(posAttr, i1).applyMatrix4(toRoot);
        vC.fromBufferAttribute(posAttr, i2).applyMatrix4(toRoot);

        e1.subVectors(vB, vA);
        e2.subVectors(vC, vA);
        fNorm.crossVectors(e1, e2).normalize();
        if (normAttr) {
          nA.fromBufferAttribute(normAttr, i0).applyMatrix3(normalMat).normalize();
          nB.fromBufferAttribute(normAttr, i1).applyMatrix3(normalMat).normalize();
          nC.fromBufferAttribute(normAttr, i2).applyMatrix3(normalMat).normalize();
        } else {
          nA.copy(fNorm);
          nB.copy(fNorm);
          nC.copy(fNorm);
        }

        const cx = (vA.x + vB.x + vC.x) / 3;
        const cz = (vA.z + vB.z + vC.z) / 3;
        const absNx = Math.abs(fNorm.x);

        if (absNx >= 0.50) {
          // Боковое окно (левое или правое)!
          sidePos.push(vA.x, vA.y, vA.z, vB.x, vB.y, vB.z, vC.x, vC.y, vC.z);
          sideNorm.push(nA.x, nA.y, nA.z, nB.x, nB.y, nB.z, nC.x, nC.y, nC.z);
          const sb = cx >= 0 ? sideBoxL : sideBoxR;
          sb.expandByPoint(vA);
          sb.expandByPoint(vB);
          sb.expandByPoint(vC);
        } else if (cz > 0.08) {
          // РОДНОЕ лобовое стекло BMW M4!
          wsPos.push(vA.x, vA.y, vA.z, vB.x, vB.y, vB.z, vC.x, vC.y, vC.z);
          wsNorm.push(nA.x, nA.y, nA.z, nB.x, nB.y, nB.z, nC.x, nC.y, nC.z);
          wsBox.expandByPoint(vA);
          wsBox.expandByPoint(vB);
          wsBox.expandByPoint(vC);
          wsNySum += Math.abs(fNorm.y);
          wsNzSum += Math.abs(fNorm.z);
          wsTriCount++;
        } else {
          // Заднее стекло
          rearPos.push(vA.x, vA.y, vA.z, vB.x, vB.y, vB.z, vC.x, vC.y, vC.z);
          rearNorm.push(nA.x, nA.y, nA.z, nB.x, nB.y, nB.z, nC.x, nC.y, nC.z);
        }
      }
      return;
    }

    // 2. Ищем родные лицевые грани всех 3 зеркал (смотрящие НАЗАД к водителю: fNorm.z < -0.60!)
    if (mName.includes('rim') || mName.includes('caliper')) return;

    for (let t = 0; t < triCount; t++) {
      const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
      const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;

      vA.fromBufferAttribute(posAttr, i0).applyMatrix4(toRoot);
      vB.fromBufferAttribute(posAttr, i1).applyMatrix4(toRoot);
      vC.fromBufferAttribute(posAttr, i2).applyMatrix4(toRoot);

      const cx = (vA.x + vB.x + vC.x) / 3;
      const cy = (vA.y + vB.y + vC.y) / 3;
      const cz = (vA.z + vB.z + vC.z) / 3;

      const inLeft = cx > 0.875 && cy > 0.90 && cy < 1.14 && cz > 0.24 && cz < 0.62;
      const inRight = cx < -0.875 && cy > 0.90 && cy < 1.14 && cz > 0.24 && cz < 0.62;
      const inCenter = Math.abs(cx) < 0.145 && cy > 1.16 && cy < 1.295 && cz > 0.24 && cz < 0.56;

      if (!inLeft && !inRight && !inCenter) continue;

      e1.subVectors(vB, vA);
      e2.subVectors(vC, vA);
      fNorm.crossVectors(e1, e2).normalize();

      // Берём только грани, которые реально смотрят назад к глазам водителя!
      // (У боковых зеркал допускаем лёгкий разворот внутрь к водителю; проверяем обе стороны грани!)
      if (fNorm.z > -0.68) continue;

      // Сдвигаем вершины на 3.5 мм к водителю (-Z), чтобы полотно гарантированно лежало ПОВЕРХ корпуса!
      const push = 0.004;
      const ax = vA.x + fNorm.x * push, ay = vA.y + fNorm.y * push, az = vA.z + fNorm.z * push;
      const bx = vB.x + fNorm.x * push, by = vB.y + fNorm.y * push, bz = vB.z + fNorm.z * push;
      const cxp = vC.x + fNorm.x * push, cyp = vC.y + fNorm.y * push, czp = vC.z + fNorm.z * push;

      if (inLeft) {
        mLeftPos.push(ax, ay, az, bx, by, bz, cxp, cyp, czp);
        mLeftNorm.push(fNorm.x, fNorm.y, fNorm.z, fNorm.x, fNorm.y, fNorm.z, fNorm.x, fNorm.y, fNorm.z);
        mLeftBox.expandByPoint(vA);
        mLeftBox.expandByPoint(vB);
        mLeftBox.expandByPoint(vC);
      } else if (inRight) {
        mRightPos.push(ax, ay, az, bx, by, bz, cxp, cyp, czp);
        mRightNorm.push(fNorm.x, fNorm.y, fNorm.z, fNorm.x, fNorm.y, fNorm.z, fNorm.x, fNorm.y, fNorm.z);
        mRightBox.expandByPoint(vA);
        mRightBox.expandByPoint(vB);
        mRightBox.expandByPoint(vC);
      } else if (inCenter) {
        mCenterPos.push(ax, ay, az, bx, by, bz, cxp, cyp, czp);
        mCenterNorm.push(fNorm.x, fNorm.y, fNorm.z, fNorm.x, fNorm.y, fNorm.z, fNorm.x, fNorm.y, fNorm.z);
        mCenterBox.expandByPoint(vA);
        mCenterBox.expandByPoint(vB);
        mCenterBox.expandByPoint(vC);
      }
    }
  });

  // --- Собираем меш РОДНОГО лобового стекла BMW M4 ---
  if (wsPos.length > 0 && !wsBox.isEmpty()) {
    const wsUvs = new Float32Array((wsPos.length / 3) * 2);
    const dx = Math.max(0.01, wsBox.max.x - wsBox.min.x);
    const dy = Math.max(0.01, wsBox.max.y - wsBox.min.y);
    for (let i = 0; i < wsPos.length; i += 3) {
      const vi = (i / 3) * 2;
      // u=0 слева (водитель +X), u=1 справа (пассажир -X); v=0 низ, v=1 верх!
      wsUvs[vi] = (wsBox.max.x - wsPos[i]) / dx;
      wsUvs[vi + 1] = (wsPos[i + 1] - wsBox.min.y) / dy;
    }
    const wsGeo = new THREE.BufferGeometry();
    wsGeo.setAttribute('position', new THREE.Float32BufferAttribute(wsPos, 3));
    wsGeo.setAttribute('normal', new THREE.Float32BufferAttribute(wsNorm, 3));
    wsGeo.setAttribute('uv', new THREE.BufferAttribute(wsUvs, 2));
    const wsMesh = new THREE.Mesh(wsGeo, cockpitMats.windshieldMat);
    wsMesh.renderOrder = 6;
    interiorGlassGroup.add(wsMesh);
  }

  // --- Собираем меш РОДНЫХ боковых окон BMW M4 ---
  if (sidePos.length > 0) {
    const sideUvs = new Float32Array((sidePos.length / 3) * 2);
    const boxAll = sideBoxL.clone().union(sideBoxR);
    const dz = Math.max(0.01, boxAll.max.z - boxAll.min.z);
    const dy = Math.max(0.01, boxAll.max.y - boxAll.min.y);
    for (let i = 0; i < sidePos.length; i += 3) {
      const vi = (i / 3) * 2;
      // u=0 спереди, u=1 сзади -> капли бегут назад по u!
      sideUvs[vi] = (boxAll.max.z - sidePos[i + 2]) / dz;
      sideUvs[vi + 1] = (sidePos[i + 1] - boxAll.min.y) / dy;
    }
    const sideGeo = new THREE.BufferGeometry();
    sideGeo.setAttribute('position', new THREE.Float32BufferAttribute(sidePos, 3));
    sideGeo.setAttribute('normal', new THREE.Float32BufferAttribute(sideNorm, 3));
    sideGeo.setAttribute('uv', new THREE.BufferAttribute(sideUvs, 2));
    const sideMesh = new THREE.Mesh(sideGeo, cockpitMats.sideWindowMat);
    sideMesh.renderOrder = 5;
    interiorGlassGroup.add(sideMesh);
  }

  // --- Заднее стекло ---
  if (rearPos.length > 0) {
    const rearGeo = new THREE.BufferGeometry();
    rearGeo.setAttribute('position', new THREE.Float32BufferAttribute(rearPos, 3));
    rearGeo.setAttribute('normal', new THREE.Float32BufferAttribute(rearNorm, 3));
    const rearMesh = new THREE.Mesh(
      rearGeo,
      new THREE.MeshStandardMaterial({
        color: 0x10161e,
        transparent: true,
        opacity: 0.24,
        roughness: 0.16,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    interiorGlassGroup.add(rearMesh);
  }

  // --- Вспомогательная сборка родного 3D-полотна зеркала с планарными UV ---
  const addNativeMirrorMesh = (
    pos: number[],
    norm: number[],
    box: THREE.Box3,
    mat: THREE.Material,
    insetScale: number,
  ) => {
    if (pos.length === 0 || box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const dx = Math.max(0.01, box.max.x - box.min.x);
    const dy = Math.max(0.01, box.max.y - box.min.y);
    const uvs = new Float32Array((pos.length / 3) * 2);
    const scaledPos = new Float32Array(pos.length);

    for (let i = 0; i < pos.length; i += 3) {
      // Слегка ужимаем полотно к центру (на 3–5%), чтобы оставалась аккуратная родная чёрная рамка корпуса!
      const sx = center.x + (pos[i] - center.x) * insetScale;
      const sy = center.y + (pos[i + 1] - center.y) * insetScale;
      const sz = pos[i + 2];
      scaledPos[i] = sx;
      scaledPos[i + 1] = sy;
      scaledPos[i + 2] = sz;

      const vi = (i / 3) * 2;
      // u=0 слева (+X), u=1 справа (-X); v=0 низ, v=1 верх
      uvs[vi] = THREE.MathUtils.clamp((box.max.x - pos[i]) / dx, 0, 1);
      uvs[vi + 1] = THREE.MathUtils.clamp((pos[i + 1] - box.min.y) / dy, 0, 1);
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(scaledPos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    const mesh = new THREE.Mesh(g, mat);
    mesh.renderOrder = 4;
    interiorGlassGroup.add(mesh);
  };

  addNativeMirrorMesh(mLeftPos, mLeftNorm, mLeftBox, cockpitMats.mirrorLeftMat, 0.90);
  addNativeMirrorMesh(mRightPos, mRightNorm, mRightBox, cockpitMats.mirrorRightMat, 0.90);
  addNativeMirrorMesh(mCenterPos, mCenterNorm, mCenterBox, cockpitMats.mirrorCenterMat, 0.93);

  carRoot.add(interiorGlassGroup);

  const wsDx = Math.max(0.1, wsBox.max.x - wsBox.min.x);
  const wsDyBox = Math.max(0.1, wsBox.max.y - wsBox.min.y);

  // Вычисляем ИСТИННЫЙ наклон и высоту стекла строго по центральной линии (|x| < 0.22),
  // чтобы сильный боковой изгиб стекла BMW M4 не завышал длину дворников и не уводил их внутрь салона!
  const centerPts: Array<{ y: number; z: number }> = [];
  for (let i = 0; i < wsPos.length; i += 3) {
    if (Math.abs(wsPos[i]) < 0.22) {
      centerPts.push({ y: wsPos[i + 1], z: wsPos[i + 2] });
    }
  }
  centerPts.sort((a, b) => a.y - b.y);
  let botY = wsBox.min.y;
  let botZ = wsBox.max.z;
  let topY = wsBox.max.y;
  let topZ = wsBox.min.z;
  if (centerPts.length >= 20) {
    const k = Math.min(18, Math.floor(centerPts.length / 4));
    botY = centerPts.slice(0, k).reduce((s, p) => s + p.y, 0) / k;
    botZ = centerPts.slice(0, k).reduce((s, p) => s + p.z, 0) / k;
    topY = centerPts.slice(-k).reduce((s, p) => s + p.y, 0) / k;
    topZ = centerPts.slice(-k).reduce((s, p) => s + p.z, 0) / k;
  }

  const trueDy = Math.max(0.15, topY - botY);
  const trueDz = Math.max(0.15, botZ - topZ);
  const windshieldSlantH = Math.hypot(trueDy, trueDz);
  // Чуть более вертикальный угол (-0.06 рад наружу от плоскости стекла), чтобы кончики щёток
  // при взмахе НИКОГДА не врезались внутрь стекла/потолка и оставались строго СНАРУЖИ!
  const avgTilt = Math.max(0.45, Math.atan2(trueDz, trueDy) - 0.06);

  // Точный Z внешней поверхности лобового у нижней кромки в точках крепления левого (u=0.08) и правого (u=0.49) дворников
  const sampleBottomZ = (targetU: number): number => {
    const targetX = wsBox.max.x - wsDx * targetU;
    let bestZ = botZ;
    let bestScore = Infinity;
    for (let i = 0; i < wsPos.length; i += 3) {
      const vx = wsPos[i];
      const vy = wsPos[i + 1];
      const vz = wsPos[i + 2];
      const ny = (vy - wsBox.min.y) / wsDyBox;
      if (ny > 0.14) continue;
      const score = Math.abs(vx - targetX) + ny * 0.35;
      if (score < bestScore) {
        bestScore = score;
        bestZ = vz;
      }
    }
    return bestZ;
  };

  // Выносим оси поводков строго СНАРУЖИ стекла (+3.6 см вперёд по Z, чуть ниже видимой кромки стекла)
  const wiperPivotLeft = new THREE.Vector3(
    wsBox.max.x - wsDx * 0.08,
    botY - 0.015,
    sampleBottomZ(0.08) + 0.038,
  );
  const wiperPivotRight = new THREE.Vector3(
    wsBox.max.x - wsDx * 0.49,
    botY - 0.015,
    sampleBottomZ(0.49) + 0.036,
  );

  const leftMirrorCenter = !mLeftBox.isEmpty()
    ? mLeftBox.getCenter(new THREE.Vector3())
    : new THREE.Vector3(0.95, 1.01, 0.42);
  const rightMirrorCenter = !mRightBox.isEmpty()
    ? mRightBox.getCenter(new THREE.Vector3())
    : new THREE.Vector3(-0.95, 1.01, 0.42);
  const centerMirrorBottom = !mCenterBox.isEmpty()
    ? new THREE.Vector3(
        (mCenterBox.min.x + mCenterBox.max.x) * 0.5,
        mCenterBox.min.y,
        (mCenterBox.min.z + mCenterBox.max.z) * 0.5,
      )
    : new THREE.Vector3(0, 1.19, 0.36);

  return {
    interiorGlassGroup,
    originalWindowMeshes,
    geoInfo: {
      windshieldBox: wsBox,
      windshieldTiltX: avgTilt,
      windshieldSlantH,
      wiperPivotLeft,
      wiperPivotRight,
      leftMirrorCenter,
      rightMirrorCenter,
      centerMirrorBottom,
      stats: {
        windshieldTris: wsPos.length / 9,
        sideWindowTris: sidePos.length / 9,
        leftMirrorTris: mLeftPos.length / 9,
        rightMirrorTris: mRightPos.length / 9,
        centerMirrorTris: mCenterPos.length / 9,
      },
    },
  };
}

/**
 * Загружает полноценную готовую 3D-модель BMW M4 Competition M Package (/models/bmw_m4.glb)
 * с родным детализированным 3D-салоном (торпеда, руль, приборка, двери, кресла, стойки, пол)!
 */
export function loadBmwM2Asset(
  scene: THREE.Scene,
  cockpitMats: CockpitMaterials,
  onLoaded?: () => void,
): BmwCarAsset {
  const root = new THREE.Group();
  root.name = 'bmw_m4_car_root';

  const modelHolder = new THREE.Group();
  modelHolder.name = 'bmw_m4_model_holder';
  root.add(modelHolder);

  const dimensions = new THREE.Vector3(1.92, 1.39, 4.79);
  const geoInfo: BmwGeometryInfo = {
    windshieldBox: new THREE.Box3(new THREE.Vector3(-0.7, 0.9, 0.4), new THREE.Vector3(0.7, 1.4, 0.95)),
    windshieldTiltX: 0.92,
    windshieldSlantH: 0.78,
    wiperPivotLeft: new THREE.Vector3(0.55, 0.92, 0.96),
    wiperPivotRight: new THREE.Vector3(0.0, 0.92, 0.99),
    leftMirrorCenter: new THREE.Vector3(0.95, 1.01, 0.42),
    rightMirrorCenter: new THREE.Vector3(-0.95, 1.01, 0.42),
    centerMirrorBottom: new THREE.Vector3(0, 1.19, 0.36),
    stats: { windshieldTris: 0, sideWindowTris: 0, leftMirrorTris: 0, rightMirrorTris: 0, centerMirrorTris: 0 },
  };

  const brakeMaterials: THREE.MeshPhysicalMaterial[] = [];
  const frontLightMaterials: THREE.MeshStandardMaterial[] = [];
  const windowMaterials: Array<THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial> = [];
  const dynamicEnvEntries: Array<{
    mat: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial;
    dayIntensity: number;
    nightBoost: number;
  }> = [];
  let activeDynamicEnvMap: THREE.Texture | null = null;
  let activeEnvNightFactor = 0;

  const applyDynamicEnvToEntries = () => {
    for (const entry of dynamicEnvEntries) {
      const changed = entry.mat.envMap !== activeDynamicEnvMap;
      entry.mat.envMap = activeDynamicEnvMap;
      entry.mat.envMapIntensity =
        entry.dayIntensity * (1.0 + activeEnvNightFactor * entry.nightBoost);
      if (changed) entry.mat.needsUpdate = true;
    }
  };
  let interiorGlassGroup: THREE.Group | null = null;
  let originalWindowMeshes: THREE.Mesh[] = [];
  let wheelRigs: WheelRig[] = [];
  let steeringRig: SteeringWheelRig | null = null;
  let currentSteerVis = 0;
  let lastBrakingState = false;
  let lastReversingState = false;
  let parkingLightsOn = false;
  let currentSeason: 'winter' | 'autumn' = 'winter';
  let currentPlateText = 'BMW M4';
  let plateEnabled = true;
  const wheelSnowUniform = { value: 0.72 }; // Базовое зимнее заснеживание шин (осенью строго 0.0!)

  // === ЗАДНИЙ 3D НОМЕРНОЙ ЗНАК (ЧЁРНЫЙ МЕТАЛЛ С ЖЁЛТЫМИ ТИСНЁНЫМИ БУКВАМИ, ДО 10 СИМВОЛОВ!) ===
  const plateCanvas = document.createElement('canvas');
  plateCanvas.width = 1024;
  plateCanvas.height = 220;
  const plateCtx = plateCanvas.getContext('2d')!;
  const plateTex = new THREE.CanvasTexture(plateCanvas);
  plateTex.colorSpace = THREE.SRGBColorSpace;
  plateTex.anisotropy = 16;

  const plateBumpCanvas = document.createElement('canvas');
  plateBumpCanvas.width = 1024;
  plateBumpCanvas.height = 220;
  const plateBumpCtx = plateBumpCanvas.getContext('2d')!;
  const plateBumpTex = new THREE.CanvasTexture(plateBumpCanvas);

  const plateFaceMat = new THREE.MeshStandardMaterial({
    map: plateTex,
    bumpMap: plateBumpTex,
    bumpScale: 0.0045,
    roughness: 0.38,
    metalness: 0.18,
    emissive: new THREE.Color(0xcfd5de),
    emissiveMap: plateTex,
    emissiveIntensity: 0.0,
    envMapIntensity: 0.9,
  });

  const plateFrameMat = new THREE.MeshStandardMaterial({
    color: 0x0b0d10,
    roughness: 0.58,
    metalness: 0.18,
    envMapIntensity: 0.55,
  });

  const plateGroup = new THREE.Group();
  plateGroup.name = 'bmw_rear_license_plate';
  // По умолчанию ориентирован строго назад (-Z)
  plateGroup.rotation.y = Math.PI;
  plateGroup.position.set(0, 0.76, -2.35);

  const frameMesh = new THREE.Mesh(new THREE.BoxGeometry(0.542, 0.126, 0.012), plateFrameMat);
  frameMesh.castShadow = true;
  frameMesh.receiveShadow = true;
  plateGroup.add(frameMesh);

  const faceMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.520, 0.112), plateFaceMat);
  faceMesh.position.set(0, 0, 0.0066);
  faceMesh.receiveShadow = true;
  plateGroup.add(faceMesh);

  // Два аккуратных тёмных винта крепления номера
  const boltGeo = new THREE.CylinderGeometry(0.0042, 0.0042, 0.0035, 8);
  boltGeo.rotateX(Math.PI / 2);
  for (const bx of [-0.215, 0.215]) {
    const bolt = new THREE.Mesh(boltGeo, plateFrameMat);
    bolt.position.set(bx, 0, 0.0078);
    plateGroup.add(bolt);
  }
  root.add(plateGroup);

  const redrawLicensePlate = (rawText: string, enabled: boolean) => {
    const cleaned = rawText.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 10).toUpperCase();
    currentPlateText = cleaned;
    plateEnabled = enabled;
    plateGroup.visible = enabled && cleaned.length > 0;
    if (!plateGroup.visible) return;

    const W = plateCanvas.width;
    const H = plateCanvas.height;

    // 1) Чёрная сатиновая пластина с тонким жёлтым кантом по периметру
    plateCtx.fillStyle = '#0c0e12';
    plateCtx.fillRect(0, 0, W, H);
    const sheen = plateCtx.createLinearGradient(0, 0, 0, H);
    sheen.addColorStop(0, 'rgba(255,255,255,0.06)');
    sheen.addColorStop(0.45, 'rgba(255,255,255,0.0)');
    sheen.addColorStop(1, 'rgba(0,0,0,0.22)');
    plateCtx.fillStyle = sheen;
    plateCtx.fillRect(0, 0, W, H);

    plateCtx.strokeStyle = '#d4a91e';
    plateCtx.lineWidth = 9;
    plateCtx.beginPath();
    plateCtx.roundRect(14, 14, W - 28, H - 28, 16);
    plateCtx.stroke();

    // 2) Карта рельефа тиснения (bumpMap)
    plateBumpCtx.fillStyle = '#606060';
    plateBumpCtx.fillRect(0, 0, W, H);
    plateBumpCtx.strokeStyle = '#d8d8d8';
    plateBumpCtx.lineWidth = 12;
    plateBumpCtx.beginPath();
    plateBumpCtx.roundRect(14, 14, W - 28, H - 28, 16);
    plateBumpCtx.stroke();

    // 3) Крупные чёткие ярко-жёлтые тиснёные буквы (авто-подбор ширины под 1..10 символов!)
    const fontFamily = '"Bahnschrift", "Arial Narrow", "Segoe UI", Impact, sans-serif';
    let fontSize = cleaned.length <= 6 ? 136 : cleaned.length <= 8 ? 118 : 100;
    plateCtx.font = `900 ${fontSize}px ${fontFamily}`;
    const maxTextW = W - 96;
    const measuredW = plateCtx.measureText(cleaned).width;
    if (measuredW > maxTextW) {
      fontSize = Math.max(58, Math.floor(fontSize * (maxTextW / measuredW)));
    }

    plateCtx.font = `900 ${fontSize}px ${fontFamily}`;
    plateCtx.textAlign = 'center';
    plateCtx.textBaseline = 'middle';

    // Лёгкая тень тиснёного рельефа под жёлтыми буквами
    plateCtx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    plateCtx.fillText(cleaned, W * 0.5 + 3, H * 0.54 + 4);
    plateCtx.fillStyle = '#e5ba22';
    plateCtx.fillText(cleaned, W * 0.5, H * 0.54);

    plateBumpCtx.font = `900 ${fontSize}px ${fontFamily}`;
    plateBumpCtx.textAlign = 'center';
    plateBumpCtx.textBaseline = 'middle';
    plateBumpCtx.fillStyle = '#f2f2f2';
    plateBumpCtx.fillText(cleaned, W * 0.5, H * 0.54);

    plateTex.needsUpdate = true;
    plateBumpTex.needsUpdate = true;
  };
  redrawLicensePlate(currentPlateText, plateEnabled);

  // 2 направленных назад стоп-прожектора (чистый карминово-красный свет на снег позади кормы!)
  const brakeGlowLights: THREE.SpotLight[] = [];
  for (const sx of [-0.66, 0.66]) {
    const bl = new THREE.SpotLight(0xff000a, 0, 12.0, Math.PI * 0.40, 0.90, 1.45);
    bl.position.set(sx, 0.78, -2.46);
    bl.target.position.set(sx * 1.18, 0.0, -7.8);
    root.add(bl);
    root.add(bl.target);
    brakeGlowLights.push(bl);
  }

  // 2 холодно-белых прожектора заднего хода (ярко освещают снег позади авто при включении R!)
  const reverseLights: THREE.SpotLight[] = [];
  for (const sx of [-0.52, 0.52]) {
    const rl = new THREE.SpotLight(0xeef6ff, 0, 20.0, Math.PI * 0.44, 0.90, 1.38);
    rl.position.set(sx, 0.80, -2.46);
    rl.target.position.set(sx * 1.15, 0.0, -10.5);
    root.add(rl);
    root.add(rl.target);
    reverseLights.push(rl);
  }

  // Мягкие оптические рассеянные блики строго по центру стёкол задних фонарей BMW M4 (авто-привязка к реальным вершинам фар после загрузки GLB!)
  const flarePlaneGeo = new THREE.PlaneGeometry(1, 1);
  const tailFlareMats: THREE.ShaderMaterial[] = [];
  const tailFlareMeshes: THREE.Mesh[] = [];
  for (const sx of [-0.62, 0.62]) {
    const emitDir = new THREE.Vector3(Math.sign(sx) * 0.24, 0.02, -0.97);
    const fm = createTailFlareMaterial(0xff000a, 0.72, 0.30, false, emitDir);
    const mesh = new THREE.Mesh(flarePlaneGeo, fm);
    mesh.position.set(sx, 0.89, -2.18);
    mesh.renderOrder = 5;
    root.add(mesh);
    tailFlareMats.push(fm);
    tailFlareMeshes.push(mesh);
  }
  // Верхний центральный стоп-сигнал строго на красной LED-полоске под крышей (позиция уточняется по геометрии!)
  const highStopFlareMat = createTailFlareMaterial(0xff0008, 0.42, 0.12, false, new THREE.Vector3(0, 0.22, -0.97));
  const highStopFlareMesh = new THREE.Mesh(flarePlaneGeo, highStopFlareMat);
  highStopFlareMesh.position.set(0.0, 1.24, -1.25);
  highStopFlareMesh.renderOrder = 5;
  root.add(highStopFlareMesh);

  // Белые рассеянные блики фонарей заднего хода строго в секции R рядом с внутренним краем фонаря
  const reverseFlareMats: THREE.ShaderMaterial[] = [];
  const reverseFlareMeshes: THREE.Mesh[] = [];
  for (const sx of [-0.46, 0.46]) {
    const rfm = createTailFlareMaterial(0xf2f8ff, 0.48, 0.20, true, new THREE.Vector3(Math.sign(sx) * 0.12, 0, -0.99));
    const mesh = new THREE.Mesh(flarePlaneGeo, rfm);
    mesh.position.set(sx, 0.89, -2.20);
    mesh.renderOrder = 5;
    root.add(mesh);
    reverseFlareMats.push(rfm);
    reverseFlareMeshes.push(mesh);
  }

  const syncRearLightAppearance = () => {
    const braking = lastBrakingState;
    const reversing = lastReversingState;
    for (const m of brakeMaterials) {
      if (braking) {
        // Пиковая точка чистого насыщенного ЯРКО-КРАСНОГО в ACES Filmic (G=0, без выгорания в оранжевый/лососевый!)
        m.emissive.setRGB(1.0, 0.0, 0.008);
        m.emissiveIntensity = 1.15;
      } else if (parkingLightsOn) {
        // В сумерках / ночью — насыщенный тёмно-бордовый габарит под глянцевым стеклом
        m.emissive.setRGB(0.62, 0.0, 0.010);
        m.emissiveIntensity = 0.36;
      } else {
        // Днём / на рассвете / на закате, когда не горят — богатый тёмно-бордовый поликарбонат/стекло (НЕ ярко-красный и НЕ серый!)
        m.emissive.setRGB(0.42, 0.0, 0.012);
        m.emissiveIntensity = 0.18;
      }
    }
    for (const l of brakeGlowLights) {
      l.intensity = braking ? 9.5 : parkingLightsOn ? 0.38 : 0.0;
    }
    for (const fm of tailFlareMats) {
      fm.uniforms.uOpacity.value = braking ? 0.60 : parkingLightsOn ? 0.10 : 0.0;
    }
    highStopFlareMat.uniforms.uOpacity.value = braking ? 0.48 : 0.0;

    for (const rl of reverseLights) {
      rl.intensity = reversing ? 20.0 : 0.0;
    }
    for (const rfm of reverseFlareMats) {
      rfm.uniforms.uOpacity.value = reversing ? 0.72 : 0.0;
    }
    // Ночью — едва заметная приглушённая штатная подсветка номера (без «неонового» свечения!), днём — полностью выключена
    plateFaceMat.emissiveIntensity = parkingLightsOn ? 0.055 : 0.0;
  };

  // === ВЫРАЗИТЕЛЬНЫЙ ВЫБРОС СНЕГА ИЗ-ПОД КОЛЁС (как в «−34°»): 1800 чётких снежных комков/хлопьев с объёмной тенью + 340 струй морозной пудры! ===
  const flakeCount = 1800;
  const flakePos = new Float32Array(flakeCount * 3);
  const flakeSize = new Float32Array(flakeCount);
  const flakeAlpha = new Float32Array(flakeCount);
  const flakeVel: THREE.Vector3[] = [];
  const flakeLife = new Float32Array(flakeCount);
  const flakeMaxLife = new Float32Array(flakeCount);
  const flakeBaseSize = new Float32Array(flakeCount);
  for (let i = 0; i < flakeCount; i++) {
    flakePos[i * 3 + 1] = -999;
    flakeVel.push(new THREE.Vector3());
    flakeLife[i] = 0;
    flakeMaxLife[i] = 1;
    flakeSize[i] = 0;
    flakeAlpha[i] = 0;
    flakeBaseSize[i] = 0.09;
  }
  const flakeGeo = new THREE.BufferGeometry();
  flakeGeo.setAttribute('position', new THREE.BufferAttribute(flakePos, 3));
  flakeGeo.setAttribute('aSize', new THREE.BufferAttribute(flakeSize, 1));
  flakeGeo.setAttribute('aAlpha', new THREE.BufferAttribute(flakeAlpha, 1));

  // Кастомный шейдер снежных комков/крупинок с ЧЕСТНЫМ ночным освещением (не светится белым прожектором в темноте!)
  const flakeMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uNightFactor: { value: 0.0 },
      uLampLight: { value: 0.0 },
      uAutumn: { value: 0.0 },
      uDrySmoke: { value: 0.0 },
      uCarRearPos: { value: new THREE.Vector3() },
    },
    vertexShader: `
      attribute float aSize;
      attribute float aAlpha;
      uniform float uPixelRatio;
      uniform vec3 uCarRearPos;
      varying float vAlpha;
      varying float vSeed;
      varying float vRearTailGlow;
      void main() {
        vAlpha = aAlpha;
        vSeed = fract(sin(dot(position.xz, vec2(12.9898, 78.233))) * 43758.5453);
        float dRear = length(position - uCarRearPos);
        vRearTailGlow = smoothstep(3.6, 0.5, dRear);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        float dist = max(0.35, -mvPos.z);
        gl_PointSize = clamp((aSize * 460.0 * uPixelRatio) / dist, 2.5, 20.0);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uNightFactor;
      uniform float uLampLight;
      varying float vAlpha;
      varying float vSeed;
      varying float vRearTailGlow;
      void main() {
        if (vAlpha < 0.01) discard;
        vec2 p = gl_PointCoord - 0.5;
        float ang = atan(p.y, p.x);
        float r = length(p) * (1.0 + 0.08 * sin(ang * 4.0 + vSeed * 12.0) + 0.05 * cos(ang * 7.0 - vSeed * 9.0));
        if (r > 0.5) discard;
        float mask = smoothstep(0.5, 0.16, r);
        float shade = clamp(0.55 - p.y * 0.95, 0.0, 1.0);
        vec3 dayCol = mix(vec3(0.72, 0.81, 0.92), vec3(0.96, 0.98, 1.0), shade);
        // Ночью снег из-под колёс не превращается в светлые «конфетти» в салонном зеркале — сдержанный зимний шлейф с мягким отсветом фонаря и габаритов!
        vec3 nightBase = mix(vec3(0.06, 0.08, 0.12), vec3(0.11, 0.14, 0.20), shade);
        vec3 nightLamp = vec3(0.32, 0.28, 0.22) * clamp(uLampLight, 0.0, 1.0);
        vec3 tailRed = vec3(0.16, 0.025, 0.02) * vRearTailGlow;
        vec3 snowCol = mix(dayCol, nightBase + nightLamp + tailRed, uNightFactor);
        float nightAlphaMul = mix(1.0, 0.42 + clamp(uLampLight, 0.0, 1.0) * 0.22, uNightFactor);
        gl_FragColor = vec4(snowCol, mask * vAlpha * nightAlphaMul);
      }
    `,
  });
  const flakePoints = new THREE.Points(flakeGeo, flakeMat);
  flakePoints.frustumCulled = false;
  flakePoints.renderOrder = 3;
  scene.add(flakePoints);
  let flakeCursor = 0;
  let flakeAcc = 0;

  // Струи воздушной снежной пудры вокруг буксующих колёс (яркий белый морозный шлейф, НЕ серый дым!)
  const mistCount = 340;
  const mistPos = new Float32Array(mistCount * 3);
  const mistSize = new Float32Array(mistCount);
  const mistAlpha = new Float32Array(mistCount);
  const mistVel: THREE.Vector3[] = [];
  const mistLife = new Float32Array(mistCount);
  const mistMaxLife = new Float32Array(mistCount);
  for (let i = 0; i < mistCount; i++) {
    mistPos[i * 3 + 1] = -999;
    mistVel.push(new THREE.Vector3());
    mistLife[i] = 0;
    mistMaxLife[i] = 1;
    mistSize[i] = 0;
    mistAlpha[i] = 0;
  }
  const mistGeo = new THREE.BufferGeometry();
  mistGeo.setAttribute('position', new THREE.BufferAttribute(mistPos, 3));
  mistGeo.setAttribute('aSize', new THREE.BufferAttribute(mistSize, 1));
  mistGeo.setAttribute('aAlpha', new THREE.BufferAttribute(mistAlpha, 1));

  const mistMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uMap: { value: createSnowPuffTexture() },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uNightFactor: { value: 0.0 },
      uLampLight: { value: 0.0 },
      uAutumn: { value: 0.0 },
      uDrySmoke: { value: 0.0 },
      uCarRearPos: { value: new THREE.Vector3() },
    },
    vertexShader: `
      attribute float aSize;
      attribute float aAlpha;
      uniform float uPixelRatio;
      uniform vec3 uCarRearPos;
      varying float vAlpha;
      varying float vRearTailGlow;
      void main() {
        vAlpha = aAlpha;
        float dRear = length(position - uCarRearPos);
        vRearTailGlow = smoothstep(4.2, 0.6, dRear);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        float dist = max(0.55, -mvPos.z);
        gl_PointSize = clamp((aSize * 400.0 * uPixelRatio) / dist, 4.0, 62.0);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform float uNightFactor;
      uniform float uLampLight;
      uniform float uAutumn;
      uniform float uDrySmoke;
      varying float vAlpha;
      varying float vRearTailGlow;
      void main() {
        if (vAlpha < 0.005) discard;
        vec4 tex = texture2D(uMap, gl_PointCoord);
        vec3 snowDayCol = mix(vec3(0.82, 0.89, 0.96), vec3(0.96, 0.98, 1.0), smoothstep(0.65, 0.2, gl_PointCoord.y));
        vec3 rainDayCol = vec3(0.64, 0.70, 0.76);
        vec3 drySmokeCol = vec3(0.80, 0.82, 0.86);
        vec3 dayCol = mix(mix(snowDayCol, rainDayCol, uAutumn), drySmokeCol, uDrySmoke);
        vec3 nightCol = vec3(0.07, 0.09, 0.14)
                      + vec3(0.26, 0.23, 0.18) * clamp(uLampLight, 0.0, 1.0)
                      + vec3(0.14, 0.02, 0.015) * vRearTailGlow;
        vec3 col = mix(dayCol, nightCol, uNightFactor);
        float nightAlpha = mix(1.0, 0.34 + clamp(uLampLight, 0.0, 1.0) * 0.22, uNightFactor);
        float seasonAlpha = mix(mix(1.0, 0.34, uAutumn), 0.72, uDrySmoke);
        gl_FragColor = vec4(col, tex.a * vAlpha * nightAlpha * seasonAlpha);
      }
    `,
  });
  const mistPoints = new THREE.Points(mistGeo, mistMat);
  mistPoints.frustumCulled = false;
  mistPoints.renderOrder = 2;
  scene.add(mistPoints);
  let mistCursor = 0;
  let mistAcc = 0;
  let dryDriftSmoke = false;

  // Компактный пул искр (160 шт.) при скольжении кузова BMW M4 о металлический отбойник
  const sparkCount = 160;
  const sparkPos = new Float32Array(sparkCount * 3);
  const sparkAlpha = new Float32Array(sparkCount);
  const sparkVel: THREE.Vector3[] = [];
  const sparkLife = new Float32Array(sparkCount);
  const sparkMaxLife = new Float32Array(sparkCount);
  for (let i = 0; i < sparkCount; i++) {
    sparkPos[i * 3 + 1] = -999;
    sparkAlpha[i] = 0;
    sparkVel.push(new THREE.Vector3());
    sparkLife[i] = 0;
    sparkMaxLife[i] = 1;
  }
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
  sparkGeo.setAttribute('aAlpha', new THREE.BufferAttribute(sparkAlpha, 1));
  const sparkMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    },
    vertexShader: `
      attribute float aAlpha;
      uniform float uPixelRatio;
      varying float vAlpha;
      void main() {
        vAlpha = aAlpha;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        float dist = max(0.4, -mvPos.z);
        gl_PointSize = clamp((0.065 * 460.0 * uPixelRatio) / dist, 2.0, 9.0);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      varying float vAlpha;
      void main() {
        if (vAlpha < 0.01) discard;
        vec2 p = gl_PointCoord - 0.5;
        float r = length(p) * 2.0;
        if (r > 1.0) discard;
        float core = exp(-r * r * 5.0);
        vec3 col = mix(vec3(1.0, 0.55, 0.12), vec3(1.0, 0.96, 0.80), core);
        gl_FragColor = vec4(col * vAlpha * 1.8, (1.0 - r) * vAlpha);
      }
    `,
  });
  const sparkPoints = new THREE.Points(sparkGeo, sparkMat);
  sparkPoints.frustumCulled = false;
  sparkPoints.renderOrder = 6;
  scene.add(sparkPoints);
  let sparkCursor = 0;
  let sparkAcc = 0;

  const asset: BmwCarAsset = {
    root,
    modelHolder,
    ready: false,
    dimensions,
    geoInfo,
    inspectMeshes() {
      const out: Array<{ name: string; parent: string; mat: string; min: number[]; max: number[] }> = [];
      root.updateMatrixWorld(true);
      const inv = root.matrixWorld.clone().invert();
      const b = new THREE.Box3();
      modelHolder.traverse((o) => {
        if (o instanceof THREE.Mesh && o.visible) {
          b.setFromObject(o);
          b.applyMatrix4(inv);
          const m = Array.isArray(o.material) ? o.material[0] : o.material;
          out.push({
            name: o.name,
            parent: o.parent?.name || '',
            mat: m?.name || '',
            min: [Number(b.min.x.toFixed(2)), Number(b.min.y.toFixed(2)), Number(b.min.z.toFixed(2))],
            max: [Number(b.max.x.toFixed(2)), Number(b.max.y.toFixed(2)), Number(b.max.z.toFixed(2))],
          });
        }
      });
      return out;
    },
    setBraking(braking: boolean, reversing = false) {
      lastBrakingState = braking;
      lastReversingState = reversing;
      syncRearLightAppearance();
    },
    setLights(on: boolean) {
      parkingLightsOn = on;
      for (const m of frontLightMaterials) {
        m.emissive.setHex(0xfff4df);
        m.emissiveIntensity = on ? 2.8 : 0.12;
      }
      syncRearLightAppearance();
    },
    setSeason(season: 'winter' | 'autumn') {
      currentSeason = season;
      mistMat.uniforms.uAutumn.value = season === 'autumn' ? 1.0 : 0.0;
      if (season === 'autumn') {
        wheelSnowUniform.value = 0.0;
        flakePoints.visible = false;
      } else {
        wheelSnowUniform.value = 0.72;
        flakePoints.visible = true;
      }
    },
    setDryDriftSmoke(enabled: boolean) {
      dryDriftSmoke = enabled;
      mistMat.uniforms.uDrySmoke.value = enabled ? 1.0 : 0.0;
    },
    emitBarrierSparks(carPos, carHeading, side, intensity, dt) {
      const fx = -Math.sin(carHeading);
      const fz = Math.cos(carHeading);
      const rx = -Math.cos(carHeading);
      const rz = -Math.sin(carHeading);
      sparkAcc += (85 + intensity * 260) * dt;
      while (sparkAcc >= 1) {
        sparkAcc -= 1;
        const i = sparkCursor;
        sparkCursor = (sparkCursor + 1) % sparkCount;
        const fwdOff = (Math.random() - 0.5) * 2.4;
        const latOff = side * 0.96;
        sparkPos[i * 3] = carPos.x + fx * fwdOff + rx * latOff;
        sparkPos[i * 3 + 1] = carPos.y + 0.48 + Math.random() * 0.22;
        sparkPos[i * 3 + 2] = carPos.z + fz * fwdOff + rz * latOff;
        const backSpd = 6.0 + intensity * 14.0 + Math.random() * 5.0;
        const outSpd = -side * (1.2 + Math.random() * 2.6);
        sparkVel[i].set(
          -fx * backSpd + rx * outSpd + (Math.random() - 0.5) * 2.2,
          1.4 + Math.random() * 3.4,
          -fz * backSpd + rz * outSpd + (Math.random() - 0.5) * 2.2,
        );
        const maxL = 0.16 + Math.random() * 0.18;
        sparkLife[i] = maxL;
        sparkMaxLife[i] = maxL;
        sparkAlpha[i] = 1.0;
      }
    },
    setLicensePlate(text: string, enabled = true) {
      redrawLicensePlate(text, enabled);
    },
    setInteriorMode(inside: boolean) {
      // В режиме салона скрываем исходное единое стекло Object_25 и включаем наши родные
      // разделённые 3D-стёкла (лобовое с каплями/разводами, боковые окна с каплями и 3 живых зеркала)!
      if (interiorGlassGroup) {
        interiorGlassGroup.visible = inside;
      }
      for (const m of originalWindowMeshes) {
        m.visible = !inside;
      }
      for (const mat of windowMaterials) {
        mat.transparent = true;
        mat.opacity = 0.42;
        mat.depthWrite = false;
      }
    },
    setDynamicEnvMap(envMap: THREE.Texture | null, nightFactor = 0) {
      activeDynamicEnvMap = envMap;
      activeEnvNightFactor = THREE.MathUtils.clamp(nightFactor, 0, 1);
      applyDynamicEnvToEntries();
    },
    setReflectionCaptureMode: (() => {
      let saved: { flakes: boolean; mist: boolean; sparks: boolean } | null = null;
      return (capturing: boolean) => {
        if (capturing) {
          saved = {
            flakes: flakePoints.visible,
            mist: mistPoints.visible,
            sparks: sparkPoints.visible,
          };
          flakePoints.visible = false;
          mistPoints.visible = false;
          sparkPoints.visible = false;
        } else if (saved) {
          flakePoints.visible = saved.flakes;
          mistPoints.visible = saved.mist;
          sparkPoints.visible = saved.sparks;
          saved = null;
        }
      };
    })(),
    updateWheels(frontSpinRad: number, rearSpinRad: number, frontSteerRad: number) {
      for (const rig of wheelRigs) {
        if (rig.isFront) {
          rig.steerPivot.rotation.y = -frontSteerRad;
          rig.spinPivot.rotation.x = frontSpinRad;
        } else {
          rig.spinPivot.rotation.x = rearSpinRad;
        }
      }
    },
    updateSteeringWheel(steerAngle: number, dt: number) {
      if (!steeringRig) return;
      // Реалистичный раллийный выворот BMW M4 (±125° = ±2.18 рад) строго вокруг оси рулевой колонки!
      const target = -steerAngle * 2.18;
      currentSteerVis += (target - currentSteerVis) * Math.min(1, dt * 14);
      steeringRig.pivot.quaternion.setFromAxisAngle(steeringRig.axis, currentSteerVis);
    },
    updateEffects(
      carPos,
      carHeading,
      speedMs,
      driftIntensity,
      snowDepth,
      dt,
      rearWheelSlip = 0,
      nightFactor = 0,
      lampLight = 0,
    ) {
      const fx = -Math.sin(carHeading);
      const fz = Math.cos(carHeading);
      const rx = -Math.cos(carHeading);
      const rz = -Math.sin(carHeading);

      // Плавное налипание снега на шинах (ТОЛЬКО зимой; осенью колёса чистые и мокрые, 0 снега!)
      if (currentSeason === 'autumn') {
        wheelSnowUniform.value = 0.0;
        flakePoints.visible = false;
      } else {
        flakePoints.visible = true;
        const targetWheelSnow = THREE.MathUtils.clamp(0.68 + snowDepth * 0.45 + driftIntensity * 0.18, 0.68, 1.0);
        wheelSnowUniform.value += (targetWheelSnow - wheelSnowUniform.value) * Math.min(1, dt * (snowDepth > 0.05 ? 2.8 : 0.25));
      }

      // Передаём честное освещение (ночь/фонарь/задние габариты) в шейдеры выброса снега из-под колёс!
      flakeMat.uniforms.uNightFactor.value = nightFactor;
      flakeMat.uniforms.uLampLight.value = lampLight;
      flakeMat.uniforms.uCarRearPos.value.set(carPos.x - fx * 2.2, carPos.y + 0.72, carPos.z - fz * 2.2);
      mistMat.uniforms.uNightFactor.value = nightFactor;
      mistMat.uniforms.uLampLight.value = lampLight;
      mistMat.uniforms.uCarRearPos.value.copy(flakeMat.uniforms.uCarRearPos.value);

      // 1) МОЩНЫЙ ФОНТАН ЧЁТКИХ СНЕЖНЫХ КОМКОВ И ХЛОПЬЕВ ИЗ-ПОД КОЛЁС (только зимой! Осенью — водяная пыль!)
      const inBankSpin = snowDepth > 0.04 && rearWheelSlip > 0.05;
      const snowRooster = inBankSpin ? rearWheelSlip * (520 + snowDepth * 950) : 0;
      const roadKickup =
        speedMs > 2.2
          ? speedMs * 4.5 + driftIntensity * 420 + snowDepth * speedMs * 62.0
          : 0;
      const flakeRate = currentSeason === 'autumn' ? 0 : Math.min(1550, roadKickup + snowRooster);
      flakeAcc += flakeRate * dt;

      while (flakeAcc >= 1) {
        flakeAcc -= 1;
        const side = flakeCursor % 2 === 0 ? 1 : -1;
        // В сугробе снег летит и из-под задних колёс высоким фонтаном (3-4 м вверх!), и сбоку мимо окон/зеркал, и от переднего бампера!
        const fromFront = snowDepth > 0.08 && (speedMs > 2.2 || rearWheelSlip > 0.25) && flakeCursor % 4 === 0;
        const fwdOff = fromFront ? (speedMs > 2.2 ? 1.55 : 0.25) : -1.52;
        const latOff = side * (fromFront ? 0.98 : 0.90) + (Math.random() - 0.5) * 0.28;

        flakePos[flakeCursor * 3] = carPos.x + fx * fwdOff + rx * latOff;
        flakePos[flakeCursor * 3 + 1] = carPos.y + 0.14 + Math.random() * 0.20;
        flakePos[flakeCursor * 3 + 2] = carPos.z + fz * fwdOff + rz * latOff;

        // На ровной дороге — мелкий низкий шлейф (не загораживает зеркало!), в сугробе/дрифте — крупные сочные комья!
        const activeThrow = Math.max(driftIntensity, snowDepth * 1.4);
        const isChunk = Math.random() < (0.10 + activeThrow * 0.32);
        const sz = isChunk ? 0.075 + Math.random() * 0.075 : 0.036 + Math.random() * 0.036;
        flakeBaseSize[flakeCursor] = sz;
        flakeSize[flakeCursor] = sz;

        const backJet = fromFront
          ? -speedMs * 0.05 + (Math.random() - 0.5) * 2.4
          : speedMs * 0.26 + 2.8 + rearWheelSlip * (6.2 + snowDepth * 7.5);
        const sideJet = fromFront
          ? side * (2.4 + speedMs * 0.16 + rearWheelSlip * 2.2 + Math.random() * 2.2)
          : side * (0.9 + driftIntensity * 2.4 + snowDepth * 2.6) + (Math.random() - 0.5) * 2.4;
        const upJet =
          (fromFront ? 2.4 : 0.85 + activeThrow * 1.9) +
          Math.random() * (1.2 + activeThrow * 2.6) +
          snowDepth * (2.8 + rearWheelSlip * 4.0);

        flakeVel[flakeCursor].set(
          -fx * backJet + rx * sideJet + (Math.random() - 0.5) * 1.8,
          upJet,
          -fz * backJet + rz * sideJet + (Math.random() - 0.5) * 1.8,
        );
        const maxL = 0.60 + Math.random() * 0.68;
        flakeLife[flakeCursor] = maxL;
        flakeMaxLife[flakeCursor] = maxL;
        flakeAlpha[flakeCursor] = 0.96;
        flakeCursor = (flakeCursor + 1) % flakeCount;
      }

      // 2) ВОЗДУШНАЯ СНЕЖНАЯ ПУДРА (зимой) / ВОДЯНОЙ ШЛЕЙФ (мокрый асфальт) / СИЗЫЙ ДЫМ РЕЗИНЫ (сухой серпантин!)
      const dryActive = dryDriftSmoke && speedMs > 2.5 && (driftIntensity > 0.20 || rearWheelSlip > 0.30);
      const mistRate = dryActive
        ? Math.min(220, 45 + driftIntensity * 140 + rearWheelSlip * 120)
        : currentSeason === 'autumn'
          ? Math.min(195, speedMs > 5.0 ? (speedMs - 4.0) * 4.5 + driftIntensity * 70 + rearWheelSlip * 45 : 0)
          : Math.min(
              260,
              (speedMs > 2.5 ? speedMs * 2.4 + driftIntensity * 72 + snowDepth * speedMs * 11.0 : 0) +
                (snowDepth > 0.05 ? rearWheelSlip * (110 + snowDepth * 140) : 0),
            );
      mistAcc += mistRate * dt;
      while (mistAcc >= 1) {
        mistAcc -= 1;
        const side = mistCursor % 2 === 0 ? 1 : -1;
        const fromFront = snowDepth > 0.14 && speedMs > 3.5 && mistCursor % 4 === 0;
        const fwdOff = fromFront ? 1.55 : -1.56;
        mistPos[mistCursor * 3] = carPos.x + fx * fwdOff + rx * (side * 0.92);
        mistPos[mistCursor * 3 + 1] = carPos.y + 0.28 + Math.random() * 0.20;
        mistPos[mistCursor * 3 + 2] = carPos.z + fz * fwdOff + rz * (side * 0.92);

        const backJet = fromFront ? speedMs * 0.08 : speedMs * 0.24 + 2.4 + rearWheelSlip * 5.2;
        const sideJet = side * (fromFront ? 2.6 : 1.0 + driftIntensity * 2.0 + snowDepth * 1.8);
        mistVel[mistCursor].set(
          -fx * backJet + rx * sideJet + (Math.random() - 0.5) * 2.0,
          1.8 + Math.random() * 2.6 + snowDepth * (2.2 + rearWheelSlip * 2.4),
          -fz * backJet + rz * sideJet + (Math.random() - 0.5) * 2.0,
        );
        const maxL = 0.62 + Math.random() * 0.55;
        mistLife[mistCursor] = maxL;
        mistMaxLife[mistCursor] = maxL;
        mistSize[mistCursor] = 0.36;
        mistAlpha[mistCursor] = 0.0;
        mistCursor = (mistCursor + 1) % mistCount;
      }

      // Интегрируем чёткие снежные хлопья с реальной параболой падения и воздушным торможением
      const fPosAttr = flakeGeo.getAttribute('position') as THREE.BufferAttribute;
      const fSizeAttr = flakeGeo.getAttribute('aSize') as THREE.BufferAttribute;
      const fAlphaAttr = flakeGeo.getAttribute('aAlpha') as THREE.BufferAttribute;
      const airDrag = Math.exp(-dt * 1.45);

      for (let i = 0; i < flakeCount; i++) {
        if (flakeLife[i] > 0) {
          flakeLife[i] -= dt;
          if (flakeLife[i] <= 0) {
            flakePos[i * 3 + 1] = -999;
            flakeAlpha[i] = 0;
          } else {
            const frac = flakeLife[i] / flakeMaxLife[i]; // 1 -> 0
            flakeVel[i].y -= 9.8 * dt;
            flakeVel[i].x *= airDrag;
            flakeVel[i].z *= airDrag;
            flakePos[i * 3] += flakeVel[i].x * dt;
            flakePos[i * 3 + 1] += flakeVel[i].y * dt;
            flakePos[i * 3 + 2] += flakeVel[i].z * dt;
            // Плавное исчезновение в конце полёта
            flakeAlpha[i] = Math.min(0.95, frac * 2.2) * (0.78 + 0.22 * frac);
            flakeSize[i] = flakeBaseSize[i] * (0.85 + 0.35 * (1 - frac));
          }
        }
      }
      fPosAttr.needsUpdate = true;
      fSizeAttr.needsUpdate = true;
      fAlphaAttr.needsUpdate = true;

      // Интегрируем тончайшую морозную дымку (макс. непрозрачность 0.21 — никакого серого дыма!)
      const mPosAttr = mistGeo.getAttribute('position') as THREE.BufferAttribute;
      const mSizeAttr = mistGeo.getAttribute('aSize') as THREE.BufferAttribute;
      const mAlphaAttr = mistGeo.getAttribute('aAlpha') as THREE.BufferAttribute;
      const mistDrag = Math.exp(-dt * 2.2);

      for (let i = 0; i < mistCount; i++) {
        if (mistLife[i] > 0) {
          mistLife[i] -= dt;
          if (mistLife[i] <= 0) {
            mistPos[i * 3 + 1] = -999;
            mistAlpha[i] = 0;
          } else {
            const frac = mistLife[i] / mistMaxLife[i]; // 1 -> 0
            const age = 1 - frac;
            mistVel[i].y -= 1.6 * dt;
            mistVel[i].multiplyScalar(mistDrag);
            mistPos[i * 3] += mistVel[i].x * dt;
            mistPos[i * 3 + 1] += mistVel[i].y * dt;
            mistPos[i * 3 + 2] += mistVel[i].z * dt;
            // Быстро появляется и рассеивается (яркая воздушная пудра с пиком alpha = 0.32 — НЕ серый дым!)
            const env = Math.min(1, age * 5.0) * frac * frac;
            mistAlpha[i] = env * 0.32;
            mistSize[i] = 0.36 + age * 0.68;
          }
        }
      }
      mPosAttr.needsUpdate = true;
      mSizeAttr.needsUpdate = true;
      mAlphaAttr.needsUpdate = true;

      // Интегрируем короткоживущие металлические искры при касании отбойника
      const sPosAttr = sparkGeo.getAttribute('position') as THREE.BufferAttribute;
      const sAlphaAttr = sparkGeo.getAttribute('aAlpha') as THREE.BufferAttribute;
      for (let i = 0; i < sparkCount; i++) {
        if (sparkLife[i] > 0) {
          sparkLife[i] -= dt;
          if (sparkLife[i] <= 0) {
            sparkPos[i * 3 + 1] = -999;
            sparkAlpha[i] = 0;
          } else {
            sparkVel[i].y -= 14.0 * dt;
            sparkPos[i * 3] += sparkVel[i].x * dt;
            sparkPos[i * 3 + 1] += sparkVel[i].y * dt;
            sparkPos[i * 3 + 2] += sparkVel[i].z * dt;
            sparkAlpha[i] = Math.min(1, (sparkLife[i] / sparkMaxLife[i]) * 1.4);
          }
        }
      }
      sPosAttr.needsUpdate = true;
      sAlphaAttr.needsUpdate = true;
    },
  };

  // === ЗАГРУЗКА BMW M4 COMPETITION GLB ===
  const dracoLoader = new DRACOLoader();
  dracoLoader.setDecoderPath('./draco/');
  dracoLoader.setDecoderConfig({ type: 'js' });

  const gltfLoader = new GLTFLoader();
  gltfLoader.setDRACOLoader(dracoLoader);

  gltfLoader.load(
    './models/bmw_m4.glb',
    (gltf) => {
      const carScene = gltf.scene;
      carScene.updateMatrixWorld(true);

      const box = new THREE.Box3().setFromObject(carScene);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());

      // Ориентируем длину машины строго вдоль оси Z
      let yawFix = 0;
      if (size.x > size.z * 1.15) {
        yawFix = Math.PI / 2;
      }
      const rawLength = Math.max(size.x, size.z);
      const targetLength = 4.79; // Реальная длина BMW M4 Competition (G82) = 4.79 м
      const scale = rawLength > 0.001 ? targetLength / rawLength : 1;

      const wrapper = new THREE.Group();
      carScene.position.set(-center.x, -box.min.y, -center.z);
      wrapper.add(carScene);
      wrapper.scale.setScalar(scale);
      wrapper.rotation.y = yawFix;
      wrapper.updateMatrixWorld(true);

      // Проверяем, куда смотрит нос (+Z) по материалам headlight / raidiator / grill / engine vs tail!
      let frontZSum = 0, frontCnt = 0;
      let rearZSum = 0, rearCnt = 0;
      const tmpBox = new THREE.Box3();
      const tmpCenter = new THREE.Vector3();

      wrapper.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
          const mName = (mat?.name || '').toLowerCase();
          if (mName.includes('headlight') || mName.includes('grill') || mName.includes('raidiator') || mName.includes('engine')) {
            tmpBox.setFromObject(obj);
            if (!tmpBox.isEmpty()) {
              tmpBox.getCenter(tmpCenter);
              frontZSum += tmpCenter.z;
              frontCnt++;
            }
          }
          if (mName.includes('tail')) {
            tmpBox.setFromObject(obj);
            if (!tmpBox.isEmpty()) {
              tmpBox.getCenter(tmpCenter);
              rearZSum += tmpCenter.z;
              rearCnt++;
            }
          }
        }
      });

      if (frontCnt > 0 && rearCnt > 0 && frontZSum / frontCnt < rearZSum / rearCnt) {
        wrapper.rotation.y += Math.PI;
        wrapper.updateMatrixWorld(true);
      }

      // Финальная посадка колёсами ровно на y = 0.01
      const finalBox = new THREE.Box3().setFromObject(wrapper);
      const finalCenter = finalBox.getCenter(new THREE.Vector3());
      const finalSize = finalBox.getSize(new THREE.Vector3());
      wrapper.position.set(-finalCenter.x, -finalBox.min.y + 0.01, -finalCenter.z);
      wrapper.updateMatrixWorld(true);
      dimensions.copy(finalSize);

      // Сплошное усиленное чёрное днище строго внутри колесной базы (НЕ торчит из-под заднего диффузора!)
      const underbody = new THREE.Mesh(
        new THREE.BoxGeometry(finalSize.x * 0.74, 0.04, finalSize.z * 0.72),
        new THREE.MeshStandardMaterial({ color: 0x0a0c10, roughness: 0.94, metalness: 0.1 }),
      );
      underbody.position.set(0, 0.25, 0.04);
      underbody.castShadow = true;
      underbody.receiveShadow = true;
      root.add(underbody);

      // Плотная реалистичная контактная тень (AO) под днищем и всеми 4 шинами BMW M4!
      const shadowCanvas = document.createElement('canvas');
      shadowCanvas.width = 512;
      shadowCanvas.height = 512;
      const sCtx = shadowCanvas.getContext('2d')!;
      sCtx.clearRect(0, 0, 512, 512);

      // 1) Широкая мягкая нейтрально-чёрная полутень вокруг силуэта кузова (без синего оттенка на тёмном асфальте!)
      const outerG = sCtx.createRadialGradient(256, 256, 60, 256, 256, 245);
      outerG.addColorStop(0, 'rgba(0, 0, 0, 0.78)');
      outerG.addColorStop(0.55, 'rgba(0, 0, 0, 0.48)');
      outerG.addColorStop(0.82, 'rgba(0, 0, 0, 0.14)');
      outerG.addColorStop(1, 'rgba(0, 0, 0, 0)');
      sCtx.fillStyle = outerG;
      sCtx.save();
      sCtx.scale(0.88, 1.0);
      sCtx.beginPath();
      sCtx.arc(256 / 0.88, 256, 245, 0, Math.PI * 2);
      sCtx.fill();
      sCtx.restore();

      // 2) Глубокое тёмное ядро тени строго под кузовом (прямоугольник со скруглением + мягкий blur)
      sCtx.save();
      sCtx.filter = 'blur(18px)';
      sCtx.fillStyle = 'rgba(0, 0, 0, 0.86)';
      sCtx.beginPath();
      sCtx.roundRect(102, 48, 308, 416, 72);
      sCtx.fill();
      sCtx.restore();

      // 3) Особо плотные контактные пятна под всеми 4 колёсами
      sCtx.save();
      sCtx.filter = 'blur(10px)';
      sCtx.fillStyle = 'rgba(0, 0, 0, 0.92)';
      for (const [wx, wy] of [
        [118, 128],
        [394, 128],
        [118, 384],
        [394, 384],
      ]) {
        sCtx.beginPath();
        sCtx.ellipse(wx, wy, 36, 62, 0, 0, Math.PI * 2);
        sCtx.fill();
      }
      sCtx.restore();

      const contactShadowTex = new THREE.CanvasTexture(shadowCanvas);
      contactShadowTex.colorSpace = THREE.SRGBColorSpace;
      const contactShadow = new THREE.Mesh(
        new THREE.PlaneGeometry(finalSize.x * 1.28, finalSize.z * 1.12),
        new THREE.MeshBasicMaterial({
          map: contactShadowTex,
          transparent: true,
          fog: false,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4,
        }),
      );
      contactShadow.rotation.x = -Math.PI / 2;
      contactShadow.position.set(0, 0.048, 0);
      contactShadow.renderOrder = 2;
      root.add(contactShadow);

      // Настраиваем материалы, тени и собираем колёса (WHeelsandrims_2)
      const seenMats = new Set<THREE.Material>();
      const bodyPaintCache = new Map<THREE.Material, THREE.MeshPhysicalMaterial>();
      const windowMatCache = new Map<THREE.Material, THREE.MeshPhysicalMaterial>();
      const wheelMeshes: THREE.Mesh[] = [];
      const bmwBrushedAluMat = createBmwBrushedAluminumMaterial();
      const glassHeadlightMat = new THREE.MeshPhysicalMaterial({
        name: 'bmw_glass_lens',
        transparent: true,
        opacity: 0.16,
        color: new THREE.Color(0x0c1018),
        roughness: 0.05,
        metalness: 0.06,
        ior: 1.52,
        clearcoat: 1.0,
        clearcoatRoughness: 0.025,
        reflectivity: 1.0,
        envMapIntensity: 1.75,
        depthWrite: false,
      });
      dynamicEnvEntries.push({ mat: glassHeadlightMat, dayIntensity: 1.75, nightBoost: 0.55 });

      // Настоящий многослойный материал прозрачно-глянцевого тёмно-бордового поликарбоната/стекла задних фонарей BMW M4!
      // Когда не горят — глубокий тёмно-бордовый цвет с зеркальным Френелем и просвечивающимися микро-призмами отражателя;
      // при торможении — чистый насыщенный ярко-красный (без ухода в оранжевый)!
      const tailPrismCanvas = document.createElement('canvas');
      tailPrismCanvas.width = 128;
      tailPrismCanvas.height = 128;
      const tpCtx = tailPrismCanvas.getContext('2d')!;
      tpCtx.fillStyle = '#808080';
      tpCtx.fillRect(0, 0, 128, 128);
      for (let y = 0; y < 128; y += 4) {
        tpCtx.fillStyle = y % 8 === 0 ? '#b2b2b2' : '#585858';
        tpCtx.fillRect(0, y, 128, 2);
      }
      for (let x = 0; x < 128; x += 8) {
        tpCtx.fillStyle = 'rgba(255,255,255,0.18)';
        tpCtx.fillRect(x, 0, 1, 128);
      }
      const tailPrismBump = new THREE.CanvasTexture(tailPrismCanvas);
      tailPrismBump.wrapS = THREE.RepeatWrapping;
      tailPrismBump.wrapT = THREE.RepeatWrapping;
      tailPrismBump.repeat.set(8, 8);

      const rubyGlassTailMat = new THREE.MeshPhysicalMaterial({
        name: 'bmw_ruby_glass_tail',
        color: new THREE.Color(0x52030a), // благородный глубокий тёмно-бордовый цвет рубинового поликарбоната BMW!
        emissive: new THREE.Color(0.42, 0.0, 0.012),
        emissiveIntensity: 0.18,
        roughness: 0.10,
        metalness: 0.16,
        ior: 1.54,
        reflectivity: 1.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.03,
        clearcoatNormalScale: new THREE.Vector2(0.0, 0.0),
        bumpMap: tailPrismBump,
        bumpScale: 0.0038, // лёгкая оптическая фактура внутренних микро-призм ПОД идеально гладким верхним лаком clearcoat!
        envMapIntensity: 1.55,
      });
      brakeMaterials.push(rubyGlassTailMat);
      dynamicEnvEntries.push({ mat: rubyGlassTailMat, dayIntensity: 1.55, nightBoost: 0.45 });

      wrapper.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;

          // Проверяем, принадлежит ли меш к группе колёс WHeelsandrims_2 (но НЕ суппорты тормозов Caliper!)
          let inWheelsGroup = false;
          let p: THREE.Object3D | null = obj;
          while (p) {
            if ((p.name || '').toLowerCase().includes('wheel')) {
              inWheelsGroup = true;
              break;
            }
            p = p.parent;
          }

          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const mat of mats) {
            if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
            const mName = (mat.name || '').toLowerCase();

            if (inWheelsGroup && !mName.includes('caliper')) {
              wheelMeshes.push(obj);
            }

            // Применяем настоящий стеклянный колпак на ВСЕ фары и задние фонари (левые и правые!) ДО проверки seenMats!
            if (mName.includes('headlight')) {
              obj.castShadow = false;
              obj.material = glassHeadlightMat;
              continue;
            }
            // Все секции задних фонарей и OLED-лезвий заменяем на настоящий MeshPhysicalMaterial тёмно-бордового стекла!
            if (mName.includes('tail') || mName.includes('redlight') || mName === 'meshesled11mtl') {
              obj.material = rubyGlassTailMat;
              continue;
            }
            // Кузовное ЛКП BMW M4 (body + livery): благородный автомобильный металлик — отражения заметно мягче и слабее стёкол!
            if (mName.includes('body') || mName.includes('livery')) {
              let paintMat = bodyPaintCache.get(mat);
              if (!paintMat) {
                const isLivery = mName.includes('livery');
                const dayInt = isLivery ? 0.68 : 0.78;
                paintMat = new THREE.MeshPhysicalMaterial({
                  name: mat.name,
                  color: mat.color.clone(),
                  map: mat.map,
                  normalMap: mat.normalMap,
                  metalness: isLivery ? 0.42 : 0.52,
                  roughness: isLivery ? 0.34 : 0.30,
                  clearcoat: 0.72,
                  clearcoatRoughness: isLivery ? 0.12 : 0.10,
                  ior: 1.54,
                  reflectivity: 1.0,
                  envMapIntensity: dayInt,
                  shadowSide: THREE.DoubleSide,
                });
                bodyPaintCache.set(mat, paintMat);
                dynamicEnvEntries.push({ mat: paintMat, dayIntensity: dayInt, nightBoost: 0.38 });
              }
              obj.material = paintMat;
              continue;
            }

            // Внешние стёкла BMW M4: физический тонированный MeshPhysicalMaterial с зеркальным Френелем и живыми отражениями!
            if (mName.includes('window')) {
              // ВАЖНО: стёкла НЕ должны отбрасывать глухую тень, иначе солнце не попадёт внутрь салона!
              obj.castShadow = false;
              obj.receiveShadow = false;
              let glassMat = windowMatCache.get(mat);
              if (!glassMat) {
                glassMat = new THREE.MeshPhysicalMaterial({
                  name: mat.name, // сохраняем имя для buildNativeGlassAndMirrors
                  color: new THREE.Color(0x060a10),
                  transparent: true,
                  opacity: 0.42,
                  roughness: 0.045,
                  metalness: 0.06,
                  ior: 1.56,
                  reflectivity: 1.0,
                  clearcoat: 1.0,
                  clearcoatRoughness: 0.025,
                  envMapIntensity: 2.25,
                  side: THREE.DoubleSide,
                  depthWrite: false,
                });
                windowMatCache.set(mat, glassMat);
                windowMaterials.push(glassMat);
                dynamicEnvEntries.push({ mat: glassMat, dayIntensity: 2.25, nightBoost: 0.85 });
              }
              obj.material = glassMat;
              continue;
            }

            if (seenMats.has(mat)) continue;
            seenMats.add(mat);

            if (mName === 'meshesled111mtl' || mName === 'mesheslight51mtl') {
              frontLightMaterials.push(mat);
              mat.emissive = new THREE.Color(0xfff4df);
              mat.emissiveIntensity = 1.6;
              mat.roughness = 0.22;
              mat.metalness = 0.05;
            } else if (mName.includes('dash')) {
              // Родная цифровая приборка и iDrive BMW M4 (антибликовое матовое стекло — никаких чёрных бликов!)
              mat.emissive = new THREE.Color(0xd8e4f0);
              mat.emissiveMap = mat.map;
              mat.emissiveIntensity = mat.map ? 0.52 : 0.04;
              mat.roughness = 0.58;
              mat.metalness = 0.02;
              mat.envMapIntensity = 0.14;
              mat.side = THREE.DoubleSide;
              mat.shadowSide = THREE.DoubleSide;
            } else if (mName.includes('zx1') || mName.includes('chrome51')) {
              // Настоящий сатинированный шлифованный алюминий / хром BMW с текстурой риски!
              mat.color = new THREE.Color(0xb8c3d0);
              mat.map = bmwBrushedAluMat.map;
              mat.roughnessMap = bmwBrushedAluMat.roughnessMap;
              mat.bumpMap = bmwBrushedAluMat.bumpMap;
              mat.bumpScale = 0.004;
              mat.roughness = 0.92;
              mat.metalness = 0.91;
              mat.envMapIntensity = 1.30;
              mat.side = THREE.DoubleSide;
              mat.shadowSide = THREE.DoubleSide;
              mat.needsUpdate = true;
              dynamicEnvEntries.push({ mat, dayIntensity: 1.30, nightBoost: 0.45 });
            } else if (mName.includes('white41')) {
              // Светлая алькантара / спортивная ткань Silverstone (боковая поддержка кресел и вставки)
              mat.color = new THREE.Color(0x4b545f);
              mat.roughness = 0.88;
              mat.metalness = 0.03;
              mat.envMapIntensity = 0.13;
              mat.side = THREE.DoubleSide;
              mat.shadowSide = THREE.DoubleSide;
            } else if (mName.includes('interior181') || mName.includes('interior231')) {
              // Спортивные ковши BMW M: ворсистая антрацитовая алькантара и перфорированная ткань
              mat.side = THREE.DoubleSide;
              mat.shadowSide = THREE.DoubleSide;
              mat.metalness = 0.03;
              mat.roughness = 0.90;
              mat.envMapIntensity = 0.12;
              mat.color = new THREE.Color(0xc4ccd6);
            } else if (mName.includes('interior')) {
              // Главный салон (Meshesinterior71Mtl): верх торпеды — алькантара, консоль — карбон, двери/низ — кожа Merino!
              mat.side = THREE.DoubleSide;
              mat.shadowSide = THREE.DoubleSide;
              mat.metalness = 0.05;
              mat.roughness = 0.78;
              mat.envMapIntensity = 0.15;
              if (mat.map) {
                mat.color = new THREE.Color(0xd8dfe8);
              } else {
                mat.color.offsetHSL(0, 0, 0.10);
              }
            } else if (mName.includes('pillar')) {
              // Тёмная алькантара стоек и потолка (сверху) + матовый soft-touch пластик (снизу)
              mat.side = THREE.DoubleSide;
              mat.shadowSide = THREE.DoubleSide;
              mat.color = new THREE.Color(0x282e37);
              mat.metalness = 0.04;
              mat.roughness = 0.86;
              mat.envMapIntensity = 0.11;
            } else if (mName.includes('black161') || mName.includes('black151')) {
              // Автомобильный матовый soft-touch пластик с мелкой шагренью
              mat.side = THREE.DoubleSide;
              mat.shadowSide = THREE.DoubleSide;
              mat.metalness = 0.06;
              mat.roughness = 0.72;
              mat.envMapIntensity = 0.15;
              if (!mat.map) {
                mat.color = new THREE.Color(0x282e36);
              }
            } else if (mName.includes('body') || mName.includes('livery')) {
              // Двусторонняя тень кузова/крыши гарантирует отсутствие световых утечек внутрь салона!
              mat.shadowSide = THREE.DoubleSide;
              mat.envMapIntensity = 1.05;
              mat.roughness = 0.22;
              mat.metalness = Math.max(mat.metalness, 0.35);
            } else {
              mat.shadowSide = THREE.DoubleSide;
              mat.metalness = Math.min(mat.metalness, 0.25);
              mat.envMapIntensity = 0.25;
              // Критическая защита от GGX NaN/Infinity («чёрное солнце»): ни один материал не имеет roughness < 0.20!
              mat.roughness = Math.max(mat.roughness, 0.26);
            }
            // Финальная страховка для абсолютно всех материалов модели:
            if (!Number.isFinite(mat.roughness) || mat.roughness < 0.12) {
              mat.roughness = 0.24;
            }
          }
        }
      });

      modelHolder.add(wrapper);

      // 1. Выделяем РОДНОЕ лобовое, РОДНЫЕ боковые окна и РОДНЫЕ 3 зеркала BMW M4!
      const built = buildNativeGlassAndMirrors(wrapper, root, cockpitMats);
      interiorGlassGroup = built.interiorGlassGroup;
      originalWindowMeshes = built.originalWindowMeshes;
      geoInfo.windshieldBox.copy(built.geoInfo.windshieldBox);
      geoInfo.windshieldTiltX = built.geoInfo.windshieldTiltX;
      geoInfo.windshieldSlantH = built.geoInfo.windshieldSlantH;
      geoInfo.wiperPivotLeft.copy(built.geoInfo.wiperPivotLeft);
      geoInfo.wiperPivotRight.copy(built.geoInfo.wiperPivotRight);
      geoInfo.leftMirrorCenter.copy(built.geoInfo.leftMirrorCenter);
      geoInfo.rightMirrorCenter.copy(built.geoInfo.rightMirrorCenter);
      geoInfo.centerMirrorBottom.copy(built.geoInfo.centerMirrorBottom);
      geoInfo.stats = built.geoInfo.stats;

      // 2. Превращаем плоские белые хром-вставки салона (дефлекторы, ручки, консоль) в настоящий шлифованный хром BMW!
      upgradeInteriorChromeTrims(wrapper, root, bmwBrushedAluMat);

      // 3. Оживляем ОБА родных экрана BMW M4: цифровую приборку слева и GPS-навигатор iDrive справа!
      upgradeLiveDashScreens(wrapper, root, cockpitMats.clusterMat, cockpitMats.navMat);

      // 4. Вырезаем и оживляем РОДНОЙ 3D-руль BMW M4 (с перфорированной кожей Nappa, вращающейся вместе с ободом!)
      steeringRig = extractSteeringWheelRig(wrapper, root);

      // 5. Подключаем 3D PBR-фактуры (кожа Merino, алькантара, перфорированная ткань сидений, карбон консоли, soft-touch пластик)
      root.updateMatrixWorld(true);
      const carRootInv = root.matrixWorld.clone().invert();
      const shadedMats = new Set<THREE.Material>();
      wrapper.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh) || !obj.visible) return;
        const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
        if (!(mat instanceof THREE.MeshStandardMaterial) || shadedMats.has(mat)) return;
        const mName = (mat.name || '').toLowerCase();
        let mode: InteriorSurfaceMode | null = null;
        if (mName.includes('interior71')) mode = 'leather_cabin';
        else if (mName.includes('interior181') || mName.includes('interior231') || mName.includes('white41')) {
          mode = 'alcantara_seat';
        } else if (mName.includes('pillar')) mode = 'alcantara_pillar';
        else if (mName.includes('black161') || mName.includes('black151')) mode = 'soft_plastic';
        if (mode) {
          shadedMats.add(mat);
          const toCar = new THREE.Matrix4().multiplyMatrices(carRootInv, obj.matrixWorld);
          applyInteriorSurfaceShader(mat, mode, toCar);
        }
      });

      // 6. Разделяем колёса BMW M4 на 4 вращающихся и поворачивающихся колеса со снегом на протекторе и боковинах
      if (wheelMeshes.length > 0) {
        wheelRigs = splitCombinedWheelsIntoRig(wheelMeshes, root, wheelSnowUniform);
      }

      // 7. Точная автоматическая посадка заднего 3D-номера строго по профилю крышки/бампера BMW M4 (3 рейкаста сзади!)
      wrapper.updateMatrixWorld(true);
      root.updateMatrixWorld(true);
      const invRootMat = root.matrixWorld.clone().invert();
      const plateRay = new THREE.Raycaster();
      const bodyMeshesForPlate: THREE.Object3D[] = [];
      wrapper.traverse((o) => {
        if (o instanceof THREE.Mesh && o.visible) bodyMeshesForPlate.push(o);
      });
      const probeRearZ = (py: number): number | null => {
        const originW = new THREE.Vector3(0, py, -4.2).applyMatrix4(root.matrixWorld);
        const dirW = new THREE.Vector3(0, 0, 1).transformDirection(root.matrixWorld).normalize();
        plateRay.set(originW, dirW);
        const hits = plateRay.intersectObjects(bodyMeshesForPlate, false);
        if (hits.length === 0) return null;
        const localHit = hits[0].point.clone().applyMatrix4(invRootMat);
        return localHit.z;
      };
      // Штатная ниша заднего номера BMW M4 находится под эмблемой BMW между фонарями (y ≈ 0.80 м)
      const plateCenterY = 0.805;
      const zCenter = probeRearZ(plateCenterY);
      const zTop = probeRearZ(plateCenterY + 0.048);
      const zBot = probeRearZ(plateCenterY - 0.048);
      if (zCenter !== null) {
        const zOut = Math.min(zCenter, zTop ?? zCenter, zBot ?? zCenter);
        plateGroup.position.set(0, plateCenterY, zOut - 0.008);
        if (zTop !== null && zBot !== null) {
          // Угол наклона крышки/ниши: если верх чуть ближе к передку (zTop > zBot), номер слегка наклоняется вверх
          const tilt = THREE.MathUtils.clamp(Math.atan2(zTop - zBot, 0.096), -0.22, 0.22);
          plateGroup.rotation.set(tilt, Math.PI, 0);
        }
      }

      // 8. Точная авто-привязка бликов задних фонарей и верхнего стоп-сигнала строго к реальным вершинам оптики BMW M4!
      const vTmp = new THREE.Vector3();
      const tailAcc = [
        { sx: 0, sy: 0, sz: 0, cnt: 0, minZ: 999 }, // правый (-X)
        { sx: 0, sy: 0, sz: 0, cnt: 0, minZ: 999 }, // левый (+X)
      ];
      const highAcc = { sx: 0, sy: 0, sz: 0, cnt: 0, minZ: 999 };
      wrapper.traverse((o) => {
        if (!(o instanceof THREE.Mesh) || !o.visible) return;
        const m = Array.isArray(o.material) ? o.material[0] : o.material;
        if (m !== rubyGlassTailMat) return;
        const posAttr = o.geometry.getAttribute('position');
        if (!posAttr) return;
        const toCar = new THREE.Matrix4().multiplyMatrices(invRootMat, o.matrixWorld);
        for (let vi = 0; vi < posAttr.count; vi++) {
          vTmp.fromBufferAttribute(posAttr, vi).applyMatrix4(toCar);
          // Основные задние фонари (левый / правый, задняя светящаяся секция)
          if (vTmp.z < -1.92 && vTmp.y >= 0.78 && vTmp.y <= 1.04 && Math.abs(vTmp.x) >= 0.34 && Math.abs(vTmp.x) <= 0.82) {
            const sideIdx = vTmp.x < 0 ? 0 : 1;
            const acc = tailAcc[sideIdx];
            acc.sx += vTmp.x;
            acc.sy += vTmp.y;
            acc.sz += vTmp.z;
            acc.cnt++;
            if (vTmp.z < acc.minZ) acc.minZ = vTmp.z;
          }
          // Верхний центральный стоп-сигнал под кромкой крыши (заднее стекло)
          if (Math.abs(vTmp.x) <= 0.32 && vTmp.y >= 1.12 && vTmp.y <= 1.48 && vTmp.z <= -0.80 && vTmp.z >= -1.95) {
            highAcc.sx += vTmp.x;
            highAcc.sy += vTmp.y;
            highAcc.sz += vTmp.z;
            highAcc.cnt++;
            if (vTmp.z < highAcc.minZ) highAcc.minZ = vTmp.z;
          }
        }
      });
      for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
        const acc = tailAcc[sideIdx];
        if (acc.cnt > 10) {
          const cx = acc.sx / acc.cnt;
          const cy = acc.sy / acc.cnt;
          // Ставим блик строго на задней кромке стекла фонаря (чуть сдвинут к внешнему стеклу по Z, без вылета в воздух!)
          const cz = THREE.MathUtils.lerp(acc.sz / acc.cnt, acc.minZ, 0.55) - 0.015;
          tailFlareMeshes[sideIdx].position.set(cx, cy, cz);
          reverseFlareMeshes[sideIdx].position.set(Math.sign(cx) * 0.45, cy + 0.01, acc.minZ - 0.015);
          brakeGlowLights[sideIdx].position.set(cx, cy - 0.08, acc.minZ - 0.14);
        }
      }
      if (highAcc.cnt > 4) {
        const hcx = highAcc.sx / highAcc.cnt;
        const hcy = highAcc.sy / highAcc.cnt;
        const hcz = THREE.MathUtils.lerp(highAcc.sz / highAcc.cnt, highAcc.minZ, 0.6) - 0.015;
        highStopFlareMesh.position.set(hcx, hcy, hcz);
      }

      asset.ready = true;
      asset.setLights(false);
      asset.setBraking(false);
      if (activeDynamicEnvMap) applyDynamicEnvToEntries();
      onLoaded?.();
    },
    undefined,
    (err) => {
      console.error('Failed to load BMW M4 GLB:', err);
    },
  );

  return asset;
}
