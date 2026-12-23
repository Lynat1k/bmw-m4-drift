import * as THREE from 'three';

export type InteriorSurfaceMode =
  | 'leather_cabin'
  | 'alcantara_seat'
  | 'alcantara_pillar'
  | 'soft_plastic'
  | 'steering_leather';

/**
 * Создаёт высокодетализированные (512×512) текстуры шлифованного алюминия / сатинированного хрома BMW M4
 * (направленная микро-риска металла, анизотропная карта шероховатости и тонкий рельеф).
 */
export function createBmwBrushedAluminumMaterial(): THREE.MeshStandardMaterial {
  const size = 512;

  const colC = document.createElement('canvas');
  colC.width = size;
  colC.height = size;
  const cCtx = colC.getContext('2d')!;
  cCtx.fillStyle = '#9aa6b4';
  cCtx.fillRect(0, 0, size, size);

  const roughC = document.createElement('canvas');
  roughC.width = size;
  roughC.height = size;
  const rCtx = roughC.getContext('2d')!;
  rCtx.fillStyle = '#4c4c4c';
  rCtx.fillRect(0, 0, size, size);

  const bumpC = document.createElement('canvas');
  bumpC.width = size;
  bumpC.height = size;
  const bCtx = bumpC.getContext('2d')!;
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  let s = 731921;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };

  // Продольная направленная шлифовка алюминия (hairline brushed finish)
  for (let y = 0; y < size; y++) {
    const band = (rnd() - 0.5) * 18;
    const baseC = Math.round(156 + band);
    cCtx.fillStyle = `rgb(${baseC - 6}, ${baseC}, ${baseC + 10})`;
    cCtx.fillRect(0, y, size, 1);

    const rv = Math.round(62 + rnd() * 34);
    rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
    rCtx.fillRect(0, y, size, 1);

    const bv = Math.round(112 + rnd() * 36);
    bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    bCtx.fillRect(0, y, size, 1);
  }

  // Тонкие металлические микро-царапины и переливы шлифовки
  for (let i = 0; i < 1400; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const len = 32 + rnd() * 140;
    const bright = rnd() > 0.45;
    cCtx.fillStyle = bright ? 'rgba(220,232,244,0.18)' : 'rgba(92,102,116,0.18)';
    cCtx.fillRect(x, y, len, 1);

    rCtx.fillStyle = bright ? 'rgba(42,42,42,0.35)' : 'rgba(112,112,112,0.35)';
    rCtx.fillRect(x, y, len, 1);

    bCtx.fillStyle = bright ? 'rgba(190,190,190,0.28)' : 'rgba(72,72,72,0.28)';
    bCtx.fillRect(x, y, len, 1);
  }

  const wrap = (canvas: HTMLCanvasElement, isColor: boolean) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(3.5, 3.5);
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  };

  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xb8c3d0),
    map: wrap(colC, true),
    roughnessMap: wrap(roughC, false),
    bumpMap: wrap(bumpC, false),
    bumpScale: 0.0045,
    metalness: 0.91,
    roughness: 0.92, // умножается на roughnessMap (~0.24..0.38 -> итоговая шероховатость 0.22..0.35!)
    envMapIntensity: 1.22,
    side: THREE.DoubleSide,
    shadowSide: THREE.DoubleSide,
  });
}

