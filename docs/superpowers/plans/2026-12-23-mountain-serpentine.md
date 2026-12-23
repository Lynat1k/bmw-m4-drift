# Mountain Serpentine Location Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the selectable `'mountain'` («Горный серпантин») track location with cliff-and-abyss terrain, long drift hairpins, animated waterfalls with wooden bridges, rock tunnels with ceiling lights and exhaust reverb, and outer metallic W-beam guardrails across both `'winter'` and `'autumn'` seasons.

**Architecture:** Decouple `TrackLocation` (`'forest' | 'mountain'`) from `Season` (`'winter' | 'autumn'`) in `RallyTrack`, generating deterministic non-overlapping `bridge`, `tunnel`, and `guardrail` spans alongside bounded-heading switchback curves. Isolate all mountain procedural geometry, PBR rock textures, shaders, and dynamic tunnel/waterfall effects in a dedicated `src/mountainAssets.ts` module consumed by `src/world.ts`, while extending `src/physics.ts`, `src/audio.ts`, `src/cockpit.ts`, `src/bmwCar.ts`, and `src/main.ts` / `index.html` through clean typed interfaces.

**Tech Stack:** TypeScript 5.7, Three.js 0.172 (InstancedMesh, BufferGeometry, ShaderMaterial, WebGL2 EffectComposer), Web Audio API (AudioWorklet + BiquadFilter + DelayNode), Vite 6, Node 25 native test runner (`node --test`).

**Spec:** `docs/superpowers/specs/2026-12-23-mountain-serpentine-design.md`

## Global Constraints

- Default startup state MUST remain `'forest'` + `'winter'` + `'rally'` + `06:30` dawn + `35%` stereo volume (`0.35`), with zero regressions on the existing forest track.
- Mountain serpentine cumulative heading MUST stay bounded within `±1.95 rad` (`~±112°`) around `+Z` so the track never self-intersects over `8400 m`.
- All repeated 3D elements (guardrail posts/reflectors, bridge planks/beams, tunnel lamps, mountain pines/boulders) MUST use `InstancedMesh` or merged `BufferGeometry` to preserve 60 FPS.
- Relative asset paths (`./models/...`, `./audio/...`, `./draco/`) and `base: './'` in `vite.config.ts` MUST remain intact for GitHub Pages compatibility.
- Precipitation particles (snow, blizzard, rain, leaves) and windshield drop spawning MUST stop inside rock tunnels.

## Review Focus

1. **Consecutive hairpins self-intersecting in XZ over 8400 m** — generator steers the next turn direction back toward `heading = 0` whenever `|heading| > 1.25 rad`, keeping all centerline samples >35 m apart outside local neighborhoods.
2. **Car falling into the `-10.5 m` waterfall gorge while crossing a wooden bridge** — `evalCrossSectionHeight` distinguishes physical deck support (`forTerrainMesh = false` -> flat plank deck height for `|lat| <= ROAD_HALF_WIDTH + 0.35`) from visual terrain mesh (`forTerrainMesh = true` -> `-10.5 m` ravine under the bridge).
3. **Sprint finish arch (`s = 2500 m`) or start (`s < 150 m`) spawning inside a tunnel wall or mid-bridge** — feature generator excludes `[0, 150]` and `[SPRINT_DISTANCE - 80, SPRINT_DISTANCE + 70]` (`2420..2570 m`).
4. **Windshield and side windows still accumulating water drops inside a rock tunnel** — `cockpit.update()` scales ambient drop spawn rate by `THREE.MathUtils.clamp(snowIntensity * 4, 0, 1)` when `snowSplash <= 0.01`, so `effectivePrecip = 0` inside tunnels completely halts new drops.
5. **Cliff rock mesh slicing across the roadway inside a tunnel** — on `tunnel` spans (`forTerrainMesh = true`), the inner cliff wall starts outside the tunnel lining (`lat <= -(ROAD_HALF_WIDTH + 0.85)`) while the tunnel builder provides the rock vault ceiling and mountain cap overhead.

---

### Task 1: Mountain Serpentine Track Model, Switchback Curves, Spans & Cliff Profile

