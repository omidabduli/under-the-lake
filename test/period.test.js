// The slow swing of the loch, compared with wave theory and with what was measured in Loch Ness.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLoch, theoryPeriodH, MIDDLE, MEASURED_PERIOD_H } from '../src/loch.js';

test('period after a light wind agrees with theory and with the measured one', () => {
  const nx = 128, s = createLoch(nx, 48), at = [];
  s.setWind(5);
  let last = 0;
  while (s.time < 105 * 3600) {
    if (s.time > 14 * 3600) s.setWind(0);
    s.step();
    let tilt = 0; // how much the thermocline follows half a cosine from end to end
    for (let i = 0; i < nx; i++) tilt += ((s.isotherm(i, MIDDLE) || 40) - 40) * Math.cos((Math.PI * (i + 0.5)) / nx);
    if (tilt * last < 0) at.push(s.time / 3600);
    last = tilt;
  }
  const period = (2 * (at.at(-1) - at[0])) / (at.length - 1);
  console.log(`  simulated ${period.toFixed(1)} h, theory ${theoryPeriodH().toFixed(1)} h, measured in August 1984 about ${MEASURED_PERIOD_H} h`);
  assert.ok(Math.abs(period / theoryPeriodH() - 1) < 0.03);
  assert.ok(Math.abs(period / MEASURED_PERIOD_H - 1) < 0.2); // the week of the measurement had warmer water
});
