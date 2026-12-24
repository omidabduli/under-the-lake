// Loch Ness as the page simulates it.
//
// Length and greatest depth are the real ones. The bed is simplified: steep ends and two
// deep basins with a gentle rise between them.
// Temperatures are those reported for 29 September 1983 (Shine & Martin 1988): 11.3 °C above
// a thermocline at 40 m. Deep water stays near 5.6 °C all year.
import { LakeSlice, twoLayerPeriod, standingPeriod, waveSpeed2, waterDensity, G } from './engine.js?v=202612242119';

export const LOCH = { length: 36200, depth: 230, warm: 11.3, cold: 5.6, thermocline: 40, thickness: 8 };
export const MIDDLE = (LOCH.warm + LOCH.cold) / 2; // the isotherm that marks the thermocline
export const MEASURED_PERIOD_H = 54;

const smooth = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

export function bed(x) {
  const { length: L, depth: D } = LOCH, s = x / L;
  const ends = smooth(x / 4200 + 0.2) * smooth((L - x) / 5200 + 0.18);
  const basins = 1 - 0.15 * Math.exp(-(((s - 0.45) / 0.11) ** 2)) - 0.1 * smooth((s - 0.55) / 0.35)
    - 0.03 * (1 + Math.sin(19 * s + 1.2)) * smooth(s * 4) * smooth((1 - s) * 4);
  return D * ends * basins;
}

export const temperature = (d) =>
  LOCH.cold + (LOCH.warm - LOCH.cold) * 0.5 * (1 - Math.tanh((d - LOCH.thermocline) / LOCH.thickness));

// ---------- an ordinary, half-cloudy day at the end of September ----------
export const START_HOUR = 8;
const LAT = (57.3 * Math.PI) / 180, DECL = (-2.4 * Math.PI) / 180;
export const hourOfDay = (seconds) => (START_HOUR + seconds / 3600) % 24;

/** Sine of the height of the sun. Below zero at night. */
export const sunHeight = (hour) =>
  Math.sin(LAT) * Math.sin(DECL) + Math.cos(LAT) * Math.cos(DECL) * Math.cos(((hour - 12) * Math.PI) / 12);

/** Air temperature in °C: coldest at 3 in the morning, warmest at 3 in the afternoon. */
export const airTemperature = (hour) => 11 + 4 * Math.cos(((hour - 15) * Math.PI) / 12);

/** Heat into the loch in W/m2: sunlight, and the exchange with the air after Edinger et al. (1968).
 *  Q = sun + K (dew point - water), where K grows with the wind. */
export function surfaceHeat(water, seconds, wind) {
  const hour = hourOfDay(seconds), high = Math.max(0, sunHeight(hour));
  const sun = 0.6 * 0.94 * 1000 * high ** 1.15; // 0.6 for clouds, 0.94 enters the water
  const dew = airTemperature(hour) - 3, mean = (water + dew) / 2;
  const beta = 0.35 + 0.015 * mean + 0.0012 * mean * mean, f = 9.2 + 0.46 * wind * wind;
  return sun + (4.5 + 0.05 * water + (beta + 0.47) * f) * (dew - water);
}

export const createLoch = (nx = 192, nz = 56, extra = {}) =>
  new LakeSlice({ length: LOCH.length, depth: LOCH.depth, nx, nz, bed, temperature, surfaceHeat, ...extra });

/** Period in hours from linear long-wave theory, for the same bed and the same temperature profile.
 *  As in two-layer theory, the wave ends where the thermocline meets the bed. */
export function theoryPeriodH() {
  const buoyancy = (d) => (-G * (waterDensity(temperature(d)) - 1000)) / 1000, memo = new Map();
  const speed2 = (x) => {
    const h = Math.round(bed(x));
    if (!memo.has(h)) memo.set(h, h > LOCH.thermocline ? waveSpeed2(h, buoyancy) : 0);
    return memo.get(h);
  };
  return standingPeriod(LOCH.length, speed2) / 3600;
}

/** The same for two sharp layers. */
export function twoLayerPeriodH() {
  const gr = (G * (waterDensity(LOCH.cold) - waterDensity(LOCH.warm))) / 1000;
  return twoLayerPeriod({ length: LOCH.length, h1: LOCH.thermocline, depthAt: bed, gr }) / 3600;
}
