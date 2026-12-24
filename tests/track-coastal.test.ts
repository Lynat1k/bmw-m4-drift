import assert from 'node:assert/strict';
import test from 'node:test';
import { RallyCarPhysics } from '../src/physics.ts';
import {
  COASTAL_PARAPET_LAT,
  COASTAL_VIADUCT_RAIL_LAT,
  evalCoastalCoveFactor,
  evalCrossSectionHeight,
  RallyTrack,
  ROAD_HALF_WIDTH,
  SEA_LEVEL_Y,
} from '../src/track.ts';

test('coastal rally track keeps heading bounded, never self-intersects, and has viaducts & headlands', () => {
  const track = new RallyTrack('rally', 201434, 'autumn', 'coastal');
  assert.ok(track.totalLength >= 8300, `expected totalLength >= 8300, got ${track.totalLength}`);
  assert.equal(track.location, 'coastal');

  const viaducts = track.features.filter((f) => f.kind === 'viaduct');
  assert.ok(viaducts.length >= 2, `expected >= 2 coastal viaducts, got ${viaducts.length}`);
  assert.ok(track.headlands.length >= 2, `expected >= 2 lighthouse headlands, got ${track.headlands.length}`);

  for (const sp of track.samples) {
    assert.ok(
      Math.abs(sp.heading) <= 1.0,
      `coastal heading out of bounds at s=${sp.s}: ${sp.heading}`,
    );
    assert.ok(
      sp.pos.y > SEA_LEVEL_Y + 0.5,
      `coastal road dipped too close to sea level at s=${sp.s}: y=${sp.pos.y}`,
    );
  }

  for (let i = 0; i < track.samples.length; i += 4) {
    const a = track.samples[i];
    for (let j = i + 4; j < track.samples.length; j += 4) {
      const b = track.samples[j];
      if (b.s - a.s <= 140) continue;
      const dist = Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z);
      assert.ok(
        dist >= 28,
        `coastal track too close/self-intersection: s=${a.s} & s=${b.s}, dist=${dist.toFixed(2)} m`,
      );
    }
  }

  for (const f of viaducts) {
    assert.ok(f.sStart >= 150, `viaduct overlaps start zone: sStart=${f.sStart}`);
    const overlapsFinish = f.sStart <= 2570 && f.sEnd >= 2420;
    assert.equal(overlapsFinish, false, `viaduct ${f.sStart}..${f.sEnd} overlaps sprint finish zone`);
  }
});

test('coastal cross-section alternates low sandy coves and high rocky bluffs above ocean seabed', () => {
  const track = new RallyTrack('rally', 201434, 'autumn', 'coastal');
  let minRoadY = Infinity;
  let maxRoadY = -Infinity;
  let foundLowCove = false;

  for (let i = 0; i < track.samples.length; i += 3) {
    const sp = track.samples[i];
    minRoadY = Math.min(minRoadY, sp.pos.y);
    maxRoadY = Math.max(maxRoadY, sp.pos.y);
    if (evalCoastalCoveFactor(sp.s) > 0.72 && track.getFeatureAtS(sp.s) === null) {
      foundLowCove = true;
    }
  }

  assert.ok(minRoadY <= 5.0, `expected low cove road <= 5.0 m, got ${minRoadY.toFixed(2)} m`);
  assert.ok(maxRoadY >= 11.0, `expected high coastal bluff >= 11.0 m, got ${maxRoadY.toFixed(2)} m`);
  assert.equal(foundLowCove, true, 'expected at least one low beach cove sample');

  const sampleS = track.samples.find((sp) => sp.s > 220 && track.getFeatureAtS(sp.s) === null)?.s ?? 300;
  const sp = track.sampleAtS(sampleS);
  const oceanBedY =
    sp.pos.y +
    evalCrossSectionHeight(
      sampleS,
      28,
      'autumn',
      'coastal',
      null,
      true,
      track.headlands,
      track.features,
    );
  assert.ok(oceanBedY < SEA_LEVEL_Y, `expected seabed below 0 at lat=+28 m, got ${oceanBedY.toFixed(2)} m`);
});

