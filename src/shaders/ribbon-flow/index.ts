import { colorGLSL } from "../lib/color.glsl";
import { noiseGLSL } from "../lib/noise.glsl";
import { PALETTES, paletteParams } from "../palettes";
import type { ShaderDef } from "../types";

const bufferFragment = /* glsl */ `
${noiseGLSL}
uniform vec2 uResolution;
uniform float uTime;
uniform float u_count, u_tilt, u_bend, u_arch, u_offset, u_spread;
uniform float u_width, u_twist, u_turn, u_glow;
uniform float u_length, u_frequency, u_detail;
uniform float u_seed, u_speed;

// q is a point on the unrolled fabric. Travel is along x, never across fibres.
float displacement(vec2 q, float t, float seed, float pixelsPerUnit) {
  vec2 p = q * vec2(0.12, 1.0) * u_frequency + vec2(seed, 13.6);
  float sum = 0.0, weight = 1.0;
  float cells = u_frequency;
  for (int i = 0; i < 5; ++i) {
    float aa = smoothstep(1.0, 2.5, pixelsPerUnit / cells);
    sum += aa * weight * gnoise(p - vec2(t * (0.25 + float(i) * 0.08), 0.0));
    p = 2.11 * p + vec2(8.41, 12.77);
    cells *= 2.11;
    weight *= u_detail;
  }
  return sum;
}

float bell(float x) { return exp2(-x * x); }

float ribbon(vec2 p, float i, float t, float pixel) {
  float seed = u_seed + 7.31 * i;
  float drift = sin(1.37 * seed + 0.39 * t);
  float x = p.x;
  float s = x - 0.07 * drift + i * 0.075;
  // A soft inflection with independently curved tails.
  float bend = s * inversesqrt(s * s + 0.065);
  float path = u_offset + u_bend * (bend - 1.22 * s)
             + u_arch * (x * x - 0.1) + 0.036 * drift;
  float lane = i == 1.0 ? 1.0 : -1.0;
  if (i > 0.0) path += lane * u_spread * sin(3.35 * x + 0.38 + i * 0.36 + drift * 0.36);
  float y = p.y - path;
  float phase = (x - u_turn) * u_twist + 1.13 * i + 0.18 * drift
              + 0.35 * sin(4.3 * x + 0.28 * t + seed);
  float face = sin(phase);
  float radius = 0.5 * u_width / (1.0 + 0.42 * i);
  float w = radius * face;
  float d = abs(y) - abs(w);
  float halo = u_glow * (0.73 + 0.27 * abs(face));
  if (d > 6.0 * halo + 0.02) return 0.0;

  // Regularise the projection and drop the fine octaves as the face turns away.
  float span = length(vec2(w, 0.018));
  float across = clamp(y / span, -1.0, 1.0);
  float fibre = across * radius;
  float along = x + u_length * displacement(vec2(x, fibre), t, seed, span / (radius * pixel));
  float light = along - u_turn + 0.13 * drift + 0.19 * i;
  float flare = bell((light - 0.09 * across) * 4.3);
  float reflected = bell((light + 0.54 - 0.13 * drift + 0.12 * across) * 6.0);
  float gleam = bell((light - 0.28 + 0.09 * across) * 9.0);
  float power = (0.22 + 0.71 * flare + 0.49 * reflected + 0.29 * gleam) / (1.0 + 0.32 * i);

  // The illuminated selvedge changes sides when the signed width crosses zero.
  float edge = abs(y - w);
  float softness = max(1.6 * pixel, 0.0025 + 0.004 * abs(face));
  float cover = 1.0 - smoothstep(-softness, softness, d);
  float fold = exp2(-edge / (0.008 + 0.48 * span));
  float body = cover * (0.13 + 0.52 * fold + 0.24 * flare + 0.20 * gleam);
  float rim = 0.42 * bell(edge / softness);
  float glow = 0.32 * exp2(-edge / halo) + 0.08 * exp2(-abs(d) / halo);
  // Light concentrates where the two edges meet.
  float pinch = bell(face * 4.0);
  float thread = pinch * (0.38 * bell(edge / (softness * 1.8)) + 0.21 * exp2(-edge / halo));
  return power * (body + rim + glow) + thread / (1.0 + i * 0.65);
}

void main() {
  float pixel = 1.0 / min(uResolution.x, uResolution.y);
  vec2 p = (gl_FragCoord.xy - 0.5 * uResolution) * pixel;
  // Keep the full sweep on phones by turning the composition with the viewport.
  if (uResolution.y > uResolution.x) p = vec2(p.y, -p.x);
  float a = radians(u_tilt);
  p = mat2(cos(a), -sin(a), sin(a), cos(a)) * p;
  float t = uTime * u_speed;
  float field = 0.0;
  for (int j = 0; j < 3; j++) {
    if (float(j) >= u_count) break;
    float layer = ribbon(p, float(j), t, pixel);
    field = max(field, layer) + 0.36 * min(field, layer);
  }
  gl_FragColor = vec4(max(0.0, field - 0.025), 0.0, 0.0, 1.0);
}
`;

