// Draws the whole picture in one shader: sky, hills, the surface of the loch, and the water below.
//
// The simulation is a slice along the loch. The picture gives that slice depth: every pixel sends a ray
// from a camera just above the surface into the water, and the ray meets the same simulated temperatures
// at any distance behind the glass. Temperatures and currents are simulated; light, sky and hills are not.
const SHARED = `
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 17.1; a *= .5; } return s; }
float ridge(float x, float seed, float rough){ return fbm(vec2(x * rough + seed, seed * 1.7)) + .25 * noise(vec2(x * rough * 5., seed)); }
float hill(float x, float n){ // height of one row of hills above the horizon, in page pixels; n: 0 far to 3 near
  return min(max(horizon, 1.), 70. + .28 * view.x) * (.03 + (.36 - .055 * n) * pow(ridge(x / 900. + n * 3.1, 2.3 + n * 5.7, 1.2 + n * .7), 1.7)); }
`;

const VERT = `#version 300 es
precision highp float;
in vec2 p; uniform vec2 view, sun, moon; uniform float horizon;
flat out vec2 shown; // how much of the sun and of the moon stands clear of the hills, 0 to 1
${SHARED}
float clearOf(vec2 body, float size){
  float top = 0.; for (float n = 0.; n < 4.; n++) top = max(top, hill(body.x, n));
  return smoothstep(-size, size, horizon - body.y - top); }
void main(){ gl_Position = vec4(p, 0., 1.); shown = vec2(clearOf(sun, 17.), clearOf(moon, 10.)); }`;

