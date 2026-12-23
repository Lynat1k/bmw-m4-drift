import assert from 'node:assert/strict';
import test from 'node:test';
import { RallyCarPhysics } from '../src/physics.ts';
import {
  MOUNTAIN_GUARDRAIL_LAT,
  RallyTrack,
  ROAD_HALF_WIDTH,
} from '../src/track.ts';

test('car slides cleanly along metallic outer guardrail without dead-stopping', () => {
  const track = new RallyTrack('rally', 201434, 'autumn', 'mountain');
  const targetSample = track.samples.find(
    (sp) =>
      sp.s > 260 &&
      track.hasGuardrailAtS(sp.s) &&
      track.getFeatureAtS(sp.s) === null &&
      track.hasGuardrailAtS(sp.s + 22) &&
      track.getFeatureAtS(sp.s + 22) === null,
  );
  assert.ok(targetSample, 'expected sample with guardrail span');

  const physics = new RallyCarPhysics(track);
  const s = physics.state;
  const lat = ROAD_HALF_WIDTH - 0.8;
  s.pos.set(
    targetSample.pos.x + targetSample.right.x * lat,
    targetSample.pos.y,
    targetSample.pos.z + targetSample.right.z * lat,
  );
  const proj = track.project(s.pos, Math.floor(targetSample.s / track.step));
  s.pos.y = proj.groundY;
  s.projection = proj;
  s.distanceS = proj.s;
  // Angle +0.32 rad outward toward the right guardrail (+right)
  const heading = targetSample.heading + 0.32;
  s.heading = heading;
  const spd = 22;
  s.vx = -Math.sin(heading) * spd;
  s.vz = Math.cos(heading) * spd;
  s.speedMs = spd;
  s.speedKmh = spd * 3.6;
  // Align internal hintIdx & smoothGroundY by teleporting via helper
  const pAny = physics as unknown as { hintIdx: number; smoothGroundY: number; prevGroundY: number };
  pAny.hintIdx = proj.index;
  pAny.smoothGroundY = proj.groundY;
  pAny.prevGroundY = proj.groundY;

  let sawMetalHit = false;
  for (let i = 0; i < 30; i++) {
    const st = physics.step({ throttle: 0.7, brake: 0, steer: 0, handbrake: false }, 0.02);
    if (st.barrierHitKind === 'metal') sawMetalHit = true;
    assert.ok(
      st.lateralOffset <= ROAD_HALF_WIDTH - 0.30,
      `car crossed outer guardrail: lat=${st.lateralOffset.toFixed(2)}`,
    );
  }

  assert.equal(sawMetalHit, true, 'expected metal guardrail barrierHitKind');
  assert.ok(
    physics.state.speedMs > 12.5,
    `expected car to keep sliding (>12.5 m/s), got ${physics.state.speedMs.toFixed(2)} m/s`,
  );
});

test('wooden bridge railings contain car on deck above the gorge', () => {
  const track = new RallyTrack('rally', 201434, 'winter', 'mountain');
  const bridge = track.features.find((f) => f.kind === 'bridge');
  assert.ok(bridge, 'bridge feature required');
  const sMid = (bridge.sStart + bridge.sEnd) * 0.5;
  const sp = track.sampleAtS(sMid);

  const physics = new RallyCarPhysics(track);
  const s = physics.state;
  const lat = ROAD_HALF_WIDTH - 1.1;
  s.pos.set(sp.pos.x + sp.right.x * lat, sp.pos.y, sp.pos.z + sp.right.z * lat);
  const proj = track.project(s.pos, Math.floor(sMid / track.step));
  s.pos.y = proj.groundY;
  s.projection = proj;
  s.distanceS = proj.s;
  const heading = sp.heading + 0.36;
  s.heading = heading;
  const spd = 18;
  s.vx = -Math.sin(heading) * spd;
  s.vz = Math.cos(heading) * spd;
  s.speedMs = spd;
  s.speedKmh = spd * 3.6;
  const pAny = physics as unknown as { hintIdx: number; smoothGroundY: number; prevGroundY: number };
  pAny.hintIdx = proj.index;
  pAny.smoothGroundY = proj.groundY;
  pAny.prevGroundY = proj.groundY;

  let sawWoodHit = false;
  for (let i = 0; i < 20; i++) {
    const st = physics.step({ throttle: 0.4, brake: 0, steer: 0, handbrake: false }, 0.02);
    if (st.barrierHitKind === 'wood') sawWoodHit = true;
    assert.ok(
      Math.abs(st.lateralOffset) <= ROAD_HALF_WIDTH - 0.35,
      `car broke through bridge railing: lat=${st.lateralOffset.toFixed(2)}`,
    );
    assert.ok(
      Math.abs(st.pos.y - sp.pos.y) < 0.45,
      `car dropped off bridge deck: y=${st.pos.y.toFixed(2)}, deck=${sp.pos.y.toFixed(2)}`,
    );
  }

  assert.equal(sawWoodHit, true, 'expected wood bridge railing barrierHitKind');
});

