import { LOCH, MIDDLE, START_HOUR, bed, sunHeight, airTemperature } from './loch.js?v=202612242123';
import { Scene } from './scene.js?v=202612242123';

const HOURS_PER_SECOND = 3;
const $ = (id) => document.getElementById(id);
const scene = $('scene'), slider = $('wind'), ink = $('ink'), pen = ink.getContext('2d');
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const small = matchMedia('(max-width: 760px), (pointer: coarse)').matches;
const grid = small ? { nx: 144, nz: 48 } : { nx: 192, nz: 56 };

// ---------- the picture ----------
const bedLine = Float32Array.from({ length: 512 }, (_, i) => bed(((i + 0.5) / 512) * LOCH.length) / LOCH.depth);
let picture;
try {
  picture = new Scene($('picture'), { cold: LOCH.cold, warm: LOCH.warm, bed: bedLine });
} catch (e) {
  console.error(e);
  $('lake').insertAdjacentHTML('beforeend', '<p class="failed">This picture needs WebGL 2, which your browser does not offer.</p>');
  throw e;
}
{ // colours live in lake.css
  const s = getComputedStyle(document.documentElement);
  picture.setPalette(Object.fromEntries(Scene.palette.map((k) => {
    const hex = s.getPropertyValue('--' + k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())).trim();
    return [k, [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)];
  })));
}

let view = { w: 1, h: 1 }, box = { x: 0, y: 0, w: 1, h: 1 }, horizon = 1, sky = 40, climb = 60, low = 50, textEnd = 0;
let detail = Math.min(small ? 1.25 : 1.5, devicePixelRatio || 1), steps = small ? 24 : 44;
function resize() {
  const r = scene.getBoundingClientRect(), l = $('lake').getBoundingClientRect(), sharp = Math.min(2, devicePixelRatio || 1);
  view = { w: r.width, h: r.height };
  box = { x: l.left - r.left, y: l.top - r.top, w: l.width, h: l.height };
  const words = Math.max(...[...scene.querySelectorAll('.words p, .numbers dd')].map((e) => e.getBoundingClientRect().bottom - r.top).filter((y) => y < box.y));
  horizon = box.y - Math.min(58, (box.y - words) * 0.42);
  climb = view.w > 760 ? Math.max(96, horizon * 0.35) : Math.max(56, horizon - words - 16); // clear of the hills, below the words
  low = Math.min(climb, Math.max(30, horizon - words - 20));
  textEnd = view.w > 760 ? lineEnd() - r.left : 0;
  sky = Math.max(12, box.y - words - 12); // room for the wind, clear of the words
  ink.width = Math.round(r.width * sharp); ink.height = Math.round(r.height * sharp);
  pen.setTransform(sharp, 0, 0, sharp, 0, 0);
  fit();
  $('stretch').textContent = `about ${Math.round((box.h / LOCH.depth) / (box.w / LOCH.length) / 5) * 5}`;
}
/** Right end of the line under the title: the sun and the moon stay low until they have passed it. */
function lineEnd() {
  const range = document.createRange(); range.selectNodeContents(scene.querySelector('.words p'));
  return range.getBoundingClientRect().right;
}
function fit() {
  const c = $('picture');
  c.width = Math.round(view.w * detail); c.height = Math.round(view.h * detail);
}
const watch = new ResizeObserver(resize);
watch.observe(scene); watch.observe($('lake')); // the lake also moves when the words around it wrap
resize();

// ---------- the loch, in a worker ----------
const worker = new Worker(new URL('./worker.js?v=202612242123', import.meta.url), { type: 'module' });
const pace = () => [(box.w / LOCH.length) * HOURS_PER_SECOND * 3600, (box.h / LOCH.depth) * HOURS_PER_SECOND * 3600]; // m/s to pixels per second
let state = null, waiting = true, owed = 0, wind = 0, running = !still, restart = false;
worker.onmessage = ({ data }) => { state = data; waiting = false; picture.setWater(data, ...pace()); numbers(); };
worker.onerror = (e) => console.error('worker', e.message);
// With reduced motion the page opens on a finished swing and moves only once it is used.
worker.postMessage(still ? { start: grid, seconds: 9.5 * 3600, wind: 14, budget: 5000 } : { start: grid });