**Files:**
- Create: `tests/register-ts.mjs`
- Create: `tests/track-mountain.test.ts`
- Modify: `package.json`
- Modify: `src/track.ts`

**Interfaces:**
- Produces in `src/track.ts`:
  - `export type TrackLocation = 'forest' | 'mountain';`
  - `export interface MountainFeatureSpan { kind: 'bridge' | 'tunnel'; sStart: number; sEnd: number; }`
  - `export interface GuardrailSpan { sStart: number; sEnd: number; side: 1; }`
  - `export function evalCrossSectionHeight(s: number, lateralOffset: number, season?: Season, location?: TrackLocation, feature?: MountainFeatureSpan | null, forTerrainMesh?: boolean): number`
  - `RallyTrack` properties & methods:
    - `public readonly location: TrackLocation;`
    - `public readonly features: MountainFeatureSpan[];`
    - `public readonly guardrails: GuardrailSpan[];`
    - `constructor(mode: 'sprint' | 'rally', seed?: number, season?: Season, location?: TrackLocation)`
    - `public getFeatureAtS(s: number): MountainFeatureSpan | null`
    - `public hasGuardrailAtS(s: number): boolean`

- [ ] **Step 1: Add Node 25 TS test loader `tests/register-ts.mjs`, `"test"` script in `package.json`, and failing tests in `tests/track-mountain.test.ts`**

Create `tests/register-ts.mjs` using `module.registerHooks` to resolve extensionless `./foo` imports in `src/` to `./foo.ts`. Add `"test": "node --import ./tests/register-ts.mjs --test tests/*.test.ts"` to `package.json`.

In `tests/track-mountain.test.ts`, write tests asserting:
1. `new RallyTrack('rally', 201434, 'winter', 'mountain')` generates `totalLength >= 8300`, `features` containing at least 5 `'bridge'` and 5 `'tunnel'` spans, non-overlapping with `>= 50 m` gap, none overlapping `[0, 150]` or `[2420, 2570]`.
2. Heading bound & non-self-intersection: every sample has `Math.abs(sample.heading) <= 2.05`, and no two samples separated by `|s_i - s_j| > 140` come closer than `28 m` in XZ.
3. Guardrails: `track.guardrails.length >= 8`, and for any sample with `Math.abs(sample.curvature) >= 0.015` (outside bridges/tunnels), `track.hasGuardrailAtS(sample.s) === true`.
4. Cross-section profile: at a `'bridge'` midpoint `sMid`, `evalCrossSectionHeight(sMid, 0, 'winter', 'mountain', bridgeFeat, false)` is within `[-0.02, 0.12]` (car rides on deck), while `evalCrossSectionHeight(sMid, 0, 'winter', 'mountain', bridgeFeat, true)` is `<= -8.0` (ravine under bridge); outside bridges/tunnels, cliff side `lat = -(ROAD_HALF_WIDTH + 8)` is `>= 12.0` m and abyss side `lat = +(ROAD_HALF_WIDTH + 8)` is `<= -10.0` m.
5. Forest parity: `new RallyTrack('sprint', 201434, 'winter', 'forest')` has `features.length === 0`, `guardrails.length === 0`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL (missing `TrackLocation`, `features`, `guardrails`, `getFeatureAtS`, `hasGuardrailAtS`).

- [ ] **Step 3: Implement `TrackLocation`, mountain switchback generator, `features`, `guardrails`, and `evalCrossSectionHeight` in `src/track.ts`**