test('coastal viaduct transitions smoothly without cliff gaps or vertical tears', () => {
  const track = new RallyTrack('rally', 201434, 'autumn', 'coastal');
  const viaduct = track.features.find((f) => f.kind === 'viaduct');
  assert.ok(viaduct, 'expected coastal viaduct');

  const mid = (viaduct.sStart + viaduct.sEnd) * 0.5;
  const spMid = track.sampleAtS(mid);
  const bedCenter =
    spMid.pos.y +
    evalCrossSectionHeight(mid, 0, 'autumn', 'coastal', viaduct, true, track.headlands, track.features);
  const bedLeft6 =
    spMid.pos.y +
    evalCrossSectionHeight(mid, -6, 'autumn', 'coastal', viaduct, true, track.headlands, track.features);
  const cliffBack =
    spMid.pos.y +
    evalCrossSectionHeight(
      mid,
      -(ROAD_HALF_WIDTH + 28),
      'autumn',
      'coastal',
      viaduct,
      true,
      track.headlands,
      track.features,
    );
  assert.ok(bedCenter < -2.5, `expected viaduct seabed at lat=0 below -2.5 m, got ${bedCenter.toFixed(2)}`);
  assert.ok(bedLeft6 < -2.5, `expected viaduct seabed at lat=-6 below -2.5 m, got ${bedLeft6.toFixed(2)}`);
  assert.ok(cliffBack >= 16.0, `expected left cliff behind viaduct >= 16 m, got ${cliffBack.toFixed(2)}`);

  const leftLat = -(ROAD_HALF_WIDTH + 4);
  const rightLat = ROAD_HALF_WIDTH + 4;
  let prevL: number | null = null;
  let prevR: number | null = null;
  for (let s = viaduct.sStart - 24; s <= viaduct.sEnd + 24; s += 2) {
    const sp = track.sampleAtS(s);
    const feat = track.getFeatureAtS(s);
    const yL =
      sp.pos.y +
      evalCrossSectionHeight(s, leftLat, 'autumn', 'coastal', feat, true, track.headlands, track.features);
    const yR =
      sp.pos.y +
      evalCrossSectionHeight(s, rightLat, 'autumn', 'coastal', feat, true, track.headlands, track.features);
    if (prevL !== null) {
      assert.ok(
        Math.abs(yL - prevL) < 3.8,
        `vertical cliff tear on left at s=${s}: dy=${Math.abs(yL - prevL).toFixed(2)} m`,
      );
    }
    if (prevR !== null) {
      assert.ok(
        Math.abs(yR - prevR) < 3.8,
        `vertical drop tear on right at s=${s}: dy=${Math.abs(yR - prevR).toFixed(2)} m`,
      );
    }
    prevL = yL;
    prevR = yR;
  }
});