const FRAG = `#version 300 es
precision highp float; precision highp sampler2D;
out vec4 color;
flat in vec2 shown;
uniform sampler2D heat, bed, flow;
uniform vec2 grid, view; uniform vec4 lake; // lake: left, top, width, height of the front glass, in page pixels
uniform float ratio, horizon, time, wind, gust, steps;
uniform vec2 sun, moon; // page pixels
uniform float day, dusk, night, mixedT; // mixedT: temperature just below the skin of the water
uniform vec3 dayTop, dayLow, nightTop, nightLow, skyTop, skyLow, glow, hills, warmLit, warmDark, coldLit, coldDark, ember, rock;

${SHARED}
float T(vec2 at){ return texture(heat, vec2(1. - at.y, at.x)).r; } // at: along the loch, down from the surface, both 0 to 1
float smoothT(vec2 at){ // B-spline sampling, for the front glass and the slopes of the wave
  vec2 q = vec2(1. - at.y, at.x) * grid - .5, f = fract(q); q -= f;
  vec2 f2 = f * f, f3 = f2 * f, w0 = (1. - f) * (1. - f) * (1. - f) / 6., w1 = (4. - 6. * f2 + 3. * f3) / 6., w3 = f3 / 6.;
  vec2 a = w0 + w1, b = 1. - a, w2 = b - w3, p0 = (q - .5 + w1 / a) / grid, p1 = (q + 1.5 + w3 / b) / grid;
  return a.y * (a.x * texture(heat, p0).r + b.x * texture(heat, vec2(p1.x, p0.y)).r)
       + b.y * (a.x * texture(heat, vec2(p0.x, p1.y)).r + b.x * texture(heat, p1).r);
}
float floorAt(float x){ return texture(bed, vec2(x, .5)).r; }


vec3 lowSky(){ return mix(mix(nightLow, skyLow, dusk), dayLow, day); }
vec3 warmth(float x){ return glow * dusk * (.35 + .65 * exp(-pow((x - sun.x) / view.x * 2.4, 2.))); } // the colour near the sun when it is low
vec3 sky(vec2 p){ // p in page pixels; above the horizon
  float unit = max(horizon, 1.), up = clamp((horizon - p.y) / unit, 0., 1.4);
  vec3 c = mix(lowSky(), mix(mix(nightTop, skyTop, dusk), dayTop, day), smoothstep(.0, .85, up));
  if (night > .01) { // stars and moon
    vec2 cell = floor(p / 4.), s2 = vec2(hash(cell), hash(cell + 7.7));
    c += vec3(.8, .88, 1.) * night * step(.994, s2.x) * s2.y * smoothstep(.5, .15, length(fract(p / 4.) - .5)) * 1.5 * smoothstep(.12, .5, up) * (.7 + .3 * sin(time * 2. + s2.y * 60.));
    float m = length(p - moon);
    c += vec3(.75, .84, .95) * night * (smoothstep(11., 9.5, m) * (.75 + .25 * noise(p / 5.)) + .22 * exp(-m / 42.));
  }
  float far = length((p - sun) * vec2(1., 1.25)), spread = .16 * view.x + 90.;
  c += warmth(p.x) * (.95 * exp(-far * far / (spread * spread)) + .55 * exp(-up * 4.5));
  float cloud = fbm(vec2(p.x / 330. - time * (.006 + .05 * gust), p.y / 62.));
  c = mix(c, c * 1.12 + warmth(p.x) * .4 * exp(-up * 1.6) + .16 * day, smoothstep(.5, .85, cloud) * smoothstep(1.2, .1, up));
  c = mix(c, c * .72, .5 * smoothstep(.52, .2, cloud) * smoothstep(.1, .5, up));
  c *= mix(.6, 1., smoothstep(.05, .5, p.y / view.y));                                      // darker behind the words
  c += mix(glow, vec3(1., .86, .58), day) * min(1.2, day + dusk) * (.42 * exp(-far / 34.) + .1 * exp(-far / 150.));
  c = mix(c, mix(vec3(1.5, 1., .62), vec3(1.7, 1.6, 1.3), day), min(1., day + dusk) * smoothstep(18., 15.5, length(p - sun)));
  for (int k = 0; k < 4; k++) { // four rows of hills, nearer ones darker and lower in the mist
    float n = float(k), far = 1. - n / 3.;
    float h = hill(p.x, n);
    float edge = horizon - p.y - h, body = 1. - smoothstep(-.8, .8, edge);
    float lift = clamp((horizon - p.y) / max(h, 1.), 0., 1.);
    vec3 air = lowSky() + warmth(p.x) * .45, tone = mix(hills * (.5 + .5 * dusk + 2.2 * day), air, .1 + .5 * far);
    tone *= .82 + .36 * fbm(vec2(p.x / 46. + n * 9., p.y / 15.));
    float mist = (1. - smoothstep(0., .75, lift)) * (.55 + .4 * fbm(vec2(p.x / 210. - time * (.02 + .16 * gust) + n * 4., p.y / 40.)));
    tone = mix(tone, air, mist * (.35 + .3 * far));
    c = mix(c, tone, body);
  }
  return c;
}

vec3 surface(vec2 p){ // the loch seen from just above, between the horizon and the front glass
  float down = p.y - horizon, near = lake.y - horizon, away = near / max(down, .6);          // 1 at the glass, large far off
  vec2 w = vec2((p.x - .5 * view.x) * away, away * 260.);
  float rough = .35 + 1.5 * gust;
  float r = fbm(vec2(w.x / 46. - time * wind * 1.6, w.y / 13. + time * .5)) - .47 + .5 * (noise(vec2(w.x / 13. - time * wind * 4., w.y / 4. - time * .8)) - .5);
  float calm = smoothstep(.0, .25, down / near);
  vec3 c = sky(vec2(p.x + r * 26. * rough, horizon - 1. - down * 1.9 - abs(r) * 42. * rough * calm));
  float facing = down / near;                                                               // steeper view: look into the water
  c = mix(c * .86, warmDark * (.25 + .9 * day + .5 * dusk), .5 * facing * facing);
  float path = exp(-pow((p.x - sun.x) / (60. + 150. * facing), 2.)), moonPath = exp(-pow((p.x - moon.x) / (26. + 70. * facing), 2.));
  c += (mix(glow, vec3(1., .95, .8), day) * (day + dusk) * path * shown.x * 1.1 + vec3(.6, .72, .85) * night * moonPath * shown.y * .6) // a reflection needs something to reflect
    * smoothstep(.02, .36, r);
  c += vec3(.75, .8, .8) * (.35 + .65 * day) * gust * .28 * smoothstep(.30, .46, r) * calm;                       // wind on the water
  return c;
}

vec3 stone(vec2 p, float below){ // the bed, cut open
  float bands = fbm(vec2(p.x / 260., p.y / 16. + 2.2 * fbm(p / 150.)));
  vec3 c = rock * (.55 + .85 * bands) + rock * .5 * smoothstep(.72, .9, noise(p / 3.1)) * .5;
  c += coldLit * .2 * exp(-below / 10.);
  return c * mix(1., .5, smoothstep(0., 170., below)) * (.72 + .28 * max(day, dusk));
}

void main(){
  vec2 p = vec2(gl_FragCoord.x, view.y * ratio - gl_FragCoord.y) / ratio;
  vec3 c;
  if (p.y < horizon) c = sky(p);
  else if (p.y < lake.y) c = surface(p);
  else {
    vec2 at = (p - lake.xy) / lake.zw;
    float depth = floorAt(at.x);
    float lean = (floorAt(at.x + 2. / lake.z) - floorAt(at.x - 2. / lake.z)) * lake.w / 4.;
    float inside = smoothstep(-.8, .8, (depth - at.y) * lake.w / sqrt(1. + lean * lean));
    c = stone(p, (at.y - depth) * lake.w);
    if (inside > 0.) {
      // The camera sits at the height of the horizon, in the middle, one and a bit widths in front.
      float eye = max(view.x, 760.) * .95, reach = 520., dz = reach / steps;
      vec3 dir = vec3((p.x - .5 * view.x) / eye, (p.y - horizon) / eye, 1.);
      float z = dz * hash(p + fract(time) * 61.) * .9, seen = 1., last = 0., lastZ = 0.;
      vec3 sum = vec3(0.);
      float daylight = .34 + .24 * dusk + 1.05 * day, reachDown = mix(6.5, 3.6, max(day, .4 * dusk)); // by day the light goes deeper
      last = T(at);
      for (float k = 0.; k < steps; k += 1.) {
        vec3 q = vec3(p, 0.) + dir * z;
        vec2 a = (q.xy - lake.xy) / lake.zw;
        float ground = floorAt(clamp(a.x, 0., 1.)) - .10 * (z / reach) * (z / reach);         // the far shore rises
        if (a.y > ground || a.x < 0. || a.x > 1.) {                                          // the ray reaches the bed
          float lit = exp(-a.y * 3.2);
          sum += seen * daylight * exp(-z / 330.) * (rock * .5 + coldLit * .24 * lit) * (.6 + .7 * fbm(vec2(q.x / 34., z / 26.)));
          seen *= .25; break;
        }
        float t = T(a);
        if ((last - .5) * (t - .5) < 0.) {                                                   // it crosses the hidden wave
          float f = (last - .5) / (last - t), zc = mix(lastZ, z, f);
          vec2 s = ((p + dir.xy * zc) - lake.xy) / lake.zw, e = vec2(3.5 / lake.z, 3.5 / lake.w);
          vec2 g = vec2(smoothT(s + vec2(e.x, 0.)) - smoothT(s - vec2(e.x, 0.)), smoothT(s + vec2(0., e.y)) - smoothT(s - vec2(0., e.y)));
          vec2 n = normalize(-g + vec2(0., -1e-4)) ; n = n.y > 0. ? -n : n;                   // up, out of the cold water
          float ripple = fbm(vec2((p.x + dir.x * zc) / 30. - time * .05, zc / 17.));
          float light = clamp(.35 - .62 * n.y + .75 * n.x, 0., 1.6), rim = pow(1. - clamp(-dot(n, dir.xy) * 1.8, 0., 1.), 2.);
          float folds = smoothstep(.35, .75, ripple);
          vec3 sheet = mix(coldLit * 1.1, ember, clamp(.1 + .55 * light * folds + .5 * rim, 0., 1.)) * (.35 + .9 * light) * (.55 + .8 * folds) * (.45 + .55 * min(1., daylight));
          sheet = mix(sheet, warmDark * .8, 1. - exp(-zc / 380.));
          float firm = smoothstep(.004, .03, length(g));
          sum += seen * .95 * firm * sheet; seen *= 1. - .8 * firm;
        }
        float w = smoothstep(.2, .8, t), lit = exp(-a.y * reachDown);
        float slant = clamp((q.x - sun.x) / view.x, -.8, .8);
        float shaft = .72 + (.2 + .8 * day) * noise(vec2((q.x - (q.y - lake.y) * slant + z * .4) / 58. + time * .04, z / 90.));
        vec3 glowing = mix(coldDark + coldLit * (.16 + .9 * exp(-a.y * 3.4)) * mix(1., shaft, .5) * daylight, mix(warmDark, warmLit, lit * shaft) * daylight, w);
        float skin = (t - mixedT) * w * exp(-a.y * 14.);                                    // the daily warming, coloured to be seen
        glowing += warmLit * clamp(skin * 26., 0., 1.1) * (.4 + .6 * day) + vec3(.10, .26, .38) * clamp(-skin * 60., 0., .9);
        float soak = 1. - exp(-dz * mix(1. / 105., 1. / 520., w));
        sum += seen * soak * glowing; seen *= 1. - soak;
        last = t; lastZ = z; z += dz;
      }
      sum += seen * coldDark;

      // Silk in the water, carried by the simulated currents.
      vec2 v = texture(flow, vec2(1. - at.y, at.x)).rg, home = p / vec2(64., 26.);
      float a1 = fract(time * .45), a2 = fract(a1 + .5), mixing = abs(2. * a1 - 1.);
      float s1 = fbm(home - v * a1 / vec2(64., 26.) / .45 + 3.1 * floor(time * .45)), s2 = fbm(home - v * a2 / vec2(64., 26.) / .45 + 7.7 * floor(time * .45 + .5));
      float silk = mix(s1, s2, mixing) - .47, fast = clamp(length(v) / 60., 0., 1.);
      sum *= 1. + silk * (.35 + 1.1 * fast);

      // The cut edge of the wave on the glass, and a halo around it.
      float t = smoothT(at), slope = max(length(vec2(dFdx(t), dFdy(t))) * ratio, 1e-5), off = abs(t - .5) / slope, clear = smoothstep(.0006, .004, slope);
      sum += ember * clear * (.95 * (1. - smoothstep(.7, 1.9, off)) + .26 * exp(-off / 7.));
      sum += mix(vec3(.3, .42, .52), warmLit, max(day, dusk)) * (.25 + .45 * max(day, dusk)) * exp(-(p.y - lake.y) / 5.);                                        // light catching the surface
      sum *= 1. - .35 * smoothstep(.0, 16., 16. - (depth - at.y) * lake.w) ;
      c = mix(c, sum, inside);
    }
  }
  float edge = length((p / view - .5) * vec2(1.05, .8));
  c *= 1. - .42 * smoothstep(.42, .85, edge);
  c = c / (1. + .22 * c); c *= 1.12;
  color = vec4(c + (hash(gl_FragCoord.xy) - .5) / 160., 1.);
}`;

