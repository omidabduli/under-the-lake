// Stratified flow in a vertical slice of a lake.
//
// Equations: 2D non-hydrostatic Boussinesq flow under a rigid lid, written for
// vorticity (om) and stream function (psi), plus heat.
//   u = dpsi/dz,  w = -dpsi/dx,  om = du/dz - dw/dx = laplace(psi)
//   dom/dt + advection = -db/dx + d2(nu om)/dz2 + nuH laplace(om)
//   dT/dt  + advection = d/dz(K dT/dz)
// psi = 0 on the surface and the bed, so no water crosses them and the velocity
// field is divergence-free by construction.
//
// Layout: x to the right (index i), z upwards (index j, j = 0 at the deepest
// level). Arrays are column-major: z runs fastest.
//   cells  c(i,j) = i*nz + j            T, b
//   nodes  n(i,j) = i*(nz+1) + j        psi, om
//   u face (i, j+1/2) = i*nz + j;  w face (i+1/2, j) = i*(nz+1) + j

export const G = 9.81;
const RHO0 = 1000;
const RHO_AIR = 1.2;
const CP = 4190; // heat capacity of water, J/(kg K)

/** Density of fresh water in kg/m3 (McCutcheon et al. 1993). Maximum at 3.98 °C. */
export function waterDensity(T) {
  return 1000 * (1 - ((T + 288.9414) * (T - 3.9863) ** 2) / (508929.2 * (T + 68.12963)));
}

/** Wind stress divided by water density, in m2/s2. Drag grows with speed (Wüest & Lorke 2003 range). */
export function windStress(U) {
  const a = Math.abs(U);
  const cd = a < 5 ? 1.0e-3 : 1.0e-3 + 0.07e-3 * (a - 5);
  return (RHO_AIR * cd * a * U) / RHO0;
}

const mc = (a, b) => { // monotonized central limiter
  if (a * b <= 0) return 0;
  const s = a > 0 ? 1 : -1, x = Math.abs(a), y = Math.abs(b);
  return s * Math.min(2 * x, 2 * y, 0.5 * (x + y));
};

