// Internal waves with a known exact answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LakeSlice, twoLayerPeriod, waveSpeed2, waterDensity, G } from '../src/engine.js';

const crossings = (values, times) => {
  const out = [];
  for (let k = 1; k < values.length; k++) if (values[k - 1] * values[k] < 0) {
    out.push(times[k - 1] + (times[k] - times[k - 1]) * values[k - 1] / (values[k - 1] - values[k]));
  }
  return out;
};

test('evenly layered box: period matches the exact dispersion relation', () => {
  // w = N k / sqrt(k2 + m2), Boussinesq flow with constant N.
  const L = 600, D = 100, N = 0.01, k = Math.PI / L, m = Math.PI / D;
  const alpha = (N * N) / G; // with density = 1000 (1 - alpha T) and T = height
  const s = new LakeSlice({
    length: L, depth: D, nx: 60, nz: 40, nu0: 0, nuMin: 1e-7, kMin: 0, nuH: 0, cdBed: 0,
    density: (T) => 1000 * (1 - alpha * T),
    temperature: (d, x) => (D - d) + 0.5 * Math.cos(k * x) * Math.sin(m * d),
  });
  const exact = (2 * Math.PI * Math.sqrt(k * k + m * m)) / (N * k), t = [], v = [], mid = 30 * 41 + 20;
  while (s.time < 1.3 * exact) { s.step(20); t.push(s.time); v.push(s.psi[mid]); }
  const c = crossings(v, t), period = 2 * (c[1] - c[0]);
  console.log(`  exact ${exact.toFixed(0)} s, simulated ${period.toFixed(0)} s`);
  assert.ok(Math.abs(period / exact - 1) < 0.01);
});

test('two-layer theory on a flat bed equals the Merian formula', () => {
  const gr = 0.005, h1 = 40, H = 200, L = 30000;
  const merian = (2 * L) / Math.sqrt((gr * h1 * (H - h1)) / H);
  assert.ok(Math.abs(twoLayerPeriod({ length: L, h1, depthAt: () => H, gr }) / merian - 1) < 1e-3);
});

test('long-wave speed for even layering equals N H / pi', () => {
  assert.ok(Math.abs(Math.sqrt(waveSpeed2(100, (d) => -1e-4 * d)) / (0.01 * 100 / Math.PI) - 1) < 1e-3);
});

test('surface rises where the lower layer sinks, by the two-layer ratio', () => {
  // Free wave between two layers: surface / interface = (g'/g) (h2/H).
  const L = 20000, H = 200, h1 = 60, warm = 12, cold = 5.6, a = 2;
  const s = new LakeSlice({ length: L, depth: H, nx: 80, nz: 100, nu0: 1e-4, cdBed: 0,
    temperature: (d, x) => cold + (warm - cold) * 0.5 * (1 - Math.tanh((d - h1 - a * Math.cos(Math.PI * x / L)) / 3)) });
  s.step(5);
  const eta = s.surface(), gr = G * (waterDensity(cold) - waterDensity(warm)) / 1000;
  const expected = (gr / G) * ((H - h1) / H) * a;
  console.log(`  expected ${(expected * 1000).toFixed(3)} mm, simulated ${(eta[0] * 1000).toFixed(3)} mm`);
  assert.ok(Math.abs(eta[0] / expected - 1) < 0.05);
});

test('water at rest over an uneven bed stays at rest, and heat is conserved', () => {
  const s = new LakeSlice({ length: 10000, depth: 100, nx: 60, nz: 40, bed: (x) => 20 + 80 * Math.sin(Math.PI * x / 10000),
    nu0: 0, kMin: 0, temperature: (d) => 6 + 6 * Math.exp(-d / 20) }); // no diffusion: it would drive a real, slow flow on slopes
  const h0 = s.heat();
  for (let k = 0; k < 50; k++) s.step();
  assert.ok(Math.max(...s.u.map(Math.abs)) < 1e-12);
  s.nu0 = 5e-3; s.setWind(15);
  for (let k = 0; k < 300; k++) s.step();
  assert.ok(Math.abs(s.heat() / h0 - 1) < 1e-10);
  assert.ok(Math.max(...s.T) <= 12.0001);
});