- Keep `'forest'` branch 100% unchanged when `location === 'forest'`.
- For `location === 'mountain'`:
  - Generate sweeping drift arcs (`len = 110..180 m`, `peak = 0.012..0.020`) and serpentine hairpins (`len = 72..102 m`, `peak = 0.022..0.030`). Track cumulative integrated `estHeading`: if `estHeading > 1.15`, force next turn `dir = -1`; if `estHeading < -1.15`, force `dir = +1`; clamp per-segment `peak` so `|estHeading + dir * peak * len * 0.5|` never exceeds `1.92 rad`.
  - Schedule `MountainFeatureSpan`s along `[170, targetLen - 180]` skipping `[2420, 2570]`: place `'bridge'` spans (`len = 38..48 m`) on low-curvature windows (`max |k| < 0.010`) every `~480..680 m`, and `'tunnel'` spans (`len = 58..82 m`) on low/medium-curvature windows (`max |k| < 0.014`) every `~540..820 m`, enforcing `>= 65 m` separation.
  - Mountain height `evalHeight(s)`: larger vertical relief (`sin(s * 0.0031) * 11.5 + sin(s * 0.0085) * 4.8 + cos(s * 0.019) * 1.4`), smoothly flattened (`slope -> 0`) across `'bridge'` spans so bridges sit level across ravines.
  - Build `guardrails`: mark samples where `|curvature| >= 0.0085` (expanded by `±18 m`) or within `16 m` before/after any `'bridge'` / `'tunnel'`, subtract the interior of `'bridge'` and `'tunnel'` spans (which have their own bridge railings / tunnel walls), and merge gaps `< 16 m`.
  - In `evalCrossSectionHeight`: implement the `'mountain'` cliff (`lat < -ROAD_HALF_WIDTH`), roadway/bridge deck (`|lat| <= ROAD_HALF_WIDTH`), and abyss drop (`lat > +ROAD_HALF_WIDTH`), plus `evalSnowDepth` returning `0` on `'mountain'` `'autumn'` and moderate shoulder snow (`max 0.35`) on `'mountain'` `'winter'`. Update `project()` to pass `this.location` and `this.getFeatureAtS(exactS)` with `forTerrainMesh = false`.

- [ ] **Step 4: Run tests and typecheck**

Run: `npm test && npm run typecheck`
Expected: PASS with 0 TypeScript errors.

- [ ] **Step 5: Commit**

```bash
git add package.json tests/register-ts.mjs tests/track-mountain.test.ts src/track.ts
git commit -m "feat(track): add mountain serpentine generator, bridge/tunnel spans, and cliff profile"
```

---

### Task 2: Sliding Barrier Physics, Cliff Recovery, Metal Sparks & Dry Tire Smoke

**Files:**
- Create: `tests/physics-barriers.test.ts`
- Modify: `src/physics.ts`
- Modify: `src/bmwCar.ts`

**Interfaces:**
- Consumes from `src/track.ts`: `RallyTrack.location`, `getFeatureAtS(s)`, `hasGuardrailAtS(s)`.
- Produces in `src/physics.ts` (`CarPhysicsState`):
  - `barrierHitKind: 'metal' | 'wood' | 'rock' | null;`
  - `barrierHitImpulse: number;` (0..1 single-frame impact peak when striking barrier)
  - `barrierScrapeIntensity: number;` (0..1 continuous scrape factor while sliding along barrier)
  - `cliffRespawned: boolean;`
- Produces in `src/bmwCar.ts` (`BmwCarAsset`):
  - `setDryDriftSmoke: (enabled: boolean) => void;`
  - `emitBarrierSparks: (carPos: THREE.Vector3, carHeading: number, side: -1 | 1, intensity: number, dt: number) => void;`

- [ ] **Step 1: Write failing physics barrier & cliff recovery tests in `tests/physics-barriers.test.ts`**

Test cases:
1. Place car on a `'mountain'` turn where `track.hasGuardrailAtS(s)` is true, give velocity `22 m/s` angled `+18°` outward toward the right guardrail (`+right`), step `0.6 s`: assert `state.lateralOffset <= ROAD_HALF_WIDTH - 0.35`, `state.speedMs > 13` (sliding, not dead-stopped!), and `state.barrierHitKind === 'metal'` occurred.
2. Place car at midpoint of a `'bridge'` span, push left (`-right`) and right (`+right`): assert car is contained within `|state.lateralOffset| <= ROAD_HALF_WIDTH - 0.40` with `barrierHitKind === 'wood'`.
3. Place car on an open unguarded `'mountain'` segment (`!hasGuardrailAtS(s)` and `getFeatureAtS(s) === null`) at `lateralOffset = ROAD_HALF_WIDTH + 3.6 m`, step `0.05 s`: assert `state.cliffRespawned === true`, `Math.abs(state.lateralOffset) < 0.5`, `state.speedMs < 0.5`.

