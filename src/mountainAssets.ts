import * as THREE from 'three';
import {
  evalCrossSectionHeight,
  RallyTrack,
  ROAD_HALF_WIDTH,
  Season,
} from './track';

export interface MountainEnvFactors {
  tunnelFactor: number;
  bridgeFactor: number;
  waterfallProximity: number;
  tunnelLampLight: number;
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

/** Процедурные PBR-текстуры слоистой горной скалы (цвет + рельеф + шероховатость) */
export function createMountainRockTextures(season: Season): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 1024;
  const isWinter = season === 'winter';

  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const b = document.createElement('canvas');
  b.width = size;
  b.height = size;
  const btx = b.getContext('2d')!;

  const r = document.createElement('canvas');
  r.width = size;
  r.height = size;
  const rtx = r.getContext('2d')!;

  ctx.fillStyle = isWinter ? '#4c5561' : '#5c5850';
  ctx.fillRect(0, 0, size, size);
  btx.fillStyle = '#808080';
  btx.fillRect(0, 0, size, size);
  rtx.fillStyle = '#e0e0e0';
  rtx.fillRect(0, 0, size, size);

  const rng = makeRng(isWinter ? 4019 : 7123);

  // Слоистые горизонтально-диагональные пласты гранита/сланца
  for (let i = 0; i < 68; i++) {
    const y = (i / 68) * size;
    const h = 8 + rng() * 28;
    const shade = Math.round((isWinter ? 62 : 70) + (rng() - 0.5) * 48);
    const tintR = isWinter ? shade - 4 : shade + 8;
    const tintG = isWinter ? shade + 1 : shade + 3;
    const tintB = isWinter ? shade + 12 : shade - 5;
    ctx.fillStyle = `rgba(${Math.max(24, tintR)}, ${Math.max(24, tintG)}, ${Math.max(28, tintB)}, ${0.28 + rng() * 0.42})`;
    ctx.beginPath();
    ctx.moveTo(0, y);
    for (let x = 0; x <= size; x += 64) {
      ctx.lineTo(x, y + Math.sin(x * 0.015 + i * 0.7) * 9 + (rng() - 0.5) * 8);
    }
    ctx.lineTo(size, y + h);
    ctx.lineTo(0, y + h);
    ctx.closePath();
    ctx.fill();

    const bVal = Math.round(90 + rng() * 110);
    btx.fillStyle = `rgba(${bVal},${bVal},${bVal},0.35)`;
    btx.fillRect(0, y, size, h * 0.85);
  }

  // Трещины, сколы и прожилки (ледяной иней зимой / мох в тёплом варианте)
  for (let i = 0; i < 320; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const len = 35 + rng() * 140;
    const ang = (rng() - 0.5) * 0.85 + (rng() < 0.25 ? Math.PI * 0.5 : 0);
    const x2 = x + Math.cos(ang) * len;
    const y2 = y + Math.sin(ang) * len;

    ctx.strokeStyle =
      rng() < 0.72
        ? 'rgba(20, 22, 26, 0.45)'
        : isWinter
          ? 'rgba(205, 222, 240, 0.28)'
          : 'rgba(84, 96, 52, 0.28)';
    ctx.lineWidth = 1.2 + rng() * 3.0;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo((x + x2) * 0.5 + (rng() - 0.5) * 14, (y + y2) * 0.5 + (rng() - 0.5) * 14);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    btx.strokeStyle = 'rgba(22, 22, 22, 0.55)';
    btx.lineWidth = 2.0 + rng() * 2.5;
    btx.beginPath();
    btx.moveTo(x, y);
    btx.lineTo(x2, y2);
    btx.stroke();
  }

  // Мелкое зерно породы
  for (let i = 0; i < 4500; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const s = 1 + rng() * 3.2;
    const lit = rng() < 0.5 ? 255 : 15;
    ctx.fillStyle = `rgba(${lit},${lit},${lit},0.055)`;
    ctx.fillRect(x, y, s, s);
    rtx.fillStyle = `rgba(${Math.round(180 + rng() * 70)},${Math.round(180 + rng() * 70)},${Math.round(180 + rng() * 70)},0.16)`;
    rtx.fillRect(x, y, s * 1.4, s * 1.4);
  }