const PALETTE = ['dayTop', 'dayLow', 'nightTop', 'nightLow', 'skyTop', 'skyLow', 'glow', 'hills', 'warmLit', 'warmDark', 'coldLit', 'coldDark', 'ember', 'rock'];

export class Scene {
  constructor(canvas, { cold, warm, bed }) {
    const gl = (this.gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' }));
    if (!gl) throw new Error('WebGL 2 is not available');
    this.canvas = canvas; this.cold = cold; this.warm = warm;
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(prog, s);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const p = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(p); gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
    const known = {};
    this.at = (name) => (known[name] ??= gl.getUniformLocation(prog, name));
    ['heat', 'bed', 'flow'].forEach((name, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
      for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
      gl.uniform1i(this.at(name), unit);
    });
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.#upload(1, bed.length, 1, gl.R16F, gl.RED, bed);
  }

  #upload(unit, w, h, inner, format, data) {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.texImage2D(gl.TEXTURE_2D, 0, inner, w, h, 0, format, gl.FLOAT, data);
  }

  /** New state from the simulation. sx, sy turn m/s into page pixels per second. */
  setWater({ nx, nz, heat, along, up }, sx, sy) {
    const { cold, warm, gl } = this, t = new Float32Array(nx * nz), v = new Float32Array(2 * nx * nz);
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const c = i * nz + j, n = i * (nz + 1) + j;
      t[c] = (heat[c] - cold) / (warm - cold);
      v[2 * c] = 0.5 * (along[c] + along[c + nz]) * sx;
      v[2 * c + 1] = -0.5 * (up[n] + up[n + 1]) * sy;
    }
    this.#upload(0, nz, nx, gl.R16F, gl.RED, t);
    this.#upload(2, nz, nx, gl.RG16F, gl.RG, v);
    gl.uniform2f(this.at('grid'), nz, nx);
  }

  setPalette(colors) { for (const k of PALETTE) this.gl.uniform3fv(this.at(k), colors[k]); }
  static palette = PALETTE;

  draw({ box, view, horizon, ratio, time, wind, steps, sun, moon, day, dusk, night, mixed }) {
    const { gl, canvas } = this;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(this.at('view'), view.w, view.h);
    gl.uniform4f(this.at('lake'), box.x, box.y, box.w, box.h);
    gl.uniform2f(this.at('sun'), sun.x, sun.y); gl.uniform2f(this.at('moon'), moon.x, moon.y);
    for (const [k, v] of Object.entries({ day, dusk, night, mixedT: (mixed - this.cold) / (this.warm - this.cold), ratio, horizon, time, steps, wind: wind / 20, gust: Math.abs(wind) / 20 })) gl.uniform1f(this.at(k), v);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