- [ ] **Step 2: Run tests to verify failure**

Run: `npm test`
Expected: FAIL (`barrierHitKind` / `cliffRespawned` undefined and car not constrained by guardrail).

- [ ] **Step 3: Implement sliding mountain barriers & cliff recovery in `src/physics.ts` and sparks / dry smoke in `src/bmwCar.ts`**

- In `src/physics.ts`:
  - Initialize `barrierHitKind = null`, `barrierHitImpulse = 0`, `barrierScrapeIntensity = 0`, `cliffRespawned = false` at start of `step()` and in `createInitialState()`. Track `private wasOnBarrier = false` to distinguish initial impact (`barrierHitImpulse`) from sustained sliding (`barrierScrapeIntensity`).
  - Inside sub-step loop when `this.track.location === 'mountain'`:
    - Query `feat = this.track.getFeatureAtS(proj.s)` and `hasGuard = this.track.hasGuardrailAtS(proj.s)`.
    - Left limit: `feat?.kind === 'bridge'` -> `{ lat: -(ROAD_HALF_WIDTH - 0.52), kind: 'wood' }`; otherwise `{ lat: -(ROAD_HALF_WIDTH - 0.32), kind: 'rock' }`.
    - Right limit: `feat?.kind === 'bridge'` -> `{ lat: +(ROAD_HALF_WIDTH - 0.52), kind: 'wood' }`; `feat?.kind === 'tunnel'` -> `{ lat: +(ROAD_HALF_WIDTH - 0.32), kind: 'rock' }`; `hasGuard` -> `{ lat: +(ROAD_HALF_WIDTH - 0.46), kind: 'metal' }`; else `null`.
    - When `proj.lateralOffset` crosses left or right limit: clamp world position back to limit along `proj.sample.right`, decompose `(vx, vz)` into outward normal `vOut` and forward tangent `vTan`, reflect `vOut` with `restitution = 0.12`, apply tangential friction `vTan *= Math.max(0.75, 1 - 1.35 * dt)`, gently align `heading` toward `proj.sample.heading` (`0.35 * dt`), set `barrierHitKind`, `barrierScrapeIntensity = clamp(|vTan| / 22, 0.15, 1)`, and on fresh hit (`!this.wasOnBarrier || vOut > 2.2`) set `barrierHitImpulse = clamp(vOut / 11, 0.18, 1)` and `s.impactImpulse = Math.max(s.impactImpulse, barrierHitImpulse * 0.45)`.
    - If right limit is `null` and `proj.lateralOffset > ROAD_HALF_WIDTH + 3.0`: reset `s.pos` to `proj.sample.pos` (`y = this.track.project(proj.sample.pos, proj.index).groundY`), `s.heading = proj.sample.heading`, `s.vx = 0`, `s.vz = 0`, `s.yawRate = 0`, `s.cliffRespawned = true`.
- In `src/bmwCar.ts`:
  - Add `dryDriftSmoke` flag + `uDrySmoke` uniform on `mistMat` (`vec3 smokeCol = vec3(0.78, 0.80, 0.84)` with soft alpha `0.42` when `uDrySmoke > 0.5`, spawning from rear tires when `driftIntensity > 0.20 || rearWheelSlip > 0.32`).
  - Add a compact 160-particle `Points` spark pool (`AdditiveBlending`, warm `#ffb84d -> #fff2cc`, gravity `14 m/s²`, lifetime `0.18..0.38 s`) triggered by `emitBarrierSparks(...)`.

- [ ] **Step 4: Run tests and build check**

Run: `npm test && npm run typecheck`
Expected: PASS with 0 errors.

- [ ] **Step 5: Commit**

```bash
git add tests/physics-barriers.test.ts src/physics.ts src/bmwCar.ts
git commit -m "feat(physics): add sliding mountain guardrails, cliff recovery, sparks, and dry tire smoke"
```

