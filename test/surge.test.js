// The steep front that follows a gale, compared with what was measured in Loch Ness.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLoch, MIDDLE } from '../src/loch.js';

function run({ wind, hours, until, nx = 128, nz = 48 }) {
  const s = createLoch(nx, nz), west = Math.round(nx * 0.06), log = [];
  s.setWind(wind);
  while (s.time < until * 3600) {
    if (s.time > hours * 3600) s.setWind(0);
    s.step();
    log.push({ h: s.time / 3600, d: s.isotherm(west, MIDDLE) });
  }
  return log;
}
// Times at which the west end crosses its own mean depth, going down.
function downCrossings(log, from) {
  const part = log.filter((p) => p.h > from), mean = part.reduce((a, p) => a + p.d, 0) / part.length, out = [];
  for (let k = 1; k < part.length; k++) if (part[k - 1].d < mean && part[k].d >= mean) {
    if (!out.length || part[k].h - out.at(-1) > 20) out.push(part[k].h);
  }
  return out;
}

test('after a gale the warm water arrives fast and leaves slowly, as in the real loch', () => {
  const log = run({ wind: 14, hours: 12, until: 170 }), c = downCrossings(log, 14);
  const one = log.filter((p) => p.h >= c[0] - 8 && p.h < c[1] - 8);
  const top = one.reduce((a, p) => (p.d < a.d ? p : a)), low = one.reduce((a, p) => (p.d > a.d ? p : a));
  const rise = low.h - top.h, fall = c[1] - c[0] - rise;
  console.log(`  period ${(c[1] - c[0]).toFixed(1)} h, warming ${rise.toFixed(1)} h, cooling ${fall.toFixed(1)} h (measured 18 and 36), depth ${top.d.toFixed(0)} to ${low.d.toFixed(0)} m`);
  assert.ok(rise > 0 && rise < fall);
  assert.ok(low.d - top.d > 40);
});