// ---------- wind: drag the slider or the picture, let go and it stops ----------
let touched = false, dragging = null, calmTimer = 0;
function setWind(v) {
  wind = Math.round(Math.max(-20, Math.min(20, v)));
  slider.value = wind;
  const from = wind > 0 ? 'south-west' : 'north-east';
  $('speed').textContent = wind ? `${Math.abs(wind)} m/s ${wind > 0 ? 'SW' : 'NE'}` : 'Calm';
  slider.setAttribute('aria-valuetext', wind ? `${Math.abs(wind)} metres per second from the ${from}` : 'Calm');
}
function use() { touched = true; running = true; clearTimeout(calmTimer); }

slider.addEventListener('input', () => { use(); setWind(+slider.value); });
for (const type of ['pointerup', 'pointercancel']) slider.addEventListener(type, () => setWind(0));
slider.addEventListener('keyup', () => { clearTimeout(calmTimer); calmTimer = setTimeout(() => setWind(0), 3000); });
scene.addEventListener('pointerdown', (e) => {
  if (e.button || e.target.closest('.control, a')) return;
  dragging = { id: e.pointerId, x: e.clientX };
  scene.setPointerCapture(e.pointerId);
});
scene.addEventListener('pointermove', (e) => {
  if (dragging?.id !== e.pointerId) return;
  use();
  setWind(((e.clientX - dragging.x) / Math.min(260, view.w * 0.3)) * 20);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) scene.addEventListener(type, () => {
  if (dragging) { dragging = null; setWind(0); }
});
$('restart').addEventListener('click', () => { use(); setWind(0); restart = true; });

// ---------- words ----------
let shown = '', lastNumbers = 0;
function numbers() {
  const now = performance.now();
  if (now - lastNumbers < 120) return;
  lastNumbers = now;
  const mm = state.surface * 1000;
  $('surface').textContent = `${mm < 0.5 ? 0 : Math.round(mm)} mm`;
  $('wave').textContent = `${Math.round(state.wave)} m`;
  const total = START_HOUR + state.hours, hour = total % 24;
  $('epi').querySelector('i').textContent = `${state.mixed.toFixed(1)} °C`;
  $('hypo').querySelector('i').textContent = `${state.deep.toFixed(1)} °C`;
  $('skin').textContent = `${state.skin.toFixed(1)} °C`;
  $('clock').textContent = `Day ${Math.floor(total / 24) + 1}, ${String(Math.floor(hour)).padStart(2, '0')}:00. Air ${Math.round(airTemperature(hour))} °C`;
  const text = state.stirred ? 'You have mixed the whole loch.'
    : wind ? 'The wind is blowing.'
    : state.wave > 6 ? 'The wind has stopped. The loch has not.'
    : 'Drag to blow.';
  if (text !== shown) $('caption').textContent = shown = text;
}

// ---------- names of the layers ----------
/** Depth of the thermocline in pixels below the surface, at a place along the loch (0 to 1). */
function lineAt(x) {
  const { nx, nz, heat } = state, i = Math.min(nx - 1, (x * nx) | 0);
  for (let j = nz - 1; j > 0; j--) {
    const a = heat[i * nz + j], b = heat[i * nz + j - 1];
    if (a < MIDDLE) return 0;
    if (b < MIDDLE) return ((nz - j - 0.5 + (a - MIDDLE) / (a - b)) / nz) * box.h;
  }
  return box.h;
}
/** A name sits in one of a few places. When its layer gets too thin there, it fades and moves to a better one. */
class Name {
  constructor(id, places, fit) { Object.assign(this, { el: $(id), places, fit, at: 0, y: null, hiddenFor: 1 }); }
  update(dt) {
    let spot = this.fit(this.places[this.at]);
    if (!spot) {
      this.el.style.opacity = 0; this.hiddenFor += dt;
      if (this.hiddenFor < 0.3) return;
      const next = this.places.findIndex((x) => this.fit(x));
      if (next < 0) return;
      this.at = next; this.y = null; spot = this.fit(this.places[next]);
    }
    this.hiddenFor = 0;
    this.y = this.y === null ? spot.y : this.y + (spot.y - this.y) * Math.min(1, dt * 6);
    this.el.classList.toggle('tight', !!spot.tight);
    this.el.style.transform = `translate(${(this.places[this.at] * box.w).toFixed(1)}px, ${this.y.toFixed(1)}px) translate(-50%, ${spot.hang ? '0' : '-50%'})`;
    this.el.style.opacity = 1;
  }
}
const one = small ? 24 : 32, two = small ? 40 : 50; // room for one or two lines, in pixels
const names = [
  new Name('epi', small ? [0.7, 0.3, 0.5] : [0.78, 0.2, 0.5], (x) => { const d = lineAt(x); return d > one && { y: d / 2, tight: d < two + 14 }; }),
  new Name('meta', small ? [0.27, 0.66] : [0.3, 0.7], (x) => { // not where the front is passing
    const d = lineAt(x); if (Math.max(Math.abs(lineAt(x - 0.09) - d), Math.abs(lineAt(x + 0.09) - d)) > 16) return false;
    return d > 6 && d < box.h * 0.6 - two * 1.6 && { y: d + 9, hang: true }; }),
  new Name('hypo', [0.5], () => ({ y: box.h * 0.62 })),
];

// ---------- sun and moon ----------
const ease = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Where they stand and how much light there is. The sun crosses the picture from left to right. */
function light() {
  const hour = (START_HOUR + state.hours) % 24, up = sunHeight(hour);
  const across = (h) => (0.1 + 0.8 * ((h - 6) / 12)) * view.w;
  const place = (x, height) => ({ x, y: horizon - height * (low + (climb - low) * ease(textEnd + 10, textEnd + 130, x)) });
  return {
    sun: place(across(hour), up / 0.505), moon: place(across((hour + 12) % 24), -up / 0.575),
    day: ease(0.02, 0.34, up), dusk: Math.exp(-(((up - 0.03) / 0.17) ** 2)), night: ease(0.02, -0.2, up), mixed: state.mixed,
  };
}

// ---------- drifting motes, wind and boat ----------
const TRAIL = 9, COUNT = small ? 260 : 620;
const motes = Array.from({ length: COUNT }, () => ({ life: 0, xs: new Float32Array(TRAIL), ys: new Float32Array(TRAIL) }));
const gusts = Array.from({ length: 26 }, () => ({ x: Math.random(), y: Math.random(), s: 0.6 + Math.random() * 0.8 }));
const WARM = '#ffd9a0', COLD = '#a9e2ee', DARK = '#0e171d', LAMP = '#ffcf8a';
let markTime = 0;
function place(m) {
  do { m.x = Math.random(); m.y = Math.random() ** 1.5 * 0.97 + 0.01; } while (m.y > bedLine[(m.x * 512) | 0] - 0.02 || bedLine[(m.x * 512) | 0] < 0.34);
  m.life = m.full = 3 + Math.random() * 5;
  m.xs.fill(m.x); m.ys.fill(m.y);
}
function drawInk(dt, now) {
  const { nx, nz } = state, [sx, sy] = pace();
  pen.clearRect(0, 0, view.w, view.h);
  pen.lineCap = 'round';

  // Motes: each leaves a short trail along the way it really came.
  const mark = (markTime += running ? dt : 0) > 0.045;
  if (mark) markTime = 0;
  const lines = Array.from({ length: 6 }, () => []);
  for (const m of motes) {
    if ((m.life -= dt) <= 0) place(m);
    const i = Math.min(nx - 1, (m.x * nx) | 0), j = Math.min(nz - 1, ((1 - m.y) * nz) | 0);
    const fx = m.x * nx - i, fz = (1 - m.y) * nz - j;
    const vx = (state.along[i * nz + j] * (1 - fx) + state.along[(i + 1) * nz + j] * fx) * sx;
    const vy = -(state.up[i * (nz + 1) + j] * (1 - fz) + state.up[i * (nz + 1) + j + 1] * fz) * sy;
    if (running) { m.x += (vx * dt) / box.w; m.y += (vy * dt) / box.h; }
    if (m.x <= 0.002 || m.x >= 0.998 || bedLine[(m.x * 512) | 0] < 0.3 || m.y <= 0.004 || m.y > bedLine[(m.x * 512) | 0] - 0.01) { m.life = 0; continue; }
    if (mark) { m.xs.copyWithin(1, 0); m.ys.copyWithin(1, 0); m.xs[0] = m.x; m.ys[0] = m.y; }
    const warm = (state.heat[i * nz + j] - LOCH.cold) / (LOCH.warm - LOCH.cold) > 0.5 ? 0 : 3;
    const fade = Math.min(1, m.life, m.full - m.life) < 0.6;
    let x = box.x + m.x * box.w, y = box.y + m.y * box.h;
    for (let k = 0; k < TRAIL; k++) {
      const a = box.x + m.xs[k] * box.w, b = box.y + m.ys[k] * box.h;
      lines[warm + Math.min(2, ((k / 3) | 0) + (fade ? 1 : 0))].push(x, y, k ? a : a - 0.4, b);
      x = a; y = b;
    }
  }
  pen.save(); pen.beginPath(); pen.rect(box.x, box.y, box.w, box.h); pen.clip();
  pen.globalCompositeOperation = 'lighter';
  lines.forEach((list, n) => {
    pen.strokeStyle = n < 3 ? WARM : COLD; pen.globalAlpha = [0.62, 0.3, 0.12][n % 3]; pen.lineWidth = [1.6, 1.2, 0.9][n % 3];
    pen.beginPath();
    for (let q = 0; q < list.length; q += 4) { pen.moveTo(list[q], list[q + 1]); pen.lineTo(list[q + 2], list[q + 3]); }
    pen.stroke();
  });
  pen.restore();

  // Wind in the air.
  if (Math.abs(breeze) > 0.5) {
    const a = Math.abs(breeze) / 20, way = Math.sign(breeze);
    pen.lineWidth = 1;
    for (const g of gusts) {
      g.x += way * dt * g.s * (0.12 + 0.6 * a); g.x -= Math.floor(g.x);
      const x = g.x * (view.w + 240) - 120, y = box.y - 10 - g.y * (sky - 14), len = way * (30 + 120 * a * g.s);
      const ray = pen.createLinearGradient(x - len, 0, x, 0);
      ray.addColorStop(0, 'rgba(246,239,226,0)'); ray.addColorStop(1, `rgba(246,239,226,${0.12 + 0.4 * a})`);
      pen.strokeStyle = ray; pen.beginPath(); pen.moveTo(x - len, y); pen.quadraticCurveTo(x - len / 2, y - 3 * g.s, x, y); pen.stroke();
    }
  }

  drawBoat(now);

  // Depths, written in the water along the right-hand shore.
  pen.font = '12px "JetBrains Mono", monospace'; pen.textAlign = 'right'; pen.textBaseline = 'middle'; pen.fillStyle = LAMP; pen.globalAlpha = 0.7;
  for (const d of [100, 200]) {
    let i = 511;
    while (i > 0 && bedLine[i] < (d + 8) / LOCH.depth) i--;
    pen.fillText(`${d} m`, box.x + (i / 512) * box.w - 10, box.y + (d / LOCH.depth) * box.h);
  }
  pen.textAlign = 'left'; pen.font = '13px "Instrument Sans", sans-serif'; pen.fillStyle = '#d9cfbf'; pen.globalAlpha = 0.9;
  const foot = box.y + box.h - 4;
  pen.fillText('Fort Augustus', 20, foot); pen.textAlign = 'right'; pen.fillText('Inverness', view.w - 20, foot);
  pen.globalAlpha = 1;
}

// ---------- the boat: the current carries it, and visitors can pick it up ----------
const boat = { x: small ? 0.68 : 0.6, v: 0, tilt: 0, lift: 0, held: null, el: $('boat') };
const SHORE = small ? 0.12 : 0.07, clampX = (x) => Math.min(1 - SHORE, Math.max(SHORE, x));
function moveBoat(dt) {
  const { nx, nz, along } = state, was = boat.x;
  if (boat.held === null && running) {
    // The real current at the surface, slowed down so that the eye can follow.
    const i = Math.min(nx - 1, (boat.x * nx) | 0), top = nz - 1;
    const current = 0.5 * (along[i * nz + top] + along[(i + 1) * nz + top]) * pace()[0] / box.w;
    boat.v += (0.16 * current - boat.v) * Math.min(1, dt * 1.6);
    boat.x = clampX(boat.x + boat.v * dt);
  } else if (dt > 0) boat.v += ((boat.x - boat.seen) / dt - boat.v) * Math.min(1, dt * 10);
  boat.seen = boat.x;
  // It leans when the hidden wave slopes below it, and stands a little higher where the warm layer is thick.
  const here = lineAt(boat.x), slope = lineAt(clampX(boat.x + 0.02)) - lineAt(clampX(boat.x - 0.02));
  boat.tilt += (Math.max(-0.2, Math.min(0.2, slope * 0.006)) + Math.max(-0.22, Math.min(0.22, boat.v * -0.7)) - boat.tilt) * Math.min(1, dt * 5);
  boat.lift += (Math.max(-2, Math.min(5, (here - (LOCH.thermocline / LOCH.depth) * box.h) * 0.07)) - boat.lift) * Math.min(1, dt * 4);
  boat.el.style.transform = `translate(${(boat.x * box.w).toFixed(1)}px, 0) translate(-50%, -78%)`;
  if (Math.abs(boat.x - was) > 1e-5) boat.el.setAttribute('aria-valuenow', Math.round(boat.x * 100));
}
function drawBoat(now) {
  const rough = Math.abs(breeze) / 20, wave = Math.sin(now / 480) + 0.5 * Math.sin(now / 290 + 1);
  const bx = box.x + boat.x * box.w, by = box.y - 2 - boat.lift + wave * (0.5 + 2.2 * rough), size = small ? 1 : 1.2;

  // Wake, when it moves.
  const speed = Math.min(1, Math.abs(boat.v) * 7);
  if (speed > 0.06) {
    const back = -Math.sign(boat.v);
    pen.lineWidth = 1.2; pen.strokeStyle = '#f6efe2';
    for (let k = 0; k < 4; k++) {
      const far = 18 + k * 15 + ((now / 40) % 15);
      pen.globalAlpha = speed * 0.5 * (1 - far / 90);
      if (pen.globalAlpha <= 0 || far > 86) continue;
      pen.beginPath(); pen.moveTo(bx + back * far, box.y - 3); pen.lineTo(bx + back * (far + 10 + 14 * speed), box.y - 3 - far * 0.1); pen.stroke();
    }
    pen.globalAlpha = 1;
  }

  pen.save(); pen.translate(bx, by); pen.scale(size, size);
  pen.rotate(Math.sin(now / 700) * (0.015 + 0.09 * rough) + breeze * 0.004 + boat.tilt);
  pen.fillStyle = DARK; pen.strokeStyle = DARK; pen.lineWidth = 1.4;
  pen.beginPath(); pen.moveTo(-19, -6); pen.lineTo(20, -7); pen.quadraticCurveTo(16, 2, 10, 3); pen.lineTo(-13, 3); pen.quadraticCurveTo(-18, 0, -19, -6); pen.fill();
  pen.beginPath(); pen.moveTo(0, -5); pen.lineTo(0, -46); pen.stroke();
  pen.beginPath(); pen.moveTo(2, -44); pen.quadraticCurveTo(12 + breeze * 0.25, -24, 17, -11); pen.lineTo(2, -10); pen.fill();
  pen.beginPath(); pen.moveTo(-2, -38); pen.quadraticCurveTo(-7 + breeze * 0.2, -22, -13, -11); pen.lineTo(-2, -10); pen.fill();
  pen.globalCompositeOperation = 'lighter';
  const lamp = pen.createRadialGradient(-16, -11, 0, -16, -11, 26);
  lamp.addColorStop(0, 'rgba(255,214,150,0.95)'); lamp.addColorStop(0.12, 'rgba(255,190,110,0.5)'); lamp.addColorStop(1, 'rgba(255,170,90,0)');
  pen.fillStyle = lamp; pen.fillRect(-42, -37, 52, 52);
  pen.restore();
}
boat.seen = boat.x;
const placeBoat = (x) => { boat.x = clampX(x); boat.el.classList.add('used'); running = true; };
boat.el.addEventListener('pointerdown', (e) => {
  if (e.button) return;
  e.stopPropagation(); // the picture behind would start to blow
  boat.held = e.clientX - boat.x * box.w; boat.el.setPointerCapture(e.pointerId); boat.el.classList.add('held');
});
boat.el.addEventListener('pointermove', (e) => { if (boat.held !== null) { e.stopPropagation(); placeBoat((e.clientX - boat.held) / box.w); } });
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) boat.el.addEventListener(type, () => { if (boat.held !== null) boat.v = 0; boat.held = null; boat.el.classList.remove('held'); });
boat.el.addEventListener('keydown', (e) => {
  const step = { ArrowLeft: -0.03, ArrowRight: 0.03 }[e.key];
  if (step) { e.preventDefault(); placeBoat(boat.x + step); }
});