const GLSL_NOISE_HELPERS = /* glsl */ `
  varying vec3 vIntCarPos;

  float intHash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float intNoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = intHash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = intHash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = intHash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = intHash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = intHash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = intHash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = intHash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = intHash31(i + vec3(1.0, 1.0, 1.0));
    return mix(
      mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
      mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
      f.z
    );
  }

  // Натуральная органическая шагрень кожи Merino (клеточные поры + складки без UV-растяжек!)
  float leatherGrain3D(vec3 pMeters) {
    vec3 p = pMeters * 260.0; // размер ячейки кожи ~3.8 мм
    vec3 ip = floor(p);
    vec3 fp = fract(p);
    float minD = 1.6;
    for (int z = -1; z <= 1; z++) {
      for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
          vec3 nb = vec3(float(x), float(y), float(z));
          vec3 cell = ip + nb;
          vec3 rnd = vec3(
            intHash31(cell),
            intHash31(cell + 17.3),
            intHash31(cell + 41.7)
          );
          vec3 diff = nb + 0.18 + 0.64 * rnd - fp;
          minD = min(minD, dot(diff, diff));
        }
      }
    }
    // Выпуклая галечка кожи + тёмные тонкие поры между клетками
    float pebble = 1.0 - smoothstep(0.04, 0.48, minD);
    float fine = intNoise3(pMeters * 640.0) * 0.25;
    return pebble * 0.80 + fine;
  }

  // Ворсистая алькантара (тонкий замшевый ворс + деликатные светлые/тёмные мазки микрофибры)
  void alcantaraNap3D(vec3 pMeters, out float napHeight, out float napMottle) {
    float macroStroke = intNoise3(pMeters * vec3(28.0, 32.0, 24.0));
    float midNap = intNoise3(pMeters * vec3(195.0, 230.0, 175.0));
    float microFuzz = intNoise3(pMeters * 760.0);
    napMottle = (macroStroke - 0.5) * 0.16 + (midNap - 0.5) * 0.10;
    napHeight = midNap * 0.52 + microFuzz * 0.48;
  }

  // Настоящий BMW M Performance карбон 2×2 twill (диагональное плетение волокна)
  void carbonTwill3D(vec3 pMeters, out float fiberBright, out float fiberHeight) {
    vec2 uv = (pMeters.xz + vec2(pMeters.y * 0.5, -pMeters.y * 0.5)) * 220.0;
    vec2 cell = floor(uv);
    vec2 f = fract(uv);
    float phase = mod(cell.x + cell.y, 4.0);
    bool isWarp = phase < 2.0;
    float dome = isWarp ? sin(f.x * 3.14159) * (0.65 + 0.35 * sin(f.y * 3.14159))
                        : sin(f.y * 3.14159) * (0.65 + 0.35 * sin(f.x * 3.14159));
    fiberBright = isWarp ? (0.76 + dome * 0.42) : (0.52 + dome * 0.28);
    fiberHeight = dome;
  }

  // Спортивная перфорация сидений и боковых зон руля BMW M
  float sportPerforation3D(vec3 pMeters, float scale) {
    vec2 grid = (pMeters.xz + vec2(pMeters.y * 0.85, pMeters.y * 0.35)) * scale;
    vec2 f = fract(grid) - 0.5;
    float d = length(f);
    return 1.0 - smoothstep(0.11, 0.20, d);
  }
`;

/**
 * Подключает 3D-процедурный микрорельеф, шероховатость и фактуру (кожа, алькантара, карбон, пластик)
 * в реальных метрах салона (`uToCar`) через `onBeforeCompile` — 0 растяжек UV даже на цветовых свотчах!
 */
