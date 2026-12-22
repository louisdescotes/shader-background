import { colorGLSL } from "../lib/color.glsl";
import { noiseGLSL } from "../lib/noise.glsl";
import { PALETTES, paletteParams } from "../palettes";
import type { ShaderDef } from "../types";

/**
 * Riso Print: a risograph / screen-print poster.
 *
 * Process rules (see docs/NOTES.md §4):
 *  - Each ink is its own drum: a separate layer with its own halftone screen
 *    angle (riso guides: yellow 0°, pink 75°, blue 15°, black 45°).
 *  - Inks are semi-transparent and MULTIPLY over the paper and each other, so an
 *    overprint makes a third colour (pink × yellow = red, blue × pink = violet).
 *  - Every drum is a little off: shifted (0–3 mm on A3 ≈ up to ~1 % of the sheet)
 *    and rotated by a fraction of a degree, screen included.
 *  - Ink coverage is uneven: roller streaks and mottling lighten the solids, and
 *    small specks of paper show through (ink starvation).
 *  - Gradients exist only as dot gradients (AM halftone, cosine spot), optionally
 *    roughened toward the stochastic "grain touch" look.
 *
 * Colour mapping (palette params still drive everything, through rampOk5):
 *  - paper    = ramp(u_paper)   default 1.0  → stop 4, the palette's pale core
 *  - ink A    = ramp(u_inkA)    main shapes
 *  - ink B    = ramp(u_inkB)    second shapes
 *  - ink C    = ramp(u_inkC)    background / light ink
 *  - key ink  = ramp(u_inkK)    default 0.0  → stop 0, "black" drum for details
 * With pos = (.25, .5, .75) and sRGB space, ink positions .25/.5/.75 are exactly
 * stops 1/2/3, which is how the presets spell out real riso inks.
 */

const sheet = /* glsl */ `
uniform vec2 uResolution;
uniform float uTime;
uniform float u_seed, u_speed;
`;

// Mottling field: horizontal roller streaks + soft blotches, 0..1.
const bufferFragment = /* glsl */ `
${noiseGLSL}
${sheet}
void main() {
  vec2 p = gl_FragCoord.xy / min(uResolution.x, uResolution.y);
  vec2 o = vec2(u_seed * 7.31, u_seed * 3.17);
  float streak = fbm(vec2(p.x * 1.1, p.y * 16.0) + o);
  float blotch = fbm(p * 3.2 - o.yx);
  float fine = gnoise(p * 11.0 + o);
  float m = 0.5 + 0.5 * (0.5 * streak + 0.38 * blotch + 0.12 * fine);
  gl_FragColor = vec4(clamp(m, 0.0, 1.0), 0.0, 0.0, 1.0);
}
`;

