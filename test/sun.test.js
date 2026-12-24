// Sun and air: the heat that enters is the heat that is stored, and a day changes a deep loch only a little.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LakeSlice } from '../src/engine.js';
import { createLoch, sunHeight, hourOfDay } from '../src/loch.js';

test('stored heat equals the heat that came in', () => {
  const L = 2000, s = new LakeSlice({ length: L, depth: 40, nx: 20, nz: 20, temperature: () => 10, surfaceHeat: () => 200 });
  const h0 = s.heat();
  while (s.time < 86400) s.step();
  const expected = (200 * L * s.time) / (1000 * 4190);
  assert.ok(Math.abs((s.heat() - h0) / expected - 1) < 1e-9);
});

test('the sun is up for about 11.5 hours at 57.3 degrees north at the end of September', () => {
  let up = 0;
  for (let m = 0; m < 1440; m++) if (sunHeight(m / 60) > 0) up++;
  console.log(`  ${(up / 60).toFixed(1)} h of daylight`);
  assert.ok(Math.abs(up / 60 - 11.5) < 0.4);
});

test('calm days warm the top by day and cool it by night, by tenths of a degree', () => {
  const nx = 64, nz = 48, s = createLoch(nx, nz), log = [];
  while (s.time < 48 * 3600) { s.step(); log.push([hourOfDay(s.time), s.T[32 * nz + nz - 1], s.time / 3600]); }
  const second = log.filter((p) => p[2] > 22), warm = second.reduce((a, p) => (p[1] > a[1] ? p : a)), cold = second.reduce((a, p) => (p[1] < a[1] ? p : a));
  console.log(`  coldest ${cold[1].toFixed(2)} at ${cold[0].toFixed(0)}:00, warmest ${warm[1].toFixed(2)} at ${warm[0].toFixed(0)}:00`);
  assert.ok(warm[1] - cold[1] > 0.05 && warm[1] - cold[1] < 1.5);
  assert.ok(warm[0] > 12 && warm[0] < 19);
});
