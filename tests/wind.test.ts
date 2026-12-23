import assert from "node:assert/strict";
import test from "node:test";
import { WindManager } from "../src/engine/animation/WindManager";
import { DEFAULT_CONFIG, mergeConfig } from "../src/engine/core/Config";
import { createSharedUniforms } from "../src/engine/materials/SharedUniforms";

test("wind settings reach the shared uniforms", () => {
  const u = createSharedUniforms();
  const c = mergeConfig(DEFAULT_CONFIG);
  Object.assign(c.wind, { direction: 90, strength: 0.9, gustStrength: 0.2, gustFrequency: 2, turbulence: 0.1, treeFlex: 0.5, grassFlex: 2, leafMovement: 1.5 });
  c.wind.zones = [{ x: 1, z: 2, radius: 3, strength: 0.25 }];
  new WindManager(u).configure(c);
  assert.ok(Math.abs(u.uWindDir.value.x) < 1e-9 && Math.abs(u.uWindDir.value.y - 1) < 1e-9);
  assert.deepEqual(u.uWind.value.toArray(), [0.9, 0.2, 2, 0.1]);
  assert.deepEqual(u.uFlex.value.toArray(), [0.5, 2, 1.5, 0]);
  assert.deepEqual(u.uWindZones.value[0].toArray(), [1, 2, 3, 0.25]);
  assert.deepEqual(u.uWindZones.value[1].toArray(), [0, 0, 0, 1]);
});

test("phase and gust travel advance continuously and never jump when speed changes", () => {
  const u = createSharedUniforms();
  const w = new WindManager(u);
  const c = mergeConfig(DEFAULT_CONFIG);
  w.configure(c);
  w.update(10);
  const phase = u.uWindPhase.value;
  const travel = u.uWindTravel.value.clone();
  c.wind.speed = 3;
  w.configure(c);
  assert.equal(u.uWindPhase.value, phase);
  assert.ok(u.uWindTravel.value.equals(travel));
  w.update(0.016);
  assert.ok(u.uWindPhase.value > phase && u.uWindPhase.value - phase < 0.1);
});