// ---------- every frame ----------
let last = 0, opening = 0, visible = true, breeze = 0, clock = 0, slow = 0, counted = 0;
new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(scene);
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000 || 0); last = now;
  if (!visible || !state) return;
  if (!touched && !still) { // the page opens with one gust, so there is something to see at once
    opening += dt;
    const v = opening < 0.8 ? 0 : opening < 5 ? 15 * Math.min(1, (opening - 0.8) / 0.6) : 0;
    if (Math.round(v) !== wind) setWind(v);
  }
  if (running) owed = Math.min(owed + dt * HOURS_PER_SECOND * 3600, 1800);
  if (!waiting && (running || restart)) {
    waiting = true;
    worker.postMessage({ restart, seconds: restart ? 0 : owed, wind });
    owed = 0; restart = false;
  }
  breeze += (wind - breeze) * Math.min(1, dt * 3);
  if (!still || running) clock += dt;
  picture.draw({ box, view, horizon, ratio: detail, time: clock, wind: breeze, steps, ...light() });
  moveBoat(dt);
  drawInk(dt, clock * 1000);
  for (const n of names) n.update(dt);
  // A slow graphics chip gets a coarser picture instead of a jerky one.
  slow += dt; if (++counted === 40) {
    if (slow / 40 > 0.024 && detail > 0.6) { detail *= 0.8; steps = Math.max(16, Math.round(steps * 0.85)); fit(); }
    slow = counted = 0;
  }
}
requestAnimationFrame(frame);