const fragment = /* glsl */ `
${noiseGLSL}
${colorGLSL}
uniform vec2 uResolution;
uniform sampler2D uBuffer;
uniform vec3 u_color0, u_color1, u_color2, u_color3, u_color4;
uniform float u_pos1, u_pos2, u_pos3, u_space;
uniform float u_exposure, u_seed;

void main() {
  float v = texture2D(uBuffer, gl_FragCoord.xy / uResolution).r * u_exposure;
  if (v <= 0.0) {
    gl_FragColor = vec4(u_color0, 1.0);
    return;
  }
  if (v > 0.82) v = 1.0 - 0.18 * exp(-(v - 0.82) / 0.18);
  vec3 col = rampOk5(v, u_color0, u_color1, u_color2, u_color3, u_color4,
                     vec3(u_pos1, u_pos2, u_pos3), int(u_space));
  vec3 finish = ditherGrain(col, gl_FragCoord.xy, u_seed, 0.0);
  gl_FragColor = vec4(mix(col, finish, smoothstep(0.0, 0.02, v)), 1.0);
}
`;

function palette(name: string) {
  const { colors, pos, space } = PALETTES.find((entry) => entry.name === name)!;
  const [color0, color1, color2, color3, color4] = colors;
  const [pos1, pos2, pos3] = pos;
  return { color0, color1, color2, color3, color4, pos1, pos2, pos3, space };
}

export const ribbonFlow: ShaderDef = {
  id: "ribbon-flow",
  name: "Ribbon Flow",
  fragment,
  buffer: { fragment: bufferFragment, scale: 0.5, maxPreviewSize: 1440 },
  params: [
    { type: "float", key: "count", label: "Ribbons", min: 1, max: 3, step: 1, folder: "Shape" },
    { type: "float", key: "tilt", label: "Tilt (°)", min: -90, max: 90, step: 1, folder: "Shape" },
    { type: "float", key: "bend", label: "Bend", min: -0.65, max: 0.65, step: 0.01, folder: "Shape" },
    { type: "float", key: "arch", label: "Arch", min: -1, max: 1, step: 0.01, folder: "Shape" },
    { type: "float", key: "offset", label: "Offset", min: -0.5, max: 0.5, step: 0.01, folder: "Shape" },
    { type: "float", key: "spread", label: "Separation", min: 0, max: 0.45, step: 0.005, folder: "Shape" },
    { type: "float", key: "width", label: "Width", min: 0.04, max: 0.65, step: 0.005, folder: "Shape" },
    { type: "float", key: "twist", label: "Twist", min: -8, max: 8, step: 0.05, folder: "Shape" },
    { type: "float", key: "turn", label: "Turning point", min: -0.6, max: 0.6, step: 0.01, folder: "Shape" },
    { type: "float", key: "glow", label: "Glow radius", min: 0.005, max: 0.18, step: 0.005, folder: "Shape" },
    { type: "float", key: "length", label: "Displacement", min: 0, max: 0.25, step: 0.005, folder: "Streaks" },
    { type: "float", key: "frequency", label: "Frequency", min: 3, max: 24, step: 0.5, folder: "Streaks" },
    { type: "float", key: "detail", label: "Detail", min: 0, max: 0.85, step: 0.01, folder: "Streaks" },
    ...paletteParams,
    { type: "float", key: "exposure", label: "Exposure", min: 0, max: 2, step: 0.01, folder: "Finish" },
    { type: "float", key: "speed", label: "Speed", min: 0, max: 1, step: 0.01, folder: "Finish" },
    { type: "float", key: "seed", label: "Seed", min: 0, max: 100, step: 0.01, folder: "Finish" },
  ],
  presets: {
    "Orchid Twist": {
      ...palette("Neon Orchid"),
      count: 2, tilt: 12, bend: 0.3, arch: -0.16, offset: -0.03, spread: 0.18,
      width: 0.34, twist: -4, turn: 0.14, glow: 0.065,
      length: 0.095, frequency: 10, detail: 0.66, exposure: 0.96, speed: 0.18, seed: 5,
    },
    "Gold Thread": {
      ...palette("Gold Leaf"),
      count: 1, tilt: -22, bend: -0.18, arch: 0.31, offset: 0, spread: 0.14,
      width: 0.405, twist: 3.85, turn: 0.06, glow: 0.08,
      length: 0.095, frequency: 11, detail: 0.68, exposure: 1.05, speed: 0.13, seed: 4,
    },
    "Jade Weave": {
      ...palette("Aurora"),
      count: 3, tilt: -7, bend: -0.34, arch: -0.43, offset: -0.02, spread: 0.18,
      width: 0.265, twist: 3.25, turn: 0.18, glow: 0.05,
      length: 0.085, frequency: 12, detail: 0.65, exposure: 1.05, speed: 0.15, seed: 3,
    },
    "Ice Cascade": {
      ...palette("Glacier"),
      count: 2, tilt: 41, bend: -0.31, arch: 0.12, offset: 0.04, spread: 0.21,
      width: 0.45, twist: -3.1, turn: 0.09, glow: 0.07,
      length: 0.115, frequency: 8, detail: 0.68, exposure: 1, speed: 0.16, seed: 7,
    },
  },
};
