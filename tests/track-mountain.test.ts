import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evalCrossSectionHeight,
  RallyTrack,
  ROAD_HALF_WIDTH,
} from '../src/track.ts';

test('mountain rally track generates valid bridges, tunnels, and excludes start/finish zones', () => {
  const track = new RallyTrack('rally', 201434, 'winter', 'mountain');
  assert.ok(track.totalLength >= 8300, `expected totalLength >= 8300, got ${track.totalLength}`);
  assert.equal(track.location, 'mountain');

  const bridges = track.features.filter((f) => f.kind === 'bridge');
  const tunnels = track.features.filter((f) => f.kind === 'tunnel');
  assert.ok(bridges.length >= 5, `expected >= 5 bridges, got ${bridges.length}`);
  assert.ok(tunnels.length >= 5, `expected >= 5 tunnels, got ${tunnels.length}`);

  for (let i = 0; i < track.features.length; i++) {
    const f = track.features[i];
    assert.ok(f.sStart < f.sEnd, `feature ${f.kind} invalid bounds ${f.sStart}..${f.sEnd}`);
    // Exclude start zone [0, 150]
    assert.ok(f.sStart >= 150, `feature ${f.kind} overlaps start zone: sStart=${f.sStart}`);
    // Exclude sprint finish zone [2420, 2570]
    const overlapsFinish = f.sStart <= 2570 && f.sEnd >= 2420;
    assert.equal(overlapsFinish, false, `feature ${f.kind} ${f.sStart}..${f.sEnd} overlaps finish zone [2420, 2570]`);

    if (i > 0) {
      const prev = track.features[i - 1];
      assert.ok(
        f.sStart - prev.sEnd >= 50,
        `features too close or unsorted: prev=${prev.sStart}..${prev.sEnd}, cur=${f.sStart}..${f.sEnd}`,
      );
    }

    const mid = (f.sStart + f.sEnd) * 0.5;
    assert.deepEqual(track.getFeatureAtS(mid), f);
  }
});

test('mountain track keeps heading bounded and never self-intersects in XZ', () => {
  const track = new RallyTrack('rally', 201434, 'winter', 'mountain');
  for (const sp of track.samples) {
    assert.ok(
      Math.abs(sp.heading) <= 2.05,
      `heading out of bounds at s=${sp.s}: ${sp.heading}`,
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
        `track self-intersection/too close: s=${a.s} & s=${b.s}, dist=${dist.toFixed(2)} m`,
      );
    }
  }
});

test('mountain track builds guardrails covering sharp turns outside bridges and tunnels', () => {
  const track = new RallyTrack('rally', 201434, 'winter', 'mountain');
  assert.ok(track.guardrails.length >= 8, `expected >= 8 guardrail spans, got ${track.guardrails.length}`);

  let checkedSharp = 0;
  for (const sp of track.samples) {
    if (track.getFeatureAtS(sp.s) !== null) continue;
    if (Math.abs(sp.curvature) >= 0.015) {
      checkedSharp++;
      assert.equal(
        track.hasGuardrailAtS(sp.s),
        true,
        `expected guardrail on sharp turn at s=${sp.s}, curv=${sp.curvature}`,
      );
    }
  }
  assert.ok(checkedSharp >= 20, `expected >= 20 sharp turn samples, got ${checkedSharp}`);

  // No portal gaps between approach guardrails and bridges/tunnels
  for (const f of track.features) {
    assert.equal(
      track.hasGuardrailAtS(f.sStart - 0.1),
      true,
      `gap before ${f.kind} portal at s=${f.sStart}`,
    );
    assert.equal(
      track.hasGuardrailAtS(f.sEnd + 0.1),
      true,
      `gap after ${f.kind} portal at s=${f.sEnd}`,
    );
  }
});

test('mountain cross-section supports bridge deck physically while carving ravine and cliff visually', () => {
  const track = new RallyTrack('rally', 201434, 'winter', 'mountain');
  const bridge = track.features.find((f) => f.kind === 'bridge');
  assert.ok(bridge, 'bridge feature required');
  const sMid = (bridge.sStart + bridge.sEnd) * 0.5;

  const deckPhysY = evalCrossSectionHeight(sMid, 0, 'winter', 'mountain', bridge, false);
  const ravineMeshY = evalCrossSectionHeight(sMid, 0, 'winter', 'mountain', bridge, true);
  assert.ok(
    deckPhysY >= -0.02 && deckPhysY <= 0.12,
    `expected bridge deck physics height in [-0.02, 0.12], got ${deckPhysY}`,
  );
  assert.ok(
    ravineMeshY <= -8.0,
    `expected bridge ravine mesh height <= -8.0, got ${ravineMeshY}`,
  );

  // Pick a plain mountain sample away from features
  const plainS = track.samples.find((sp) => sp.s > 180 && track.getFeatureAtS(sp.s) === null)?.s ?? 300;
  const cliffY = evalCrossSectionHeight(plainS, -(ROAD_HALF_WIDTH + 8), 'winter', 'mountain', null, true);
  const abyssY = evalCrossSectionHeight(plainS, +(ROAD_HALF_WIDTH + 8), 'winter', 'mountain', null, true);
  assert.ok(cliffY >= 12.0, `expected left cliff >= 12.0 at s=${plainS}, got ${cliffY}`);
  assert.ok(abyssY <= -10.0, `expected right abyss <= -10.0 at s=${plainS}, got ${abyssY}`);
});

test('forest track preserves zero mountain features and guardrails', () => {
  const track = new RallyTrack('sprint', 201434, 'winter', 'forest');
  assert.equal(track.location, 'forest');
  assert.equal(track.features.length, 0);
  assert.equal(track.guardrails.length, 0);
  assert.equal(track.getFeatureAtS(500), null);
  assert.equal(track.hasGuardrailAtS(500), false);
});
