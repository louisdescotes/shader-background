import { colorGLSL } from "../lib/color.glsl";
import { noiseGLSL } from "../lib/noise.glsl";
import { PALETTES, paletteParams } from "../palettes";
import type { ShaderDef } from "../types";

// Order → disorder, in the tradition of early plotter art (Nees, Molnár, Nake):
// a strict lattice of simple elements, one gradient parameter (disorder) that
// grows across the sheet, and constant-width pen strokes on a plain ground.
//
// Everything is analytic per pixel: cell id → hash → transform. Each pixel
// scans the 3×3 neighbouring cells (elements may reach up to 1.45 cells from
// their own centre) and culls them by bounding radius first. Distances are in
// cell units and converted to device pixels, so the stroke stays a constant
// width in px everywhere.
const fragment = /* glsl */ `
precision highp float;
uniform vec2 uResolution;
uniform float uTime;
uniform float u_mode, u_field, u_cells, u_margin;
uniform float u_start, u_end, u_curve, u_angle, u_cx, u_cy;
uniform float u_rotation, u_displace, u_dropout, u_nest, u_warp, u_size;
uniform float u_stroke, u_overshoot, u_ground, u_ink, u_shift;
uniform float u_breathe, u_speed, u_seed;
uniform vec3 u_color0, u_color1, u_color2, u_color3, u_color4;
uniform float u_pos1, u_pos2, u_pos3, u_space;
${noiseGLSL}
${colorGLSL}

const float TAU = 6.2831853;
const float WARP = 1.25;               // vertex jitter at warp 1, in ring spacings

vec3 ramp(float v) {
  return rampOk5(v, u_color0, u_color1, u_color2, u_color3, u_color4,
                 vec3(u_pos1, u_pos2, u_pos3), int(u_space));
}

vec2 seedOffset() { return vec2(17.31, 9.17) * fract(u_seed * 0.1031) * 97.0 + u_seed * vec2(1.7, -2.3); }

// Two random values in [-1, 1] per (cell, key), roughly uniform. Each one
// drifts on a smoothed triangle wave (zero velocity at the turn-arounds), so
// with speed > 0 elements wander instead of jumping. One hash per call.
vec2 jitter(vec2 id, float key, float t) {
  vec2 h = hash22(id + seedOffset() + key * vec2(7.13, 3.71));
  vec2 w = 0.6 + 0.8 * fract(h.yx * 7.31);
  vec2 s = 1.0 - 4.0 * abs(fract(h + 0.05 * t * w) - 0.5);
  return s * (1.5 - 0.5 * s * s);
}

// Four uniform values → four drifting values in [-1, 1] (vertex jitter).
vec4 drift4(vec4 h, float t) {
  vec4 w = 0.6 + 0.8 * fract(h.wzyx * 7.31);
  vec4 s = 1.0 - 4.0 * abs(fract(h + 0.05 * t * w) - 0.5);
  return s * (1.5 - 0.5 * s * s);
}

float rand(vec2 id, float key) {
  return hash12(id + seedOffset() + key * vec2(5.31, 11.7));
}

// 0 at the ordered side, 1 at the far side of the sheet.
float gradientAt(vec2 c) {
  vec2 hs = 0.5 * uResolution;
  float g;
  if (u_field < 0.5) {
    float a = radians(u_angle);
    vec2 dir = vec2(sin(a), -cos(a));          // 0° = order on top, disorder at the bottom
    float ext = abs(dir.x) * hs.x + abs(dir.y) * hs.y;
    g = 0.5 + 0.5 * dot(c, dir) / ext;
  } else {
    vec2 ctr = vec2(u_cx, u_cy) * uResolution;
    g = length(c - ctr) / length(hs + abs(ctr));
  }
  return clamp(g, 0.0, 1.0);
}

float disorderAt(vec2 cPx, float t) {
  float g = gradientAt(cPx);
  float d = mix(u_start, u_end, pow(g, u_curve));
  // Breathing: a slow swell of disorder that travels along the gradient.
  d *= 1.0 + u_breathe * sin(0.9 * t - 5.0 * g);
  return clamp(d, 0.0, 1.0);
}

// Distance to segment ab, extended past both ends by the fraction e of its
// length (pen overshoot).
float segment(vec2 p, vec2 a, vec2 b, float e) {
  vec2 pa = p - a, ba = b - a;
  float s = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), -e, 1.0 + e);
  return length(pa - ba * s);
}

// Outline of an axis-aligned square of half-size h, with the edges running
// past each corner by ov (the per-corner amount is chosen by the caller).
float squareOutline(vec2 p, float h, float ov) {
  vec2 a = abs(p);
  float d1 = length(vec2(max(a.x - h - ov, 0.0), a.y - h));
  float d2 = length(vec2(a.x - h, max(a.y - h - ov, 0.0)));
  return min(d1, d2);
}

// 1 above threshold thr, 0 below, linear over a band that never starts
// below thr (so thr = 0 keeps everything whole). Elements whose keep falls
// under a minimum are dropped by the caller: no specks.
float fadeKeep(float v, float thr, float band) {
  return clamp((v - thr) / max(min(band, thr), 1e-5), 0.0, 1.0);
}

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }

// Distance (cells) from p, in the element's own frame, to the squares of
// cell id. pad = stroke half-width + AA margin, for the ring culls.
int gMode;
float gNest, gH0, gStep, gOv;
float shape(vec2 p, vec2 id, float d, float t, float pad) {
  int mode = gMode;
  float nest = gNest, h0 = gH0, stepR = gStep, ovMax = gOv;
    float dist = 1e9;
  if (mode == 0) {
    // Gravel: rigid squares (nested rings share one transform).
    vec2 a = abs(p);
    float cheb = max(a.x, a.y);
    float k0 = clamp(floor((h0 - cheb) / stepR + 0.5), 0.0, nest - 1.0);
    float corner = rand(id + sign(p) * 0.25, 4.0);
    float ov = ovMax * (0.25 + 0.75 * corner);
    float slack = ov + pad;
    for (int r = -1; r <= 1; r++) {
      float k = k0 + float(r);
      if (k < 0.0 || k > nest - 1.0 || abs(cheb - h0 + k * stepR) > slack) continue;
      dist = min(dist, squareOutline(p, h0 - k * stepR, ov));
    }
  } else if (mode == 1) {
    // Concentric: every ring's four vertices wander on their own,
    // rings go missing as disorder grows.
    vec2 a = abs(p);
    float cheb = max(a.x, a.y);
    float k0 = clamp(floor((h0 - cheb) / stepR + 0.5), 0.0, nest - 1.0);
    float amp = WARP * u_warp * d * stepR;
    // A vertex moves at most amp·√2, so does the outline.
    float slack = 1.4143 * amp + ovMax + pad;
    for (int r = -1; r <= 1; r++) {
      float k = k0 + float(r);
      float h = h0 - k * stepR;
      if (k < 0.0 || k > nest - 1.0 || abs(cheb - h) > slack) continue;
      vec2 rh = hash22(id + seedOffset() + vec2(20.0 + k * 4.31, k * 2.17));
      if (rh.x < u_dropout * d * 0.6) continue;
      vec4 v01 = vec4(-h, -h, h, -h) + amp * drift4(vec4(rh, fract(rh.yx * 17.13 + 0.31)), t);
      vec4 v23 = vec4(h, h, -h, h) + amp * drift4(fract(vec4(rh * 29.71 + 0.67, rh.yx * 43.3 + 0.13)), t);
      vec2 v0 = v01.xy, v1 = v01.zw, v2 = v23.xy, v3 = v23.zw;
      float e = ovMax * (0.25 + 0.75 * fract(rh.y * 53.1)) / (2.0 * h);
      if (h > slack) {
        // The two far edges can't reach a pixel in this quadrant.
        dist = min(dist, p.y < 0.0 ? segment(p, v0, v1, e) : segment(p, v2, v3, e));
        dist = min(dist, p.x > 0.0 ? segment(p, v1, v2, e * 0.6) : segment(p, v3, v0, e * 0.6));
      } else {
        dist = min(dist, segment(p, v0, v1, e));
        dist = min(dist, segment(p, v1, v2, e * 0.6));
        dist = min(dist, segment(p, v2, v3, e));
        dist = min(dist, segment(p, v3, v0, e * 0.6));
      }
    }
  }
  return dist;
}

void main() {
  float t = uTime * u_speed;
  float minDim = min(uResolution.x, uResolution.y);
  // Keep cells >= 8 device px, whatever the preview quality.
  float n = min(u_cells, minDim / 8.0);
  float S = minDim / n;                         // cell size, px
  float unit = minDim / 1800.0;                 // reference px (1800 px short side)
  float wPx = u_stroke * unit;
  float w = max(wPx, 1.0);                      // never thinner than 1 px...
  float alpha = min(wPx, 1.0);                  // ...fade instead, so tone stays put
  float halfW = 0.5 * w / S;                    // half stroke, cells
  float aa = 0.5 / S;                           // half a pixel, cells
  float ovMax = u_overshoot * unit / S;         // pen overshoot, cells

  vec2 q = (gl_FragCoord.xy - 0.5 * uResolution) / S;
  vec2 base = floor(q);
  vec2 lim = 0.5 * uResolution / S - u_margin;

  int mode = int(u_mode + 0.5);
  float nest = max(1.0, floor(u_nest + 0.5));
  float h0 = 0.5 * u_size;                      // outer half-size of squares
  float stepR = h0 / nest;                      // ring spacing (squares)
  gMode = mode; gNest = nest; gH0 = h0; gStep = stepR; gOv = ovMax;
  float coreR = mode == 2 ? 0.5 * u_size : 1.4143 * h0;

  float warpMax = mode == 1 ? WARP * u_warp * stepR * 1.4143 : 0.0;
  float dMax = min(max(u_start, u_end) * (1.0 + u_breathe), 1.0);
  float reach = min(coreR + warpMax + ovMax + halfW + aa + u_displace * dMax, 1.45);

  float ink = 0.0, toneSum = 0.0, weight = 0.0;

  // Reach < 1 cell: only the 2×2 cells nearest to the pixel can touch it
  // (every other centre is >= 1 cell away along some axis).
  bool near = reach < 1.0;
  vec2 first = near ? floor(q - 0.5) : base - 1.0;
  for (int j = 0; j <= 2; j++) {
    for (int i = 0; i <= 2; i++) {
      if (near && (i == 2 || j == 2)) continue;
      vec2 id = first + vec2(float(i), float(j));
      vec2 c = id + 0.5;
      vec2 pc = q - c;
      if (dot(pc, pc) > reach * reach) continue;
      if (u_margin > 0.0 && (abs(c.x) + 0.5 > lim.x || abs(c.y) + 0.5 > lim.y)) continue;

      float d = disorderAt(c * S, t);

      float warpR = mode == 1 ? WARP * u_warp * d * stepR * 1.4143 : 0.0;
      float R = coreR + warpR + ovMax + halfW + aa;
      float reachCell = R + u_displace * d;
      if (dot(pc, pc) > reachCell * reachCell) continue;

      vec2 jr = jitter(id, 2.0, t);
      float ang = radians(u_rotation) * d * jr.x;
      vec2 off = u_displace * d * jitter(id, 3.0, t);
      // Elements never reach beyond the 3×3 neighbourhood.
      float room = max(1.45 - R, 0.0);
      float lo = length(off);
      if (lo > room) off *= room / lo;

      vec2 p = q - c - off;
      if (dot(p, p) > R * R) continue;
      p = rot(-ang) * p;

      // Drop-outs ("interruptions"). Elements near the threshold shrink
      // instead of fading: no faint ghost strokes in a still, no popping when
      // the sheet breathes.
      float keep = 1.0, dist, cov;
      if (mode != 2) {
        float drop = u_dropout * d * d * (mode == 1 ? 0.35 : 1.0);
        keep = fadeKeep(rand(id, 1.0), drop, 0.02);
        if (keep < 0.5) continue;
        dist = keep * shape(p / keep, id, d, t, (halfW + aa) / keep);
        cov = alpha * clamp((halfW - dist) * S + 0.5, 0.0, 1.0);
        if (cov <= 0.0) continue;
      } else {
        // Interruptions: short strokes, vertical when ordered; with nest > 1,
        // a small bundle of parallel strokes per cell.
        float gap = nest > 1.0 ? min(0.9 / nest, 0.22) : 0.0;
        float k = clamp(floor(p.x / max(gap, 1e-4) + 0.5 * nest), 0.0, nest - 1.0);
        vec2 sp = vec2(p.x - (k - 0.5 * (nest - 1.0)) * gap, abs(p.y));
        float L = 0.5 * u_size + ovMax * rand(id, 5.0);
        dist = length(vec2(sp.x, max(sp.y - L, 0.0)));
        cov = alpha * clamp((halfW - dist) * S + 0.5, 0.0, 1.0);
        if (cov <= 0.0) continue;
        // Holes come in clusters: a smooth field, thresholded. Only evaluated
        // on stroke pixels; a shortened stroke lies inside the full one.
        vec2 nc = c * 0.16 + seedOffset() * 0.37;
        float field = 0.5 + 0.34 * gnoise(nc) + 0.16 * gnoise(FBM_ROT * nc * 2.1 + 5.3);
        float thr = u_dropout * (0.25 + 0.75 * d);
        keep = fadeKeep(field, thr, 0.03) * fadeKeep(rand(id, 1.0), 0.12 * u_dropout * d, 0.02);
        if (keep < 0.3) continue;
        dist = length(vec2(sp.x, max(sp.y - L * keep, 0.0)));
        cov = alpha * clamp((halfW - dist) * S + 0.5, 0.0, 1.0);
        if (cov <= 0.0) continue;
      }

      float tone = u_ink + u_shift * (d + 0.12 * jr.y * d);
      ink = 1.0 - (1.0 - ink) * (1.0 - cov);
      toneSum += tone * cov;
      weight += cov;
    }
  }

  vec3 ground = ramp(u_ground);
  vec3 col = ground;
  if (weight > 0.0) col = mix(ground, ramp(clamp(toneSum / weight, 0.0, 1.0)), ink);
  gl_FragColor = vec4(col, 1.0);
}
`;