export function applyInteriorSurfaceShader(
  mat: THREE.MeshStandardMaterial,
  mode: InteriorSurfaceMode,
  toCarMatrix: THREE.Matrix4,
): void {
  const modeCode =
    mode === 'leather_cabin'
      ? 0
      : mode === 'alcantara_seat'
        ? 1
        : mode === 'alcantara_pillar'
          ? 2
          : mode === 'steering_leather'
            ? 3
            : 4;

  const toCarUniform = { value: toCarMatrix.clone() };
  mat.customProgramCacheKey = () => `bmw_interior_pbr_v1_${mode}`;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uIntToCar = toCarUniform;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform mat4 uIntToCar;
        varying vec3 vIntCarPos;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vIntCarPos = (uIntToCar * vec4(transformed, 1.0)).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GLSL_NOISE_HELPERS}`)
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float intBumpH = 0.0;
        float intBumpStrength = 0.0;
        float intRoughDelta = 0.0;
        float intSheen = 0.0;

        {
          // Защита цветных кнопок, иконок и M-строчки: не портим насыщенные и ярко-белые символы!
          float cMax = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
          float cMin = min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b));
          float sat = (cMax - cMin) / max(cMax, 0.001);
          float neutralMask = (1.0 - smoothstep(0.18, 0.42, sat)) * (1.0 - smoothstep(0.55, 0.78, cMax));

          ${
            modeCode === 0
              ? /* glsl */ `
                // === HERO САЛОН (Meshesinterior71Mtl): ВЕРХ ТОРПЕДЫ = АЛЬКАНТАРА/КОЖА, КОНСОЛЬ = КАРБОН, ДВЕРИ/СИДЕНЬЯ = КОЖА MERINO ===
                float isDashTop = smoothstep(0.84, 0.90, vIntCarPos.y) * smoothstep(0.24, 0.36, vIntCarPos.z);
                float isConsoleCarbon = (1.0 - smoothstep(0.15, 0.22, abs(vIntCarPos.x)))
                                      * (1.0 - smoothstep(0.75, 0.81, vIntCarPos.y))
                                      * smoothstep(-0.30, -0.18, vIntCarPos.z)
                                      * (1.0 - smoothstep(0.46, 0.56, vIntCarPos.z))
                                      * (1.0 - smoothstep(0.16, 0.28, cMax));

                // 1) Базовая натуральная кожа Merino (двери, нижняя торпеда, вставки сидений)
                float grain = leatherGrain3D(vIntCarPos * 1.35);
                float leatherAlbedo = mix(0.91, 1.09, grain);
                float leatherRough = mix(0.10, -0.14, grain);

                // 2) Верх торпеды: деликатная матовая алькантара с тонким ворсом (антиблик в раллийной M4!)
                float napH, napM;
                alcantaraNap3D(vIntCarPos, napH, napM);
                float alcAlbedo = 1.0 + napM * 0.95 + (napH - 0.5) * 0.08;

                // 3) Центральная консоль КПП: глянцевый карбон BMW M Performance 2×2 twill
                float carbB, carbH;
                carbonTwill3D(vIntCarPos, carbB, carbH);

                float finalMul = mix(leatherAlbedo, alcAlbedo, isDashTop);
                finalMul = mix(finalMul, carbB * 1.15, isConsoleCarbon);
                diffuseColor.rgb *= mix(1.0, finalMul, neutralMask);

                intBumpH = mix(grain, napH, isDashTop);
                intBumpH = mix(intBumpH, carbH, isConsoleCarbon);
                intBumpStrength = mix(0.0017, 0.0020, isDashTop) * neutralMask;
                intBumpStrength = mix(intBumpStrength, 0.0018 * neutralMask, isConsoleCarbon);

                intRoughDelta = mix(leatherRough, 0.14 + (napH - 0.5) * 0.08, isDashTop);
                intRoughDelta = mix(intRoughDelta, -0.44 + (1.0 - carbH) * 0.16, isConsoleCarbon);
                intRoughDelta *= neutralMask;

                intSheen = mix(0.14, 0.52, isDashTop) * (1.0 - isConsoleCarbon) * neutralMask;
              `
              : modeCode === 1
                ? /* glsl */ `
                  // === СПОРТИВНЫЕ КОВШИ BMW M (Meshesinterior181/231/white41): АЛЬКАНТАРА + ПЕРФОРИРОВАННАЯ ТКАНЬ ===
                  float napH, napM;
                  alcantaraNap3D(vIntCarPos, napH, napM);
                  float perf = sportPerforation3D(vIntCarPos, 175.0);
                  // Перфорация на центральной подушке и спинке кресел
                  float inSeatCenter = (1.0 - smoothstep(0.16, 0.24, abs(abs(vIntCarPos.x) - 0.36)))
                                     * (1.0 - smoothstep(0.12, 0.25, vIntCarPos.z));
                  float fabricWeave = sin(vIntCarPos.x * 950.0) * sin((vIntCarPos.y + vIntCarPos.z) * 950.0) * 0.06;

                  float mul = (1.0 + napM * 1.25 + (napH - 0.5) * 0.12 + fabricWeave) * (1.0 - perf * inSeatCenter * 0.34);
                  diffuseColor.rgb *= mix(1.0, mul, 0.92);

                  intBumpH = napH * 0.85 - perf * inSeatCenter * 0.45 + fabricWeave;
                  intBumpStrength = 0.0032;
                  intRoughDelta = 0.10 + (napH - 0.5) * 0.10 + perf * inSeatCenter * 0.12;
                  intSheen = 0.58;
                `
                : modeCode === 2
                  ? /* glsl */ `
                    // === СТОЙКИ И ПОТОЛОК (Meshespillars1Mtl): ВЕРХ = АЛЬКАНТАРА, НИЗ = МАТОВЫЙ SOFT-TOUCH ПЛАСТИК ===
                    float isUpperAlc = smoothstep(0.86, 0.96, vIntCarPos.y);
                    float napH, napM;
                    alcantaraNap3D(vIntCarPos, napH, napM);
                    float stipple = intNoise3(vIntCarPos * 520.0) * 0.65 + intNoise3(vIntCarPos * 1050.0) * 0.35;

                    float alcMul = 1.0 + napM * 1.35 + (napH - 0.5) * 0.14;
                    float plasMul = 0.94 + stipple * 0.12;
                    diffuseColor.rgb *= mix(plasMul, alcMul, isUpperAlc);

                    intBumpH = mix(stipple, napH, isUpperAlc);
                    intBumpStrength = mix(0.0014, 0.0028, isUpperAlc);
                    intRoughDelta = mix(-0.14 + stipple * 0.12, 0.08 + (napH - 0.5) * 0.08, isUpperAlc);
                    intSheen = mix(0.06, 0.55, isUpperAlc);
                  `
                  : modeCode === 3
                    ? /* glsl */ `
                      // === РУЛЬ BMW M: МЕЛКАЯ ПЕРФОРИРОВАННАЯ КОЖА NAPPA ПО БОКАМ + ГЛАДКАЯ КОЖА СВЕРХУ/СНИЗУ ===
                      float grain = leatherGrain3D(vIntCarPos * 2.05);
                      float perf = sportPerforation3D(vIntCarPos, 240.0);
                      float sideGrip = smoothstep(0.085, 0.14, abs(vIntCarPos.x - 0.36));
                      float mul = mix(0.93, 1.07, grain) * (1.0 - perf * sideGrip * 0.28);
                      diffuseColor.rgb *= mix(1.0, mul, neutralMask);

                      intBumpH = grain * 0.80 - perf * sideGrip * 0.38;
                      intBumpStrength = 0.0015 * neutralMask;
                      intRoughDelta = mix(0.06, -0.16, grain) * neutralMask;
                      intSheen = 0.18 * neutralMask;
                    `
                    : /* glsl */ `
                      // === АВТОМОБИЛЬНЫЙ SOFT-TOUCH МАТОВЫЙ ПЛАСТИК (ВОЗДУХОВОДЫ, КАРМАНЫ, КОЖУХИ) ===
                      float stipple = intNoise3(vIntCarPos * 480.0) * 0.60 + intNoise3(vIntCarPos * 980.0) * 0.40;
                      diffuseColor.rgb *= mix(1.0, 0.93 + stipple * 0.14, neutralMask);
                      intBumpH = stipple;
                      intBumpStrength = 0.0015 * neutralMask;
                      intRoughDelta = (-0.12 + stipple * 0.16) * neutralMask;
                      intSheen = 0.08 * neutralMask;
                    `
          }
        }
        `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + intRoughDelta, 0.18, 0.98);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (intBumpStrength > 0.0001) {
          vec3 intSurfPos = -vViewPosition;
          vec3 intR1 = cross(dFdy(intSurfPos), normal);
          vec3 intR2 = cross(normal, dFdx(intSurfPos));
          float intDet = dot(dFdx(intSurfPos), intR1);
          if (abs(intDet) > 1e-7) {
            vec3 intGrad = (dFdx(intBumpH) * intR1 + dFdy(intBumpH) * intR2) / (intDet + (intDet >= 0.0 ? 1e-6 : -1e-6));
            normal = normalize(normal - clamp(intGrad * intBumpStrength, vec3(-0.38), vec3(0.38)));
          }
        }`,
      )
      .replace(
        '#include <dithering_fragment>',
        `
        if (intSheen > 0.01) {
          vec3 sheenV = normalize(vViewPosition);
          vec3 sheenN = normalize(normal);
          float rim = pow(1.0 - clamp(abs(dot(sheenN, sheenV)), 0.0, 1.0), 2.6);
          float litScale = clamp(dot(gl_FragColor.rgb, vec3(0.333)) * 2.2 + 0.03, 0.025, 0.34);
          gl_FragColor.rgb += vec3(0.76, 0.82, 0.90) * rim * intSheen * litScale;
        }
        #include <dithering_fragment>`,
      );
  };

  mat.needsUpdate = true;
}