---

### Task 3: 3D Mountain World — Cliffs, Distant Peaks, Waterfalls, Wooden Bridges, Rock Tunnels & Guardrails

**Files:**
- Create: `src/mountainAssets.ts`
- Modify: `src/world.ts`

**Interfaces:**
- Consumes from `src/track.ts`: `RallyTrack` (`location`, `features`, `guardrails`, `getFeatureAtS`, `hasGuardrailAtS`, `evalCrossSectionHeight`).
- Produces in `src/mountainAssets.ts`:
  - `export function createMountainRockTextures(season: Season): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture }`
  - `export interface MountainStructuresController { group: THREE.Group; update: (carPos: THREE.Vector3, dt: number, nightFactor: number) => { tunnelFactor: number; bridgeFactor: number; waterfallProximity: number; tunnelLampLight: number }; dispose: () => void }`
  - `export function buildMountainStructures(track: RallyTrack): MountainStructuresController`
- Produces in `src/world.ts` (`FogWorld`):
  - `getEnvironmentFactors: () => { tunnelFactor: number; bridgeFactor: number; waterfallProximity: number; tunnelLampLight: number };`

- [ ] **Step 1: Create `src/mountainAssets.ts` with procedural rock textures, distant mountain peaks, wooden bridges, animated waterfalls/streams, rock tunnels with ceiling lights, and W-beam guardrails**

Implement in `src/mountainAssets.ts`:
1. `createMountainRockTextures(season)`: `1024×1024` stratified granite/slate rock canvas texture + bump + roughness (cool grey-blue stone with snow veins in `'winter'`, warm grey-ochre stone with moss crevices in `'autumn'`).
2. `DistantMountainRing`: low-poly multi-ridge horizon mesh (radius `175 m` & `245 m`, jagged alpine peaks `+35..+85 m`, snow-capped in `'winter'`, misty slate-blue/olive in `'autumn'`) that translates in `XZ` with `carPos` (`y` anchored smoothly) so tall mountain peaks surround the valley everywhere.
3. **Wooden bridges + Waterfalls** for each `{ kind: 'bridge', sStart, sEnd }` in `track.features`:
   - Merged plank deck mesh along `[sStart, sEnd]` (`y = sample.pos.y + 0.025`, transverse timber planks, wheel runner boards, side curb beams, timber railing posts & rails at `|lat| = ROAD_HALF_WIDTH + 0.32`, and diagonal support trestles descending `-10 m` into the gorge).
   - Waterfall & stream at bridge midpoint: curved ribbon mesh cascading down the left cliff (`lat = -(ROAD_HALF_WIDTH + 9.5) -> -(ROAD_HALF_WIDTH + 1.5)`, `y = +22 m -> -9.5 m`) and continuing under the bridge to `lat = +(ROAD_HALF_WIDTH + 22 m), y = -13 m`, using a custom `ShaderMaterial` scrolling foaming water streaks (`uTime`), plus rising mist `Points` around the plunge pool and bridge railings.
4. **Rock tunnels** for each `{ kind: 'tunnel', sStart, sEnd }` in `track.features`:
   - Faceted horseshoe rock vault interior along `[sStart, sEnd]` (radius `ROAD_HALF_WIDTH + 0.85`, height `6.4 m` above road), stone masonry entrance/exit portal arches (`2.2 m` thick), and an exterior rocky mountain ridge cap arching `+18 m` over the tunnel roof so approaching drivers see the tunnel carved into a solid mountain headland.
   - Warm sodium/LED ceiling fixtures every `15 m` along the vault crown (emissive amber meshes always visible + a pooled pair of `PointLight(0xffb458, 22, 26, 1.5)` dynamically snapped to the 2 nearest fixtures when the car is within `70 m` of a tunnel).
5. **Metallic W-beam guardrails** for all `track.guardrails`:
   - Continuous corrugated W-beam ribbon `BufferGeometry` along `lat = +(ROAD_HALF_WIDTH + 0.42)`, `y = +0.58 m` (`MeshStandardMaterial`, `color: 0xc2cad2, metalness: 0.78, roughness: 0.32`), plus `InstancedMesh` steel posts every `2.5 m` and `InstancedMesh` red emissive/reflective delineator tabs.