const fragment = /* glsl */ `
${noiseGLSL}
${colorGLSL}
${sheet}
uniform sampler2D uBuffer;
uniform float u_mode, u_zoom, u_shift;
uniform float u_freq, u_angle, u_spread, u_grain;
uniform float u_misreg, u_starve, u_density, u_key, u_tooth;
uniform float u_paper, u_inkA, u_inkB, u_inkC, u_inkK;
uniform vec3 u_color0, u_color1, u_color2, u_color3, u_color4;
uniform float u_pos1, u_pos2, u_pos3, u_space;

#define TAU 6.28318531

float minRes;
vec2 E;        // half extents of the frame, short side = 1
float drift;

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float h1(float n) { return hash12(vec2(n * 1.731 + u_seed * 0.913, n * 0.37 + 4.1)); }

float pxPerUnit;  // pixels per composition unit (short side × zoom)

// Pixel coverage of a signed distance in composition units (negative inside).
// Analytic pixel size, no derivatives: keeps the mode branches real branches
// (fwidth inside them cost ~3 ms at 2880×1800).
float fill(float d) { return clamp(0.5 - d * pxPerUnit, 0.0, 1.0); }

// Pebble outline: a circle whose radius wobbles in 2, 3 and 5 lobes.
float pebble(vec2 p, vec2 c, float R, float k, float turn) {
  vec2 q = p - c;
  float a = atan(q.y, q.x) + turn;
  float w = 0.10 * cos(2.0 * a + TAU * h1(k)) + 0.06 * cos(3.0 * a + TAU * h1(k + 0.5))
          + 0.025 * cos(5.0 * a + TAU * h1(k + 0.25));
  return length(q) - R * (1.0 + w);
}

// Union of a shape into a layer: x = mask, y = tone (dot gradient inside).
vec2 add(vec2 layer, float mask, float tone) {
  return vec2(max(layer.x, mask), mix(layer.y, tone, mask));
}

// ---- compositions. Each returns (mask, tone) for layer i at position p ----

float hills(vec2 p, out float tone) {
  vec2 hc = vec2(-E.x * 0.42, -E.y - 0.18);
  float d = length((p - hc) * vec2(0.72, 1.0)) - 0.62;
  vec2 hc2 = vec2(E.x * 0.75, -E.y - 0.3);
  float d2 = length((p - hc2) * vec2(0.55, 1.0)) - 0.56;
  float m1 = fill(d), m2 = fill(d2);
  tone = mix(0.25 + 0.55 * smoothstep(hc2.y + 0.6, hc2.y + 0.1, p.y),
             mix(1.0, 0.36, smoothstep(hc.y + 0.2, hc.y + 0.62, p.y)), m1);
  return max(m1, m2);
}

// 0 Overprint Suns: striped sun, two hills, a sky gradient and a small moon.
vec2 suns(int i, vec2 p) {
  vec2 L = vec2(0.0);
  vec2 sc = vec2(E.x * 0.30 + 0.04 * (h1(1.0) - 0.5), E.y * 0.12 + 0.03 * sin(drift));
  float R = 0.34;
  if (i == 0) {                        // A: the sun, solid top, dots below, cut stripes
    float d = length(p - sc) - R;
    float y = (sc.y - p.y) / R;        // 0 at centre, 1 at the bottom
    // Paper stripes centred on fract = .5, widening toward the bottom.
    float gap = 0.62 * smoothstep(0.05, 1.0, y);
    float cut = fill((abs(fract(y * 4.2 + 0.1) - 0.5) - 0.5 * gap) * R / 4.2) * step(0.01, gap);
    float tone = mix(0.32, 1.0, smoothstep(sc.y - R, sc.y + 0.35 * R, p.y));
    L = add(L, fill(d) * (1.0 - cut), tone);
  } else if (i == 1) {                 // B: two hills rising from the bottom
    float tone;
    float m = hills(p, tone);
    L = vec2(m, tone);
  } else if (i == 2) {                 // C: sky, dots thicken toward the horizon,
    float tone;                        // knocked out under the hills (misregistration
    float m = hills(p, tone);          // shows as slivers of paper or overprint)
    float y = (p.y + E.y) / (2.0 * E.y);
    L = vec2(1.0 - m, 0.04 + 0.86 * pow(1.0 - y, 1.4));
  } else {                             // K: small moon, shaded with dots
    vec2 mc = vec2(-E.x * 0.58, E.y * 0.6);
    float tone = mix(1.0, 0.15, smoothstep(-0.03, 0.05, dot(p - mc, vec2(0.7, -0.7))));
    L = add(L, fill(length(p - mc) - 0.05), tone);
  }
  return L;
}

// 1 Gradient Poster: big radial disc, an arch and a full-bleed diagonal.
vec2 poster(int i, vec2 p) {
  vec2 L = vec2(0.0);
  vec2 dc = vec2(E.x * 0.40, E.y * 0.36) + 0.03 * vec2(sin(drift), cos(drift));
  float R = 0.62;
  if (i == 0) {                        // A: huge disc, solid core, dots fade out
    float r = length(p - dc);
    L = add(L, fill(r - R), mix(1.0, 0.08, smoothstep(0.1, R, r)));
  } else if (i == 1) {                 // B: tall arch from the bottom edge
    vec2 ac = vec2(-E.x * 0.40, -E.y);
    float w = 0.27, top = min(1.05, 2.0 * E.y * 0.78);
    vec2 q = p - ac;
    float dRect = max(abs(q.x) - w, -q.y);
    float body = q.y < top - w ? dRect : length(q - vec2(0.0, top - w)) - w;
    body = max(body, -q.y);
    float tone = mix(1.0, 0.12, smoothstep(0.05, top, q.y));
    L = add(L, fill(body), tone);
  } else if (i == 2) {                 // C: full-bleed diagonal ramp
    vec2 dir = normalize(vec2(-0.55, 0.85));
    float t = dot(p, dir) / dot(E, abs(dir));
    L = vec2(1.0, clamp(0.5 - 0.48 * t, 0.0, 1.0));
  } else {                             // K: thin outline ring, slightly offset
    float r = length(p - dc - vec2(-0.02, 0.015));
    L = add(L, fill(abs(r - R * 0.82) - 0.0024), 1.0);
  }
  return L;
}

// 2 Blob Duotone: overlapping lit pebbles, Matisse cut-out style.
vec2 pebbles(int i, vec2 p) {
  vec2 L = vec2(0.0);
  vec2 lightDir = normalize(vec2(-0.6, 0.8));
  float turn = 0.25 * drift;
  if (i == 0) {
    vec2 c1 = vec2(-E.x * 0.38, E.y * 0.22), c2 = vec2(E.x * 0.55, -E.y * 0.45);
    float d1 = pebble(p, c1, 0.36, 1.0, turn), d2 = pebble(p, c2, 0.26, 2.0, -turn);
    L = add(L, fill(d1), mix(0.25, 1.0, smoothstep(-0.36, 0.25, dot(p - c1, lightDir))));
    L = add(L, fill(d2), mix(0.3, 1.0, smoothstep(-0.26, 0.2, dot(p - c2, lightDir))));
  } else if (i == 1) {
    vec2 c1 = vec2(E.x * 0.20, -E.y * 0.05), c2 = vec2(-E.x * 0.78, -E.y * 0.72);
    float d1 = pebble(p, c1, 0.33, 3.0, -turn), d2 = pebble(p, c2, 0.2, 4.0, turn);
    L = add(L, fill(d1), mix(1.0, 0.22, smoothstep(-0.3, 0.33, dot(p - c1, lightDir))));
    L = add(L, fill(d2), 1.0);
  } else if (i == 2) {                 // C: a small solid pebble + a light paper tint
    vec2 c = vec2(E.x * 0.70, E.y * 0.62);
    L = vec2(1.0, 0.07);
    L = add(L, fill(pebble(p, c, 0.13, 5.0, turn)), 1.0);
  } else {                             // K: a small printed dot grid (6 × 3)
    vec2 g0 = vec2(-E.x * 0.27, -E.y * 0.80);
    vec2 g = (p - g0) / 0.042;
    vec2 cell = clamp(floor(g + 0.5), vec2(-2.0, -1.0), vec2(3.0, 1.0));
    L = add(L, fill((length(g - cell) - 0.2) * 0.042), 1.0);
  }
  return L;
}

// 3 Rainbow Arches: nested bands rising from the bottom, ink per band.
vec2 arches(int i, vec2 p) {
  vec2 L = vec2(0.0);
  // Portrait frames get bigger arches so the tall middle is not empty.
  float tall = clamp((E.y - E.x) / 0.4, 0.0, 1.0);
  float big = 1.0 + 0.38 * tall;
  if (i < 3) {
    vec2 c = vec2(E.x * 0.28, -E.y - 0.02);
    float r = length(p - c) / big;
    float bw = 0.115, r0 = 0.22 + 0.01 * sin(drift);
    float x = (r - r0) / bw;
    float k = floor(x + 0.03);
    float f = fract(x);
    float ink = mod(k, 3.0);
    float inBand = step(0.0, k) * step(k, 5.0) * step(float(i) - 0.5, ink) * step(ink, float(i) + 0.5);
    float d = (abs(fract(x + 0.03) - 0.5) - 0.44) * bw * big;   // continuous across bands
    L = add(L, fill(d) * inBand * step(c.y, p.y), mix(1.0, 0.28, smoothstep(0.1, 0.95, f)));
    // a second, smaller set hanging from the top left corner
    vec2 c2 = vec2(-E.x * 0.95, E.y + 0.02);
    float r2 = length(p - c2);
    float x2 = (r2 - 0.12) / 0.09;
    float k2 = floor(x2 + 0.03);
    float f2 = fract(x2);
    float ink2 = mod(k2 + 1.0, 3.0);
    float in2 = step(0.0, k2) * step(k2, 2.0) * step(float(i) - 0.5, ink2) * step(ink2, float(i) + 0.5);
    L = add(L, fill((abs(fract(x2 + 0.03) - 0.5) - 0.4) * 0.09) * in2, mix(0.3, 1.0, f2));
  } else {                             // K: a sun rising inside the arches
    vec2 sc = vec2(E.x * 0.28, -E.y + 0.02);
    float tone = mix(0.2, 1.0, smoothstep(sc.y - 0.02, sc.y + 0.13 * big, p.y));
    L = add(L, fill(length(p - sc) - 0.13 * big), tone);
  }
  return L;
}


// AM halftone (cosine spot) with exact-area thresholds and derivative AA.
// p is in short-side units, freq in lines per short side.
// rough: a shared noise value that roughens the dot edges (grain touch).
float halftone(float tone, vec2 p, float ang, float freq, float rough) {
  vec2 g = rot(ang) * p * freq;
  float s = 0.5 * (cos(TAU * g.x) + cos(TAU * g.y));
  float j = 0.5 * u_grain;
  s = (s + j * rough) / (1.0 + j);
  // Coverage of {s > th} is c when th = sign(u)(.44|u| + .56u²), u = 1-2c.
  float u = 1.0 - 2.0 * clamp(tone, 0.0, 1.0);
  float th = sign(u) * (0.44 * abs(u) + 0.56 * u * u) * 1.06;
  return clamp((s - th) / max(fwidth(s), 1e-4) + 0.5, 0.0, 1.0);
}

// One copy of the four-drum loop per composition: a uniform branch around
// whole loops keeps only one composition's code live (a branch inside the
// loop cost ~2.5 ms at 2880×1800).
vec3 printSuns(vec3 col, vec2 P, vec2 uv, float freq, float rough, vec4 luck, float speckDot, vec3 inks[4], float angs[4]) {
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    // Misregistration: each drum shifted and rotated a little, screen included.
    float a = TAU * h1(10.0 + fi);
    vec2 off = vec2(cos(a), sin(a)) * u_misreg * 0.011 * (0.45 + 0.55 * h1(20.0 + fi));
    float tw = u_misreg * 0.0045 * (h1(30.0 + fi) - 0.5);
    vec2 p = rot(tw) * P + off;

    vec2 sh = suns(i, (p / u_zoom) - vec2(u_shift * E.x, 0.0));
    float amount = i == 3 ? u_key : 1.0;
    float cov = sh.x * halftone(sh.y, p, angs[i], freq, i < 2 ? rough : -rough);

    // Ink starvation: mottled density + paper specks in the solids.
    vec2 muv = vec2(i == 1 || i == 3 ? 1.0 - uv.x : uv.x, i >= 2 ? 1.0 - uv.y : uv.y);
    float m = texture2D(uBuffer, muv).r;
    float prob = u_starve * (0.03 + 0.4 * m * m);
    float speck = speckDot * step(1.0 - prob, luck[i]);
    cov *= 1.0 - speck * smoothstep(0.55, 0.9, sh.y);
    float opacity = u_density * (1.0 - u_starve * 0.42 * m) * amount;

    col *= mix(vec3(1.0), inks[i], cov * opacity);
  }

  return col;
}
vec3 printPoster(vec3 col, vec2 P, vec2 uv, float freq, float rough, vec4 luck, float speckDot, vec3 inks[4], float angs[4]) {
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    // Misregistration: each drum shifted and rotated a little, screen included.
    float a = TAU * h1(10.0 + fi);
    vec2 off = vec2(cos(a), sin(a)) * u_misreg * 0.011 * (0.45 + 0.55 * h1(20.0 + fi));
    float tw = u_misreg * 0.0045 * (h1(30.0 + fi) - 0.5);
    vec2 p = rot(tw) * P + off;

    vec2 sh = poster(i, (p / u_zoom) - vec2(u_shift * E.x, 0.0));
    float amount = i == 3 ? u_key : 1.0;
    float cov = sh.x * halftone(sh.y, p, angs[i], freq, i < 2 ? rough : -rough);

    // Ink starvation: mottled density + paper specks in the solids.
    vec2 muv = vec2(i == 1 || i == 3 ? 1.0 - uv.x : uv.x, i >= 2 ? 1.0 - uv.y : uv.y);
    float m = texture2D(uBuffer, muv).r;
    float prob = u_starve * (0.03 + 0.4 * m * m);
    float speck = speckDot * step(1.0 - prob, luck[i]);
    cov *= 1.0 - speck * smoothstep(0.55, 0.9, sh.y);
    float opacity = u_density * (1.0 - u_starve * 0.42 * m) * amount;

    col *= mix(vec3(1.0), inks[i], cov * opacity);
  }

  return col;
}
vec3 printPebbles(vec3 col, vec2 P, vec2 uv, float freq, float rough, vec4 luck, float speckDot, vec3 inks[4], float angs[4]) {
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    // Misregistration: each drum shifted and rotated a little, screen included.
    float a = TAU * h1(10.0 + fi);
    vec2 off = vec2(cos(a), sin(a)) * u_misreg * 0.011 * (0.45 + 0.55 * h1(20.0 + fi));
    float tw = u_misreg * 0.0045 * (h1(30.0 + fi) - 0.5);
    vec2 p = rot(tw) * P + off;

    vec2 sh = pebbles(i, (p / u_zoom) - vec2(u_shift * E.x, 0.0));
    float amount = i == 3 ? u_key : 1.0;
    float cov = sh.x * halftone(sh.y, p, angs[i], freq, i < 2 ? rough : -rough);

    // Ink starvation: mottled density + paper specks in the solids.
    vec2 muv = vec2(i == 1 || i == 3 ? 1.0 - uv.x : uv.x, i >= 2 ? 1.0 - uv.y : uv.y);
    float m = texture2D(uBuffer, muv).r;
    float prob = u_starve * (0.03 + 0.4 * m * m);
    float speck = speckDot * step(1.0 - prob, luck[i]);
    cov *= 1.0 - speck * smoothstep(0.55, 0.9, sh.y);
    float opacity = u_density * (1.0 - u_starve * 0.42 * m) * amount;

    col *= mix(vec3(1.0), inks[i], cov * opacity);
  }

  return col;
}
vec3 printArches(vec3 col, vec2 P, vec2 uv, float freq, float rough, vec4 luck, float speckDot, vec3 inks[4], float angs[4]) {
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    // Misregistration: each drum shifted and rotated a little, screen included.
    float a = TAU * h1(10.0 + fi);
    vec2 off = vec2(cos(a), sin(a)) * u_misreg * 0.011 * (0.45 + 0.55 * h1(20.0 + fi));
    float tw = u_misreg * 0.0045 * (h1(30.0 + fi) - 0.5);
    vec2 p = rot(tw) * P + off;

    vec2 sh = arches(i, (p / u_zoom) - vec2(u_shift * E.x, 0.0));
    float amount = i == 3 ? u_key : 1.0;
    float cov = sh.x * halftone(sh.y, p, angs[i], freq, i < 2 ? rough : -rough);

    // Ink starvation: mottled density + paper specks in the solids.
    vec2 muv = vec2(i == 1 || i == 3 ? 1.0 - uv.x : uv.x, i >= 2 ? 1.0 - uv.y : uv.y);
    float m = texture2D(uBuffer, muv).r;
    float prob = u_starve * (0.03 + 0.4 * m * m);
    float speck = speckDot * step(1.0 - prob, luck[i]);
    cov *= 1.0 - speck * smoothstep(0.55, 0.9, sh.y);
    float opacity = u_density * (1.0 - u_starve * 0.42 * m) * amount;

    col *= mix(vec3(1.0), inks[i], cov * opacity);
  }

  return col;
}

vec3 ramp(float v) {
  return rampOk5(v, u_color0, u_color1, u_color2, u_color3, u_color4,
                 vec3(u_pos1, u_pos2, u_pos3), int(u_space));
}

void main() {
  minRes = min(uResolution.x, uResolution.y);
  E = 0.5 * uResolution / minRes;
  drift = uTime * u_speed;
  pxPerUnit = minRes * u_zoom;
  vec2 P = (gl_FragCoord.xy - 0.5 * uResolution) / minRes;
  vec2 uv = gl_FragCoord.xy / uResolution;

  // Keep at least ~4 px per dot period whatever the canvas size.
  float freq = min(u_freq, minRes / 4.0);
  vec3 paper = ramp(u_paper);
  vec3 inks[4];
  inks[0] = ramp(u_inkA); inks[1] = ramp(u_inkB); inks[2] = ramp(u_inkC); inks[3] = ramp(u_inkK);
  // Screen angles: A = base, B = base + spread, C = base - spread, K = base + 2 spread.
  float baseAng = radians(u_angle), spr = radians(u_spread);
  float angs[4];
  angs[0] = baseAng; angs[1] = baseAng + spr; angs[2] = baseAng - spr; angs[3] = baseAng + 2.0 * spr;

  vec3 col = paper;
  // One noise roughens the dot edges of every drum (sign flipped for C and K).
  float rough = gnoise(P * freq * 2.3 + u_seed);
  // Paper specks: one hash per >= 4 px cell, a small round hole per lucky cell.
  float sf = min(230.0, minRes / 4.0);
  vec2 sq = P * sf;
  vec2 sh2 = hash22(floor(sq) + u_seed * 3.1);
  vec4 luck = vec4(sh2, fract(sh2 * vec2(7.13, 5.71)));
  float speckDot = clamp(0.5 - (length(fract(sq) - 0.5 - (sh2.yx - 0.5) * 0.3) - 0.28) * minRes / sf, 0.0, 1.0);
  if (u_mode < 0.5) col = printSuns(col, P, uv, freq, rough, luck, speckDot, inks, angs);
  else if (u_mode < 1.5) col = printPoster(col, P, uv, freq, rough, luck, speckDot, inks, angs);
  else if (u_mode < 2.5) col = printPebbles(col, P, uv, freq, rough, luck, speckDot, inks, angs);
  else col = printArches(col, P, uv, freq, rough, luck, speckDot, inks, angs);

  // Paper tooth: a faint fibre texture, faded out below ~3 px.
  vec2 fq = P * min(340.0, minRes / 3.0);
  float fibre = gnoise(vec2(fq.x * 0.35, fq.y));
  col *= 1.0 - u_tooth * 0.035 * (0.5 + 0.5 * fibre);

  col = ditherGrain(col, gl_FragCoord.xy, u_seed, 0.0);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

function palette(name: string) {
  const { colors, pos, space } = PALETTES.find((entry) => entry.name === name)!;
  const [color0, color1, color2, color3, color4] = colors;
  const [pos1, pos2, pos3] = pos;
  return { color0, color1, color2, color3, color4, pos1, pos2, pos3, space };
}

/** Real riso inks laid out as a ramp: key, ink, ink, ink, paper (sRGB, .25 steps). */
function inks(color0: string, color1: string, color2: string, color3: string, color4: string) {
  return { color0, color1, color2, color3, color4, pos1: 0.25, pos2: 0.5, pos3: 0.75, space: 0 };
}

export const risoPrint: ShaderDef = {
  id: "riso-print",
  name: "Riso Print",
  fragment,
  buffer: { fragment: bufferFragment, scale: 0.25, maxPreviewSize: 640 },
  params: [
    { type: "float", key: "mode", label: "Mode (0 Suns · 1 Poster · 2 Pebbles · 3 Arches)", min: 0, max: 3, step: 1, folder: "Composition" },
    { type: "float", key: "zoom", label: "Scale", min: 0.7, max: 1.5, step: 0.01, folder: "Composition" },
    { type: "float", key: "shift", label: "Shift", min: -0.5, max: 0.5, step: 0.01, folder: "Composition" },
    { type: "float", key: "freq", label: "Lines per short side", min: 30, max: 220, step: 1, folder: "Screen" },
    { type: "float", key: "angle", label: "Screen angle (°)", min: 0, max: 90, step: 1, folder: "Screen" },
    { type: "float", key: "spread", label: "Angle spread (°)", min: 0, max: 45, step: 1, folder: "Screen" },
    { type: "float", key: "grain", label: "Dot roughness", min: 0, max: 1, step: 0.01, folder: "Screen" },
    { type: "float", key: "misreg", label: "Misregistration", min: 0, max: 1, step: 0.01, folder: "Print" },
    { type: "float", key: "starve", label: "Ink starvation", min: 0, max: 1, step: 0.01, folder: "Print" },
    { type: "float", key: "density", label: "Ink density", min: 0.5, max: 1, step: 0.01, folder: "Print" },
    { type: "float", key: "key", label: "Key ink amount", min: 0, max: 1, step: 0.01, folder: "Print" },
    { type: "float", key: "tooth", label: "Paper tooth", min: 0, max: 1, step: 0.01, folder: "Print" },
    { type: "float", key: "paper", label: "Paper (ramp position)", min: 0, max: 1, step: 0.01, folder: "Inks" },
    { type: "float", key: "inkA", label: "Ink A (ramp position)", min: 0, max: 1, step: 0.01, folder: "Inks" },
    { type: "float", key: "inkB", label: "Ink B (ramp position)", min: 0, max: 1, step: 0.01, folder: "Inks" },
    { type: "float", key: "inkC", label: "Ink C (ramp position)", min: 0, max: 1, step: 0.01, folder: "Inks" },
    { type: "float", key: "inkK", label: "Key ink (ramp position)", min: 0, max: 1, step: 0.01, folder: "Inks" },
    ...paletteParams,
    { type: "float", key: "speed", label: "Drift", min: 0, max: 0.5, step: 0.01, folder: "Finish" },
    { type: "float", key: "seed", label: "Seed", min: 0, max: 100, step: 0.01, folder: "Finish" },
  ],
  presets: {
    // Fluorescent pink sun, federal blue hill, yellow sky, black key.
    "Sunset Overprint": {
      ...inks("#1d1d1b", "#3255a4", "#ff48b0", "#ffe800", "#f6f1e7"),
      mode: 0, zoom: 1, shift: 0, freq: 96, angle: 15, spread: 30, grain: 0.15,
      misreg: 0.45, starve: 0.45, density: 0.92, key: 1, tooth: 0.6,
      paper: 1, inkA: 0.5, inkB: 0.25, inkC: 0.75, inkK: 0, speed: 0.05, seed: 3,
    },
    // Teal, fluorescent orange and violet gradients on white stock.
    "Gradient Poster": {
      ...inks("#2b2b6e", "#00838a", "#ff6c2f", "#ffb511", "#f3f0ea"),
      mode: 1, zoom: 1, shift: 0, freq: 84, angle: 0, spread: 30, grain: 0.1,
      misreg: 0.35, starve: 0.35, density: 0.9, key: 0.85, tooth: 0.5,
      paper: 1, inkA: 0.5, inkB: 0.25, inkC: 0.75, inkK: 0, speed: 0.04, seed: 7,
    },
    // Library palette (Tropic): teal + pink on peach paper.
    "Pebble Duotone": {
      ...palette("Tropic"),
      mode: 2, zoom: 1, shift: 0, freq: 72, angle: 22, spread: 45, grain: 0.3,
      misreg: 0.55, starve: 0.5, density: 0.9, key: 0.9, tooth: 0.7,
      paper: 1, inkA: 0.8, inkB: 0.58, inkC: 0.9, inkK: 0.2, speed: 0.06, seed: 11,
    },
    // Red, yellow and medium blue arches on kraft-cream stock.
    "Rainbow Arches": {
      ...inks("#1d1d1b", "#3d5588", "#ff665e", "#ffcc00", "#efe6d2"),
      mode: 3, zoom: 1, shift: 0, freq: 110, angle: 45, spread: 30, grain: 0.2,
      misreg: 0.5, starve: 0.4, density: 0.93, key: 1, tooth: 0.8,
      paper: 1, inkA: 0.5, inkB: 0.25, inkC: 0.75, inkK: 0, speed: 0.05, seed: 5,
    },
  },
};