  const setup = (canvas: HTMLCanvasElement, isColor: boolean) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 3);
    tex.anisotropy = 4;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };

  return {
    map: setup(c, true),
    bumpMap: setup(b, false),
    roughnessMap: setup(r, false),
  };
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

  const makeRidge = (radius: number, segs: number, baseY: number, minH: number, maxH: number, seed: number, fogTint: number) => {
    const rng = makeRng(seed);
    const pos: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const cBase = new THREE.Color(isWinter ? 0x3b4858 : 0x45505e).lerp(new THREE.Color(fogTint), 0.38);
    const cPeak = new THREE.Color(isWinter ? 0xe6eff7 : 0x717d8c).lerp(new THREE.Color(fogTint), 0.25);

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

      // Нижний край хребта
      pos.push(ca * (rVar - 18), baseY, sa * (rVar - 18));
      col.push(cBase.r, cBase.g, cBase.b);

      // Верхний зубчатый гребень
      const uSnow = THREE.MathUtils.clamp((peakH - minH) / (maxH - minH), 0, 1);
      const pc = cBase.clone().lerp(cPeak, isWinter ? 0.45 + uSnow * 0.55 : 0.35 + uSnow * 0.45);
      pos.push(ca * rVar, baseY + peakH, sa * rVar);
      col.push(pc.r, pc.g, pc.b);

      if (i < segs) {
        const v0 = i * 2;
        const v1 = v0 + 1;
        const v2 = v0 + 2;
        const v3 = v0 + 3;
        idx.push(v0, v2, v1, v1, v2, v3);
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
      envMapIntensity: 0.15,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    return mesh;
  };

  group.add(makeRidge(180, 72, -32, 34, 88, 1201, isWinter ? 0x9fb2c4 : 0x8f8a84));
  group.add(makeRidge(255, 72, -36, 52, 118, 2407, isWinter ? 0xb4c4d4 : 0x9e9790));
  return group;
}

/** Собирает все 3D-сооружения «Горного серпантина»: хребты, деревянные мосты с водопадами, скальные тоннели и отбойники */
export function buildMountainStructures(
  track: RallyTrack,
  sharedRockTex?: {
    map: THREE.CanvasTexture;
    bumpMap: THREE.CanvasTexture;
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
    disposables.push(rockTex.map, rockTex.bumpMap, rockTex.roughnessMap);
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
    roughnessMap: rockTex.roughnessMap,
    color: isWinter ? 0x5c6672 : 0x625d55,
    roughness: 0.92,
    metalness: 0.03,
    side: THREE.DoubleSide,
    envMapIntensity: 0.22,
  });
  const portalStoneMat = new THREE.MeshStandardMaterial({
    map: rockTex.map,
    bumpMap: rockTex.bumpMap,
    bumpScale: 0.14,
    color: isWinter ? 0x68727e : 0x6d675d,
    roughness: 0.88,
    metalness: 0.04,
    envMapIntensity: 0.25,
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
        const lat = side * (ROAD_HALF_WIDTH + 0.34);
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

      // Убираем парящие «бусы» из валунов; оставляем естественный массив скалы над порталом (capMesh) и каменное кольцо арки!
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
      const baseLat = ROAD_HALF_WIDTH + 0.44;
      // Слегка отогнутый наружу конец отбойника на начале и конце секции
      const endDist = Math.min(cs - span.sStart, span.sEnd - cs);
      const flare = endDist < 2.2 ? (1 - endDist / 2.2) * 0.16 : 0;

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

    // Стальные стойки каждые 2.5 м и красные светоотражатели каждые 5 м
    let pIdx = 0;
    for (let s = span.sStart; s <= span.sEnd; s += 2.5) {
      const sp = track.sampleAtS(s);
      const lat = ROAD_HALF_WIDTH + 0.50;
      dummy.position.set(sp.pos.x + sp.right.x * lat, sp.pos.y + 0.36, sp.pos.z + sp.right.z * lat);
      dummy.rotation.set(0, -sp.heading, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      guardPostMatrices.push(dummy.matrix.clone());

      if (pIdx % 2 === 0) {
        const rLat = ROAD_HALF_WIDTH + 0.37;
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

  addIM(new THREE.BoxGeometry(ROAD_HALF_WIDTH * 2 + 0.72, 0.14, 0.39), woodMat, plankMatrices, true, true);
  addIM(new THREE.BoxGeometry(0.14, 1.12, 0.14), timberDarkMat, bridgePostMatrices, true, true);
  addIM(new THREE.BoxGeometry(0.12, 0.11, 2.48), woodMat, bridgeRailMatrices, true, true);
  addIM(new THREE.BoxGeometry(0.32, 11.2, 0.32), timberDarkMat, trestleMatrices, true, true);
  addIM(new THREE.DodecahedronGeometry(1.0, 1), boulderMat, boulderMatrices, true, true);
  addIM(new THREE.BoxGeometry(0.09, 0.88, 0.12), postSteelMat, guardPostMatrices, true, true);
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