6. `update(carPos, dt, nightFactor)` scrolls waterfall shader `uTime`, animates waterfall mist, updates nearest tunnel `PointLight`s, moves distant mountain ring `XZ`, and computes smooth `tunnelFactor` (`1.0` inside `[sStart + 3, sEnd - 3]`, `0..1` ramp over `8 m` at portals), `bridgeFactor` (`1.0` on bridge deck), `waterfallProximity` (`smoothstep(58, 10, distToNearestBridge)`), and `tunnelLampLight`.

- [ ] **Step 2: Integrate `buildMountainStructures` and mountain terrain/foliage/precipitation rules into `src/world.ts`**

In `src/world.ts`:
- Pass `forTerrainMesh = true` into `evalH` when building `bankMesh` strips (`innerBankSteps` / `outerBankSteps`), and on `'mountain'` use `createMountainRockTextures(track.season)` on cliff/abyss slopes (with snow-on-upward-normals shader blend in `'winter'`), disabling RDR2 deep snowbank trench deformation on solid rock cliff faces while keeping road tire tracks.
- On `'mountain'`, road surface in `'autumn'` uses asphalt textures (with subtle wetness scaled by `snowIntensity` so at `0%` rain the mountain asphalt looks crisp and dry; at high rain it gets wet puddles!).
- Filter tree/bush/streetlamp/roadside-post placement on `'mountain'`:
  - Never place trees, bushes, posts, signs, or streetlamps inside `bridge` or `tunnel` spans (`±6 m` margin).
  - Never place trees in the abyss drop (`side === +1 && dist > ROAD_HALF_WIDTH + 2.2`) or inside the sheer lower rock cut (`side === -1 && dist < ROAD_HALF_WIDTH + 6.5`); place sparse alpine pines/bushes only on upper cliff ledges (`side === -1, dist >= ROAD_HALF_WIDTH + 7.5`, no tree colliders needed up on `+16 m` cliff ledges).
  - Omit roadside plastic posts on spans where `hasGuardrailAtS(s)` is true (the guardrail already has reflectors!).
- In `world.update(...)`, call `mountainStructures?.update(carPos, dt, nightFactor)`:
  - Incorporate `tunnelLampLight` into `getLampLightAt` / `getLampColorAt`.
  - When `envFactors.tunnelFactor > 0.65`, hide near precipitation around the cockpit (`nearBokehPoints.visible = false`, `driftingSnowPoints.visible = false`) and reject/fade snow, rain, and leaf particles whose `s` falls inside a tunnel span so the tunnel interior stays completely dry.
- Expose `getEnvironmentFactors()` on `FogWorld`.

- [ ] **Step 3: Build and run unit tests to verify compilation**

Run: `npm test && npm run build`
Expected: PASS, `tsc --noEmit && vite build` exits 0.

- [ ] **Step 4: Commit**

```bash
git add src/mountainAssets.ts src/world.ts
git commit -m "feat(world): build 3D mountain cliffs, waterfalls, wooden bridges, rock tunnels, and guardrails"
```

---

### Task 4: Mountain Audio (Tunnel Reverb, Bridge Plank Rumble, Waterfall, Barrier Scrape) & Tunnel Windshield Dryness

**Files:**
- Modify: `src/audio.ts`
- Modify: `src/cockpit.ts`

**Interfaces:**
- Produces in `src/audio.ts` (`RallyAudioEngine`):
  - `public setEnvironmentFactors(tunnelFactor: number, bridgeFactor: number, waterfallProximity: number, speedKmh: number): void`
  - `public playBarrierHit(kind: 'metal' | 'wood' | 'rock', impulse: number, speedMs: number): void`
  - `public updateBarrierScrape(kind: 'metal' | 'wood' | 'rock' | null, intensity: number, speedKmh: number): void`
- Modifies in `src/cockpit.ts`:
  - Halts ambient drop spawning on front windshield and side windows when `snowIntensity <= 0.01 && snowSplash <= 0.01`.