function palette(name: string) {
  const { colors, pos, space } = PALETTES.find((entry) => entry.name === name)!;
  const [color0, color1, color2, color3, color4] = colors;
  const [pos1, pos2, pos3] = pos;
  return { color0, color1, color2, color3, color4, pos1, pos2, pos3, space };
}

export const schotter: ShaderDef = {
  id: "schotter",
  name: "Order Disorder",
  fragment,
  params: [
    { type: "float", key: "mode", label: "0 Gravel · 1 Concentric · 2 Interruptions", min: 0, max: 2, step: 1, folder: "Lattice" },
    { type: "float", key: "cells", label: "Cells / short side", min: 4, max: 60, step: 1, folder: "Lattice" },
    { type: "float", key: "size", label: "Element size (cells)", min: 0.3, max: 1.8, step: 0.01, folder: "Lattice" },
    { type: "float", key: "nest", label: "Nesting / bundle", min: 1, max: 10, step: 1, folder: "Lattice" },
    { type: "float", key: "margin", label: "Margin (cells)", min: 0, max: 4, step: 0.25, folder: "Lattice" },
    { type: "float", key: "field", label: "Gradient (0 Linear · 1 Radial)", min: 0, max: 1, step: 1, folder: "Disorder" },
    { type: "float", key: "start", label: "Disorder start", min: 0, max: 1, step: 0.01, folder: "Disorder" },
    { type: "float", key: "end", label: "Disorder end", min: 0, max: 1, step: 0.01, folder: "Disorder" },
    { type: "float", key: "curve", label: "Gradient curve", min: 0.3, max: 4, step: 0.01, folder: "Disorder" },
    { type: "float", key: "angle", label: "Direction (°)", min: -180, max: 180, step: 1, folder: "Disorder" },
    { type: "float", key: "cx", label: "Radial centre x", min: -0.5, max: 0.5, step: 0.01, folder: "Disorder" },
    { type: "float", key: "cy", label: "Radial centre y", min: -0.5, max: 0.5, step: 0.01, folder: "Disorder" },
    { type: "float", key: "rotation", label: "Rotation (° at full)", min: 0, max: 180, step: 1, folder: "Disorder" },
    { type: "float", key: "displace", label: "Displacement (cells)", min: 0, max: 1.2, step: 0.01, folder: "Disorder" },
    { type: "float", key: "dropout", label: "Drop-out", min: 0, max: 1, step: 0.01, folder: "Disorder" },
    { type: "float", key: "warp", label: "Vertex warp (concentric)", min: 0, max: 1, step: 0.01, folder: "Disorder" },
    { type: "float", key: "stroke", label: "Pen width (px @1800)", min: 0.5, max: 8, step: 0.05, folder: "Pen" },
    { type: "float", key: "overshoot", label: "Corner overshoot (px)", min: 0, max: 12, step: 0.1, folder: "Pen" },
    { type: "float", key: "ground", label: "Ground (ramp)", min: 0, max: 1, step: 0.01, folder: "Pen" },
    { type: "float", key: "ink", label: "Ink (ramp)", min: 0, max: 1, step: 0.01, folder: "Pen" },
    { type: "float", key: "shift", label: "Ink shift with disorder", min: -1, max: 1, step: 0.01, folder: "Pen" },
    ...paletteParams,
    { type: "float", key: "breathe", label: "Breathing", min: 0, max: 0.6, step: 0.01, folder: "Motion" },
    { type: "float", key: "speed", label: "Speed", min: 0, max: 1, step: 0.01, folder: "Motion" },
    { type: "float", key: "seed", label: "Seed", min: 0, max: 100, step: 1, folder: "Motion" },
  ],
  presets: {
    Scree: {
      ...palette("Champagne"),
      mode: 0, cells: 14, size: 1, nest: 1, margin: 1,
      field: 0, start: 0, end: 1, curve: 1.2, angle: 0, cx: 0, cy: 0,
      rotation: 70, displace: 0.32, dropout: 0.15, warp: 0,
      stroke: 2.2, overshoot: 3, ground: 1, ink: 0.18, shift: 0.3,
      breathe: 0.12, speed: 0.25, seed: 3,
    },
    "Nested Drift": {
      ...palette("Tidepool"),
      mode: 1, cells: 8, size: 0.94, nest: 5, margin: 0,
      field: 0, start: 0.05, end: 1, curve: 1.3, angle: -125, cx: 0, cy: 0,
      rotation: 14, displace: 0.05, dropout: 0.4, warp: 1,
      stroke: 1.8, overshoot: 2.5, ground: 0, ink: 0.92, shift: -0.38,
      breathe: 0.1, speed: 0.2, seed: 7,
    },
    Interruptions: {
      ...palette("Kumquat"),
      mode: 2, cells: 34, size: 1.35, nest: 1, margin: 0,
      field: 0, start: 0.15, end: 1, curve: 1, angle: 90, cx: 0, cy: 0,
      rotation: 90, displace: 0.15, dropout: 0.55, warp: 0,
      stroke: 2, overshoot: 0, ground: 0.97, ink: 0.3, shift: 0.18,
      breathe: 0.1, speed: 0.2, seed: 11,
    },
    Epicentre: {
      ...palette("Laser Lemon"),
      mode: 0, cells: 14, size: 0.8, nest: 3, margin: 0,
      field: 1, start: 1, end: 0.04, curve: 0.8, angle: 0, cx: 0.22, cy: 0.08,
      rotation: 120, displace: 0.4, dropout: 0.3, warp: 0,
      stroke: 1.6, overshoot: 2, ground: 0, ink: 0.95, shift: -0.4,
      breathe: 0.12, speed: 0.2, seed: 5,
    },
  },
};