export class LakeSlice {
  /**
   * @param {object} o
   * @param {number} o.length   lake length in m
   * @param {number} o.depth    greatest depth in m
   * @param {number} o.nx,o.nz  number of cells
   * @param {(x:number)=>number} [o.bed]  depth at x, in m (default: a box)
   * @param {(depth:number,x:number)=>number} o.temperature  start temperature
   * @param {(T:number)=>number} [o.density]
   * @param {number} [o.nu0]  largest vertical eddy viscosity, m2/s
   * @param {number} [o.nuH]  horizontal viscosity, m2/s
   * @param {number} [o.cdBed] bed drag coefficient
   * @param {(T:number,time:number,wind:number)=>number} [o.surfaceHeat]  heat into the surface, W/m2
   */
  constructor(o) {
    const { length, depth, nx, nz } = o;
    Object.assign(this, {
      length, depth, nx, nz, dx: length / nx, dz: depth / nz,
      density: o.density ?? waterDensity,
      nu0: o.nu0 ?? 5e-3, nuMin: o.nuMin ?? 1e-5, kMin: o.kMin ?? 1e-6,
      nuH: o.nuH ?? 0.1, cdBed: o.cdBed ?? 2.5e-3,
      surfaceHeat: o.surfaceHeat ?? null, wind: 0,
      time: 0, steps: 0, stress: 0,
    });
    const bed = o.bed ?? (() => depth);
    const { dx, dz } = this;
    this.kb = new Int32Array(nx); // lowest water cell of each column
    for (let i = 0; i < nx; i++) {
      const d = Math.min(depth, Math.max(0, bed((i + 0.5) * dx)));
      this.kb[i] = Math.min(nz, Math.round((depth - d) / dz));
    }
    const nc = nx * nz, nn = (nx + 1) * (nz + 1);
    this.wet = new Uint8Array(nc);
    for (let i = 0; i < nx; i++) for (let j = this.kb[i]; j < nz; j++) this.wet[i * nz + j] = 1;

    this.T = new Float64Array(nc);
    this.b = new Float64Array(nc);
    this.om = new Float64Array(nn);
    this.psi = new Float64Array(nn);
    this.u = new Float64Array((nx + 1) * nz);
    this.w = new Float64Array(nx * (nz + 1));
    this.nu = new Float64Array(nn);
    this.K = new Float64Array(nx * (nz + 1));
    this.T0 = new Float64Array(nc); this.om0 = new Float64Array(nn);
    this.dT = new Float64Array(nc); this.dOm = new Float64Array(nn);

    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      this.T[i * nz + j] = o.temperature(depth - (j + 0.5) * dz, (i + 0.5) * dx);
    }
    this.#prepareSolver();
    this.#diagnose();
  }

  /** Nodes that lie fully in water, and the vertical elimination factors shared by all columns. */
  #prepareSolver() {
    const { nx, nz, dx, dz, kb } = this, N1 = nz + 1;
    this.isNode = new Uint8Array((nx + 1) * N1);
    this.low = new Int32Array(nx + 1).fill(nz); // lowest node of each column
    const nodes = [];
    for (let i = 1; i < nx; i++) {
      this.low[i] = Math.max(kb[i - 1], kb[i]) + 1;
      for (let j = this.low[i]; j < nz; j++) { nodes.push(i * N1 + j); this.isNode[i * N1 + j] = 1; }
    }
    this.node = Int32Array.from(nodes);
    const ax = 1 / (dx * dx), az = 1 / (dz * dz);
    this.pivot = new Float64Array(nz);
    for (let k = 0, prev = 0; k < nz; k++) prev = az * (this.pivot[k] = 1 / (2 * ax + 2 * az - az * prev));
    this.line = new Float64Array(nz);
    this.sweeps = 0;
  }

  /** Solve laplace(psi) = om with psi = 0 on all boundaries.
   *  Each column is solved exactly, then neighbours are matched by sweeping to and fro. A lake is far
   *  longer than it is deep, so a few sweeps from the last solution are enough. */
  solvePsi(om, tol = 1e-5, maxSweeps = 4000) {
    const { nx, nz, dx, dz, psi, low, pivot, line } = this, N1 = nz + 1;
    const ax = 1 / (dx * dx), az = 1 / (dz * dz);
    let n = 0;
    for (; n < maxSweeps; n++) {
      let change = 0, size = 1e-12;
      for (let q = 1; q < nx; q++) {
        const i = n & 1 ? nx - q : q, j0 = low[i], c = i * N1;
        let y = 0;
        for (let j = j0; j < nz; j++) {
          y = (ax * (psi[c + j - N1] + psi[c + j + N1]) - om[c + j] + az * y) * pivot[j - j0];
          line[j] = y;
        }
        let x = 0;
        for (let j = nz - 1; j >= j0; j--) {
          x = line[j] + az * pivot[j - j0] * x;
          const d = Math.abs(x - psi[c + j]), a = Math.abs(x);
          if (d > change) change = d;
          if (a > size) size = a;
          psi[c + j] = x;
        }
      }
      if (change < tol * size) break;
    }
    this.sweeps = n + 1;
  }

  /** Velocities, buoyancy and eddy viscosity from psi, T and om. */
  #diagnose() {
    const { nx, nz, dx, dz, psi, u, w, T, b, om, nu, K, wet, density, nu0, nuMin, kMin } = this, N1 = nz + 1;
    for (let i = 0; i <= nx; i++) for (let j = 0; j < nz; j++) u[i * nz + j] = (psi[i * N1 + j + 1] - psi[i * N1 + j]) / dz;
    for (let i = 0; i < nx; i++) for (let j = 0; j <= nz; j++) w[i * N1 + j] = -(psi[(i + 1) * N1 + j] - psi[i * N1 + j]) / dx;
    for (let c = 0; c < b.length; c++) if (wet[c]) b[c] = (-G * (density(T[c]) - RHO0)) / RHO0;
    // Mixing weakens where warm water sits on cold water (Pacanowski & Philander 1981).
    const mix = (n2, s2) => (n2 <= 0 ? 0 : n2 / (s2 + 1e-9));
    for (const n of this.node) {
      const i = (n / N1) | 0, j = n - i * N1;
      const n2 = (b[i * nz + j] - b[i * nz + j - 1] + b[(i - 1) * nz + j] - b[(i - 1) * nz + j - 1]) / (2 * dz);
      nu[n] = nu0 / (1 + 5 * mix(n2, om[n] ** 2)) ** 2 + nuMin;
    }
    for (let i = 0; i < nx; i++) for (let j = this.kb[i] + 1; j < nz; j++) {
      const s2 = 0.5 * (om[i * N1 + j] ** 2 + om[(i + 1) * N1 + j] ** 2);
      const ri = mix((b[i * nz + j] - b[i * nz + j - 1]) / dz, s2);
      K[i * N1 + j] = nu0 / (1 + 5 * ri) ** 3 + kMin;
    }
  }

  #scalarRate(S, out) {
    const { nx, nz, dx, dz, u, w, K, wet, kb } = this, N1 = nz + 1;
    out.fill(0);
    for (let i = 1; i < nx; i++) {
      for (let j = Math.max(kb[i - 1], kb[i]); j < nz; j++) {
        const v = u[i * nz + j], l = (i - 1) * nz + j, r = i * nz + j;
        let q;
        if (v >= 0) {
          const ll = l - nz; q = S[l];
          if (i > 1 && wet[ll]) q += 0.5 * mc(S[l] - S[ll], S[r] - S[l]);
        } else {
          const rr = r + nz; q = S[r];
          if (i < nx - 1 && wet[rr]) q -= 0.5 * mc(S[r] - S[l], S[rr] - S[r]);
        }
        const f = (v * q) / dx;
        out[l] -= f; out[r] += f;
      }
    }
    for (let i = 0; i < nx; i++) {
      for (let j = kb[i] + 1; j < nz; j++) {
        const v = w[i * N1 + j], lo = i * nz + j - 1, up = lo + 1;
        let q;
        if (v >= 0) { q = S[lo]; if (j - 2 >= kb[i]) q += 0.5 * mc(S[lo] - S[lo - 1], S[up] - S[lo]); }
        else { q = S[up]; if (j + 1 < nz) q -= 0.5 * mc(S[up] - S[lo], S[up + 1] - S[up]); }
        const f = (v * q - (K[i * N1 + j] * (S[up] - S[lo])) / dz) / dz;
        out[lo] -= f; out[up] += f;
      }
    }
  }

  #vorticityRate(om, out) {
    const { nx, nz, dx, dz, psi, b, nu, nuH, cdBed, stress, isNode, u, low } = this, N1 = nz + 1;
    // Value carried through the face between nodes m and p, taken from the side the water comes from.
    const carried = (m, s, v) => { // s: distance in memory from m to p
      const p = m + s;
      if (v >= 0) return isNode[m] ? om[m] + (isNode[m - s] && isNode[p] ? 0.5 * mc(om[m] - om[m - s], om[p] - om[m]) : 0) : om[p];
      return isNode[p] ? om[p] - (isNode[p + s] && isNode[m] ? 0.5 * mc(om[p] - om[m], om[p + s] - om[p]) : 0) : om[m];
    };
    out.fill(0);
    for (let i = 1; i < nx; i++) for (let j = low[i]; j < nz; j++) {
      const n = i * N1 + j, e = n + N1, o = n - N1;
      // East face, and the west face only where the neighbour is not a node that has already handled it.
      const ue = (psi[n + 1] + psi[e + 1] - psi[n - 1] - psi[e - 1]) / (4 * dz), fe = (ue * carried(n, N1, ue)) / dx;
      out[n] -= fe; if (isNode[e]) out[e] += fe;
      if (!isNode[o]) { const v = (psi[n + 1] + psi[o + 1] - psi[n - 1] - psi[o - 1]) / (4 * dz); out[n] += (v * carried(o, N1, v)) / dx; }
      const wt = -(psi[e] + psi[e + 1] - psi[o] - psi[o + 1]) / (4 * dx), ft = (wt * carried(n, 1, wt)) / dz;
      out[n] -= ft; if (isNode[n + 1]) out[n + 1] += ft;
      if (!isNode[n - 1]) { const v = -(psi[e] + psi[e - 1] - psi[o] - psi[o - 1]) / (4 * dx); out[n] += (v * carried(n - 1, 1, v)) / dz; }
      // Buoyancy torque: zero when every layer is level.
      let r = -(b[i * nz + j] + b[i * nz + j - 1] - b[(i - 1) * nz + j] - b[(i - 1) * nz + j - 1]) / (2 * dx);
      // Vertical friction. The wind enters at the surface, drag at the bed.
      const mid = nu[n] * om[n];
      const top = j + 1 === nz ? stress : nu[n + 1] * om[n + 1];
      let bottom;
      if (isNode[n - 1]) bottom = nu[n - 1] * om[n - 1];
      else { const ub = u[i * nz + j - 1]; bottom = cdBed * Math.abs(ub) * ub; }
      r += (top - 2 * mid + bottom) / (dz * dz);
      if (nuH) r += (nuH * ((isNode[e] ? om[e] - om[n] : 0) + (isNode[o] ? om[o] - om[n] : 0))) / (dx * dx);
      out[n] += r;
    }
  }

  /** Largest stable time step in s. */
  maxStep(limit = 120) {
    const { nx, nz, dx, dz, u, w, b, kb, nu0, nuMin, nuH } = this, N1 = nz + 1;
    let c = 1e-9, n2 = 1e-9;
    for (let i = 0; i < nx; i++) for (let j = kb[i]; j < nz; j++) {
      const a = Math.max(Math.abs(u[i * nz + j]), Math.abs(u[(i + 1) * nz + j])) / dx
              + Math.max(Math.abs(w[i * N1 + j]), Math.abs(w[i * N1 + j + 1])) / dz;
      if (a > c) c = a;
      if (j > kb[i]) n2 = Math.max(n2, Math.abs(b[i * nz + j] - b[i * nz + j - 1]) / dz);
    }
    return Math.min(limit, 0.6 / c, 1.6 / Math.sqrt(n2), (0.3 * dz * dz) / (nu0 + nuMin), nuH ? (0.3 * dx * dx) / nuH : Infinity);
  }

  /** Sun and air act on the top cells. Peat-brown water stops nearly all sunlight in the first metres. */
  #warm(out) {
    const { nx, nz, dz, T, kb, time, wind, surfaceHeat } = this;
    for (let i = 0; i < nx; i++) if (kb[i] < nz) {
      const top = i * nz + nz - 1;
      out[top] += surfaceHeat(T[top], time, wind) / (RHO0 * CP * dz);
    }
  }

  /** One step of the three-stage SSP Runge-Kutta method. Returns the step used. */
  step(limit) {
    const dt = this.maxStep(limit), { T, om, node, dT, dOm, T0, om0 } = this;
    T0.set(T); om0.set(om);
    for (const [a, c] of [[0, 1], [0.75, 0.25], [1 / 3, 2 / 3]]) {
      this.#scalarRate(T, dT);
      if (this.surfaceHeat) this.#warm(dT);
      this.#vorticityRate(om, dOm);
      for (let k = 0; k < T.length; k++) T[k] = a * T0[k] + c * (T[k] + dt * dT[k]);
      for (let k = 0; k < node.length; k++) { const n = node[k]; om[n] = a * om0[n] + c * (om[n] + dt * dOm[n]); }
      this.solvePsi(om);
      this.#diagnose();
    }
    this.time += dt; this.steps++;
    return dt;
  }

  setWind(U) { this.wind = U; this.stress = windStress(U); }

  /** Depth of the isotherm Tq in column i, in m (NaN when it is not there). */
  isotherm(i, Tq) {
    const { nz, dz, T, kb, depth } = this;
    for (let j = nz - 1; j > kb[i]; j--) {
      const a = T[i * nz + j], c = T[i * nz + j - 1];
      if (a >= Tq && c < Tq) return depth - (j + 0.5 - (a - Tq) / (a - c)) * dz;
    }
    return T[i * nz + nz - 1] < Tq ? 0 : NaN;
  }

  /** Height of the real water surface in each column, in m, with mean zero.
   *  The model keeps the surface flat, so the height follows from the push the lid must give:
   *  the depth-averaged momentum balance, g H dh/dx = wind - bed drag - d/dx(int u2) + int int db/dx. */
  surface(out = new Float64Array(this.nx)) {
    const { nx, nz, dx, dz, u, b, kb, stress, cdBed } = this;
    const flux = (i) => { // int u2 dz through the middle of column i
      let s = 0;
      for (let j = kb[i]; j < nz; j++) s += (0.5 * (u[i * nz + j] + u[(i + 1) * nz + j])) ** 2;
      return s * dz;
    };
    let mean = 0, prev = flux(0);
    out[0] = 0;
    for (let i = 1; i < nx; i++) {
      const k0 = Math.max(kb[i - 1], kb[i]), next = flux(i);
      let above = 0, push = 0;
      for (let j = nz - 1; j >= k0; j--) {
        const g = ((b[i * nz + j] - b[(i - 1) * nz + j]) / dx) * dz;
        push += (above + 0.5 * g) * dz; above += g;
      }
      const ub = u[i * nz + k0];
      out[i] = out[i - 1] + (dx * (stress - cdBed * Math.abs(ub) * ub - (next - prev) / dx + push)) / (G * (nz - k0) * dz);
      prev = next; mean += out[i];
    }
    for (let i = 0; i < nx; i++) out[i] -= mean / nx;
    return out;
  }

  heat() { let s = 0; for (let c = 0; c < this.T.length; c++) if (this.wet[c]) s += this.T[c]; return s * this.dx * this.dz; }
}