test('driving off an unguarded cliff safely respawns car on road center', () => {
  const track = new RallyTrack('rally', 201434, 'autumn', 'mountain');
  const openSample = track.samples.find(
    (sp) => sp.s > 200 && !track.hasGuardrailAtS(sp.s) && track.getFeatureAtS(sp.s) === null,
  );
  assert.ok(openSample, 'expected unguarded mountain sample');

  const physics = new RallyCarPhysics(track);
  const s = physics.state;
  const lat = ROAD_HALF_WIDTH + 3.6;
  s.pos.set(
    openSample.pos.x + openSample.right.x * lat,
    openSample.pos.y,
    openSample.pos.z + openSample.right.z * lat,
  );
  const proj = track.project(s.pos, Math.floor(openSample.s / track.step));
  s.projection = proj;
  s.lateralOffset = lat;
  s.distanceS = proj.s;
  s.heading = openSample.heading;
  s.vx = openSample.right.x * 8;
  s.vz = openSample.right.z * 8;
  s.speedMs = 8;
  const pAny = physics as unknown as { hintIdx: number; smoothGroundY: number; prevGroundY: number };
  pAny.hintIdx = proj.index;
  pAny.smoothGroundY = proj.groundY;
  pAny.prevGroundY = proj.groundY;

  const st = physics.step({ throttle: 0, brake: 0, steer: 0, handbrake: false }, 0.04);
  assert.equal(st.cliffRespawned, true, 'expected cliffRespawned to be true');
  assert.ok(Math.abs(st.lateralOffset) < 0.5, `expected reset to center, got lat=${st.lateralOffset}`);
  assert.ok(st.speedMs < 0.5, `expected stopped speed after respawn, got ${st.speedMs}`);
});

test('OBB guardrail collision prevents car corners from penetrating at 35° and 55° drift angles', () => {
  const track = new RallyTrack('rally', 201434, 'autumn', 'mountain');
  const targetSample = track.samples.find(
    (sp) =>
      sp.s > 260 &&
      track.hasGuardrailAtS(sp.s) &&
      track.getFeatureAtS(sp.s) === null &&
      track.hasGuardrailAtS(sp.s + 22) &&
      track.getFeatureAtS(sp.s + 22) === null,
  );
  assert.ok(targetSample, 'expected sample with guardrail span');

  for (const yawDeg of [35, 55]) {
    const yawRad = (yawDeg * Math.PI) / 180;
    const physics = new RallyCarPhysics(track);
    physics.teleport(targetSample.s, ROAD_HALF_WIDTH - 1.4);
    const s = physics.state;
    const heading = targetSample.heading + yawRad;
    s.heading = heading;
    const spd = 18;
    // Двигаем машину наискосок прямо в правый отбойник
    s.vx = -Math.sin(heading) * spd;
    s.vz = Math.cos(heading) * spd;
    s.speedMs = spd;
    s.speedKmh = spd * 3.6;

    for (let i = 0; i < 24; i++) {
      const st = physics.step({ throttle: 0.45, brake: 0, steer: 0, handbrake: false }, 0.02);
      const proj = st.projection;
      const relYaw = st.heading - proj.sample.heading;
      const carHalfLat = Math.min(
        2.36,
        Math.abs(Math.cos(relYaw)) * 0.98 + Math.abs(Math.sin(relYaw)) * 2.32,
      );
      const railLat = track.getGuardrailWallLatAtS(proj.s, st.lateralOffset) ?? MOUNTAIN_GUARDRAIL_LAT;
      assert.ok(
        st.lateralOffset + carHalfLat <= railLat + 0.02,
        `yaw=${yawDeg}° step=${i}: body penetrated guardrail (center=${st.lateralOffset.toFixed(2)}, half=${carHalfLat.toFixed(2)}, rail=${railLat.toFixed(2)})`,
      );
    }
  }
});

test('guardrail lead-in taper deflects shoulder-riding car smoothly inside the road', () => {
  const track = new RallyTrack('rally', 201434, 'autumn', 'mountain');
  const guardSpan = track.guardrails.find(
    (g) => g.sStart > 120 && track.getFeatureAtS(g.sStart - 4.5) === null && !track.hasGuardrailAtS(g.sStart - 4.5),
  );
  assert.ok(guardSpan, 'expected guardrail span with open approach');

  const physics = new RallyCarPhysics(track);
  physics.teleport(guardSpan.sStart - 4.5, ROAD_HALF_WIDTH + 0.25);
  const s = physics.state;
  const sp = track.sampleAtS(guardSpan.sStart - 4.5);
  const spd = 20;
  s.heading = sp.heading;
  s.vx = -Math.sin(sp.heading) * spd;
  s.vz = Math.cos(sp.heading) * spd;
  s.speedMs = spd;
  s.speedKmh = spd * 3.6;

  let enteredSpan = false;
  for (let i = 0; i < 40; i++) {
    const st = physics.step({ throttle: 0.2, brake: 0, steer: 0, handbrake: false }, 0.02);
    if (st.distanceS >= guardSpan.sStart && st.distanceS <= guardSpan.sStart + 10) {
      enteredSpan = true;
      const railLat = track.getGuardrailWallLatAtS(st.distanceS, st.lateralOffset) ?? MOUNTAIN_GUARDRAIL_LAT;
      assert.ok(
        st.lateralOffset + 0.98 <= railLat + 0.02,
        `car straddled guardrail terminal at s=${st.distanceS.toFixed(2)}: lat=${st.lateralOffset.toFixed(2)}, rail=${railLat.toFixed(2)}`,
      );
    }
  }
  assert.equal(enteredSpan, true, 'expected car to cross into guardrail span during test');
});