- [ ] **Step 1: Add tunnel reverb, wooden bridge rumble, waterfall ambience, and barrier hit/scrape SFX in `src/audio.ts`**

In `RallyAudioEngine`:
- **Tunnel Reverb Bus**: create two cross-fed stereo `DelayNode`s (`0.048 s` and `0.074 s`, feedback `0.42`, `BiquadFilter` lowpass `2350 Hz`) tapped from `engineGain` / `exhaustPopBus` into `masterGain` through `tunnelWetGain` (smoothly set to `tunnelFactor * 0.62`).
- **Wooden Bridge Deck Rumble**: filtered noise/oscillator plank resonance (`bandpass 155 Hz, Q = 2.4` modulated by a speed-driven LFO / plank pulse rate `speedMs / 0.32 Hz`) scaled by `bridgeFactor * clamp(speedKmh / 65, 0, 1)`.
- **Waterfall Roar**: continuous noise source through dual filter (`bandpass 520 Hz` body + `highpass 1750 Hz` spray) into `waterfallGain` scaled by `waterfallProximity * 0.34 * (1 - tunnelFactor * 0.7)`.
- **Barrier Hit & Scrape**:
  - `playBarrierHit('metal', ...)`: heavy sheet-steel guardrail thump (`155 -> 52 Hz`) + metallic W-beam ring (`310 / 585 / 1040 Hz`) + highpass scrape burst (with `120 ms` cooldown so sub-steps don't machine-gun).
  - `playBarrierHit('wood', ...)`: resonant heavy timber beam thud (`135 -> 48 Hz` + woody crack `480 Hz`).
  - `playBarrierHit('rock', ...)`: gritty stone crunch (`bandpass 680 Hz` + low thud `110 -> 42 Hz`).
  - `updateBarrierScrape(...)`: continuous `barrierScrapeGain` modulating bandpass/highpass screech (`2100 Hz` metallic screech for `'metal'`, `580 Hz` rub for `'wood'`/`'rock'`, smoothly `0` when `kind === null`).

- [ ] **Step 2: Gate windshield & side-window drop spawning on `snowIntensity` in `src/cockpit.ts`**

In `src/cockpit.ts`:
- Where front windshield drops and `redrawSideWindowDrops` compute `spawnRate`, multiply the ambient `(base + speedKmh * ...)` term by `THREE.MathUtils.clamp(snowIntensity * 5.0, 0, 1)` so when `snowIntensity === 0` (inside tunnels or when user sets 0% precipitation) and `snowSplash <= 0.01`, zero new water drops spawn on the glass while existing drops can still be wiped clean or blown off.

- [ ] **Step 3: Run tests and production build**

Run: `npm test && npm run build`
Expected: PASS, 0 errors.

- [ ] **Step 4: Commit**

```bash
git add src/audio.ts src/cockpit.ts
git commit -m "feat(audio,cockpit): add tunnel echo, bridge rumble, waterfall, barrier SFX, and dry tunnel glass"
```

---

### Task 5: Location Selector UI (Lobby, Settings, HUD), Auto-Tunnel Headlights & Playwright Visual Verification

**Files:**
- Modify: `index.html`
- Modify: `src/main.ts`

**Interfaces:**
- Consumes: `TrackLocation` (`src/track.ts`), `getEnvironmentFactors` (`src/world.ts`), `setDryDriftSmoke` / `emitBarrierSparks` (`src/bmwCar.ts`), `setEnvironmentFactors` / `playBarrierHit` / `updateBarrierScrape` (`src/audio.ts`).
- Produces on `window.__FOG_RALLY__`:
  - `setLocation: (loc: TrackLocation) => void`
  - `teleportToS: (s: number, lateralOffset?: number) => void`
  - `getTrackFeatures: () => { location: TrackLocation; season: Season; features: MountainFeatureSpan[]; guardrailsCount: number }`

- [ ] **Step 1: Add Location Selector UI to `index.html`**

- In `#lobbyOverlay` (above `#seasonGrid`): add `#locationGrid` with two `.mode-btn.location-btn` buttons:
  - `data-location="forest"` (`selected` by default): `🌲 Лесная трасса` — `Густой лес в тумане, проминаемые обочины и скоростные дуги.`
  - `data-location="mountain"`: `🏔️ Горный серпантин` — `Скалы и обрыв с отбойниками, водопады, деревянные мосты и тоннели.`
- In `#settingsOverlay` (at top of `Трасса, погода, время суток и графика`, above `#seasonPresets`): add `#locationPresets` with `🌲 Лесная трасса` (`active`) and `🏔️ Горный серпантин`.
- Update season button titles so they read naturally on both locations (`❄️ Снежная зима` / `🍁 Осень · Лето`).
- In HUD `.status-pills` (left of `#pillSeason`): add `<div class="pill on" id="pillLocation" style="cursor:pointer; pointer-events:auto;" title="Сменить локацию: Лес / Серпантин">🌲 Лес</div>`.

- [ ] **Step 2: Wire `currentLocation`, tunnel auto-headlights, dry tire smoke, barrier sparks/audio, and test helpers in `src/main.ts`**

- Initialize `let currentLocation: TrackLocation = window.location.hash.includes('mountain') ? 'mountain' : 'forest';` (default `'forest'`).
- Pass `currentLocation` into `new RallyTrack(currentMode, currentSeed, currentSeason, currentLocation)` on init and in `rebuildRun()`.
- Implement `syncLocationUi()` and `applyLocation(loc: TrackLocation, rebuild = true)`, binding `.location-btn`, `#locationPresets .tod-btn`, and `#pillLocation` click toggle.
- In main `tick()` (and `stepDrive`):
  - Read `const env = world.getEnvironmentFactors();`
  - **Auto-tunnel headlights**: `const wantLights = world.getNightFactor() >= 0.50 ? manualNightLightsOn : env.tunnelFactor >= 0.32;` — turn headlights on automatically inside rock tunnels and restore on exit!
  - Pass `snowIntensity: snowIntensity * (1 - env.tunnelFactor)` into `cockpit.update(...)` so windshield stays dry in tunnels.
  - Set `bmwCar.setDryDriftSmoke(currentLocation === 'mountain' && currentSeason === 'autumn' && snowIntensity < 0.15)`.
  - If `state.barrierHitImpulse > 0 && state.barrierHitKind`, call `audio.playBarrierHit(state.barrierHitKind, state.barrierHitImpulse, state.speedMs)`.
  - Call `audio.updateBarrierScrape(state.barrierHitKind, state.barrierScrapeIntensity, state.speedKmh)` and `audio.setEnvironmentFactors(env.tunnelFactor, env.bridgeFactor, env.waterfallProximity, state.speedKmh)`.
  - If `state.barrierHitKind === 'metal' && state.barrierScrapeIntensity > 0.05`, call `bmwCar.emitBarrierSparks(state.pos, state.heading, 1, state.barrierScrapeIntensity, dt)`.
- Expose `setLocation`, `teleportToS`, and `getTrackFeatures` on `window.__FOG_RALLY__`.

- [ ] **Step 3: Run unit tests and production build**

Run: `npm test && npm run build`
Expected: PASS, 0 errors.

- [ ] **Step 4: Visually verify in Playwright across Bridge/Waterfall, Rock Tunnel, and Cliff/Guardrail Hairpin**

Start Vite dev server, open in Playwright, verify 0 console errors, check default startup (`forest` + `winter` + `rally` + `06:30` + `35%` stereo), then call `setLocation('mountain')` and `teleportToS(...)` to inspect JPEG screenshots of:
1. Sweeping cliff hairpin with outer metallic W-beam guardrail (`winter` & `autumn`),
2. Wooden bridge over ravine with cascading cliff waterfall,
3. Inside a rock tunnel with warm ceiling lamps and auto-headlights ON during daytime.
Delete temporary Playwright screenshots after inspection.

- [ ] **Step 5: Commit**

```bash
git add index.html src/main.ts
git commit -m "feat(ui,game): wire mountain serpentine location selector, tunnel auto-lights, and effects"
```