/** Speed squared (m2/s2) of the slowest-mode long wave over water of the given depth, for any layering.
 *  Solves phi'' + (N2 / c2) phi = 0 with phi = 0 at the surface and the bed. */
export function waveSpeed2(depth, buoyancyAt, n = 160) {
  const h = depth / n, N2 = [];
  for (let j = 1; j < n; j++) N2.push(Math.max(0, (buoyancyAt((j - 0.5) * h) - buoyancyAt((j + 0.5) * h)) / h));
  return h * h * largestEigen(N2);
}

/** Largest mu in -(q[i-1] - 2 q[i] + q[i+1]) mu = weight[i] q[i], by inverse iteration. */
function largestEigen(weight) {
  const m = weight.length, cp = new Float64Array(m), dp = new Float64Array(m), y = new Float64Array(m);
  let q = Float64Array.from(weight, (_, i) => Math.sin((Math.PI * (i + 1)) / (m + 1))), mu = 0;
  for (let it = 0; it < 60; it++) {
    cp[0] = -0.5; dp[0] = (weight[0] * q[0]) / 2;
    for (let i = 1; i < m; i++) { const d = 2 + cp[i - 1]; cp[i] = -1 / d; dp[i] = (weight[i] * q[i] + dp[i - 1]) / d; }
    y[m - 1] = dp[m - 1];
    for (let i = m - 2; i >= 0; i--) y[i] = dp[i] - cp[i] * y[i + 1];
    mu = Math.max(...y);
    q = y.map((v) => v / mu);
  }
  return mu;
}

/** Period in s of the slowest standing wave in a basin, from the long-wave speed at each point:
 *  c2(x) q'' = -(2 pi / T)^2 q for the transport q, which is zero at both ends. */
export function standingPeriod(length, speed2At, n = 400) {
  const dx = length / n, weight = [];
  for (let i = 1; i < n; i++) { const c2 = speed2At(i * dx); if (c2 > 0) weight.push(1 / c2); }
  return 2 * Math.PI * dx * Math.sqrt(largestEigen(weight));
}

/** The same for two sharp layers. h1: upper layer in m, gr: reduced gravity in m/s2. */
export const twoLayerPeriod = ({ length, h1, depthAt, gr }) =>
  standingPeriod(length, (x) => { const h2 = depthAt(x) - h1; return h2 > 0 ? (gr * h1 * h2) / (h1 + h2) : 0; });