test('OBB barrier contains car drifting at 35 deg against coastal stone parapet and viaduct rail', () => {
  const track = new RallyTrack('rally', 201434, 'autumn', 'coastal');
  const stoneSpan = track.guardrails.find(
    (g) =>
      g.style === 'stone' &&
      g.sEnd - g.sStart >= 30 &&
      track.getFeatureAtS(g.sStart + 12) === null,
  );
  assert.ok(stoneSpan, 'expected a coastal stone parapet span');

  const startS = stoneSpan.sStart + 12;
  const sp = track.sampleAtS(startS);
  const physics = new RallyCarPhysics(track);
  const s = physics.state;
  const lat = ROAD_HALF_WIDTH - 0.9;
  s.pos.set(sp.pos.x + sp.right.x * lat, sp.pos.y, sp.pos.z + sp.right.z * lat);
  const proj = track.project(s.pos, Math.floor(startS / track.step));
  s.pos.y = proj.groundY;
  s.projection = proj;
  s.distanceS = proj.s;
  // 35 deg drift toward ocean side (+right)
  const heading = sp.heading + (35 * Math.PI) / 180;
  s.heading = heading;
  const spd = 20;
  s.vx = -Math.sin(sp.heading + 0.30) * spd;
  s.vz = Math.cos(sp.heading + 0.30) * spd;
  s.speedMs = spd;
  s.speedKmh = spd * 3.6;
  const pAny = physics as unknown as { hintIdx: number; smoothGroundY: number; prevGroundY: number };
  pAny.hintIdx = proj.index;
  pAny.smoothGroundY = proj.groundY;
  pAny.prevGroundY = proj.groundY;

  let sawRockHit = false;
  for (let i = 0; i < 25; i++) {
    const st = physics.step({ throttle: 0.6, brake: 0, steer: 0, handbrake: false }, 0.02);
    if (st.barrierHitKind === 'rock') sawRockHit = true;
    assert.ok(
      st.lateralOffset <= COASTAL_PARAPET_LAT - 0.6,
      `car penetrated coastal stone parapet: lat=${st.lateralOffset.toFixed(2)}, wall=${COASTAL_PARAPET_LAT}`,
    );
  }
  assert.equal(sawRockHit, true, 'expected stone parapet collision kind="rock"');

  // Viaduct check
  const viaduct = track.features.find((f) => f.kind === 'viaduct');
  assert.ok(viaduct, 'expected coastal viaduct');
  const vMid = (viaduct.sStart + viaduct.sEnd) * 0.5;
  const vSp = track.sampleAtS(vMid);
  const vPhys = new RallyCarPhysics(track);
  const vs = vPhys.state;
  vs.pos.set(vSp.pos.x + vSp.right.x * (ROAD_HALF_WIDTH - 0.8), vSp.pos.y, vSp.pos.z + vSp.right.z * (ROAD_HALF_WIDTH - 0.8));
  const vProj = track.project(vs.pos, Math.floor(vMid / track.step));
  vs.pos.y = vProj.groundY;
  vs.projection = vProj;
  vs.distanceS = vProj.s;
  vs.heading = vSp.heading + (35 * Math.PI) / 180;
  vs.vx = -Math.sin(vSp.heading + 0.30) * 18;
  vs.vz = Math.cos(vSp.heading + 0.30) * 18;
  vs.speedMs = 18;
  vs.speedKmh = 18 * 3.6;
  const vpAny = vPhys as unknown as { hintIdx: number; smoothGroundY: number; prevGroundY: number };
  vpAny.hintIdx = vProj.index;
  vpAny.smoothGroundY = vProj.groundY;
  vpAny.prevGroundY = vProj.groundY;

  for (let i = 0; i < 20; i++) {
    const st = vPhys.step({ throttle: 0.4, brake: 0, steer: 0, handbrake: false }, 0.02);
    assert.ok(
      st.lateralOffset <= COASTAL_VIADUCT_RAIL_LAT - 0.6,
      `car penetrated coastal viaduct railing: lat=${st.lateralOffset.toFixed(2)}`,
    );
  }
});

test('driving deep into ocean in an open beach cove triggers safe road respawn', () => {
  const track = new RallyTrack('rally', 201434, 'autumn', 'coastal');
  const coveSample = track.samples.find(
    (sp) =>
      sp.s > 200 &&
      evalCoastalCoveFactor(sp.s) > 0.72 &&
      !track.hasGuardrailAtS(sp.s) &&
      track.getFeatureAtS(sp.s) === null,
  );
  assert.ok(coveSample, 'expected unguarded open beach cove sample');

  const physics = new RallyCarPhysics(track);
  const s = physics.state;
  const lat = ROAD_HALF_WIDTH + 25.0;
  s.pos.set(
    coveSample.pos.x + coveSample.right.x * lat,
    SEA_LEVEL_Y - 0.55,
    coveSample.pos.z + coveSample.right.z * lat,
  );
  const proj = track.project(s.pos, Math.floor(coveSample.s / track.step));
  s.projection = proj;
  s.distanceS = proj.s;
  s.heading = coveSample.heading;
  s.vx = 0;
  s.vz = 0;
  s.speedMs = 0;
  s.speedKmh = 0;
  const pAny = physics as unknown as { hintIdx: number; smoothGroundY: number; prevGroundY: number };
  pAny.hintIdx = proj.index;
  pAny.smoothGroundY = s.pos.y;
  pAny.prevGroundY = s.pos.y;

  const st = physics.step({ throttle: 0, brake: 0, steer: 0, handbrake: false }, 0.02);
  assert.ok(
    Math.abs(st.lateralOffset) < 1.5,
    `expected safe respawn near road center after entering ocean, got lat=${st.lateralOffset.toFixed(2)}`,
  );
  assert.ok(st.pos.y > SEA_LEVEL_Y + 0.5, `expected respawn above sea level, got y=${st.pos.y.toFixed(2)}`);
});
