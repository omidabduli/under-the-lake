// Runs the loch away from the page, so drawing and scrolling stay smooth.
import { createLoch, MIDDLE, LOCH } from './loch.js?v=202612242119';

let loch, grid;

function start({ nx, nz }) {
  grid = { nx, nz };
  loch = createLoch(nx, nz);
}

function snapshot() {
  const { nx, nz, T, u, w, kb } = loch;
  const heat = Float32Array.from(T), along = Float32Array.from(u), up = Float32Array.from(w);
  // Give the cells below the bed the temperature of the water above, so the drawing has no seams.
  for (let i = 0; i < nx; i++) heat.fill(T[i * nz + Math.min(kb[i], nz - 1)], i * nz, i * nz + kb[i]);
  let top = Infinity, low = -Infinity, coldest = Infinity, warmest = -Infinity;
  for (let i = 0; i < nx; i++) {
    const d = loch.isotherm(i, MIDDLE);
    if (d < top) top = d;
    if (d > low) low = d;
  }
  for (let c = 0; c < T.length; c++) if (loch.wet[c]) { if (T[c] < coldest) coldest = T[c]; if (T[c] > warmest) warmest = T[c]; }
  // Mean temperature of the top cell, of the warm layer 12 to 20 m down, and of the water below 130 m.
  let skin = 0, mixed = 0, wetTops = 0, count = 0, deep = 0, deepCount = 0;
  for (let i = 0; i < nx; i++) {
    if (kb[i] < nz) { skin += T[i * nz + nz - 1]; wetTops++; }
    for (let j = Math.max(kb[i], nz - Math.round(20 / loch.dz)); j < nz - Math.round(12 / loch.dz); j++) {
      if (T[i * nz + j] > MIDDLE) { mixed += T[i * nz + j]; count++; }
    }
    for (let j = kb[i]; j < nz - Math.round(130 / loch.dz); j++) { deep += T[i * nz + j]; deepCount++; }
  }
  const eta = loch.surface();
  let hi = -Infinity, lo = Infinity;
  for (const v of eta) { if (v > hi) hi = v; if (v < lo) lo = v; }
  return {
    nx, nz, heat, along, up, hours: loch.time / 3600, skin: skin / wetTops, mixed: count ? mixed / count : skin / wetTops, deep: deep / deepCount,
    wave: low > top ? low - top : 0, surface: hi - lo,
    stirred: warmest - coldest < 0.35 * (LOCH.warm - LOCH.cold),
  };
}

onmessage = ({ data }) => {
  if (data.start) start(data.start);
  if (data.restart) start(grid);
  const { seconds = 0, wind = 0, budget = 24 } = data, end = loch.time + seconds, t0 = performance.now();
  loch.setWind(wind);
  // On a slow phone the loch runs a little slower instead of stuttering.
  while (loch.time < end && performance.now() - t0 < budget) loch.step(Math.max(1, end - loch.time));
  const s = snapshot();
  postMessage(s, [s.heat.buffer, s.along.buffer, s.up.buffer]);
};
