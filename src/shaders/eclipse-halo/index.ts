import { colorGLSL } from "../lib/color.glsl";
import { noiseGLSL } from "../lib/noise.glsl";
import type { ShaderDef } from "../types";

const discGLSL = /* glsl */ `
uniform vec2 uResolution;
uniform float u_centerX;
uniform float u_centerY;
uniform float u_radius;
uniform float u_seed;

// Distances in units of the shorter viewport side, with the origin at the centre of the occulting disc.
vec2 discPosition(vec2 uv) {
  return (uv - vec2(u_centerX, u_centerY)) * uResolution / min(uResolution.x, uResolution.y);
}
`;

// Pass 1: a single, radially displaced light field. Extend it under the disc
// so bilinear filtering doesn't soften the silhouette in the final pass.
const bufferFragment = /* glsl */ `
${discGLSL}
${noiseGLSL}
uniform float uTime;
uniform float u_speed;
uniform float u_angle;
uniform float u_crescent;
uniform float u_reach;
uniform float u_rayLength;
uniform float u_variation;
uniform float u_frequency;
uniform float u_detail;

// Periodic value noise on a cylinder. Wrap both angular lattice indices
// before hashing, so each octave joins with a continuous first derivative.
float band(float turn, float cells, float along) {
  vec2 p = vec2(turn * cells, along);
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec2 x = mod(i.x + vec2(0.0, 1.0), cells);
  vec2 a = vec2(hash12(vec2(x.x, i.y)), hash12(vec2(x.y, i.y)));
  vec2 b = vec2(hash12(vec2(x.x, i.y + 1.0)), hash12(vec2(x.y, i.y + 1.0)));
  vec2 n = mix(a, b, f.y);
  return mix(n.x, n.y, f.x) * 2.0 - 1.0;
}

void main() {
  vec2 pos = discPosition(gl_FragCoord.xy / uResolution);
  float r = length(pos);
  float d = max(r - u_radius, 0.0);
  if (r < u_radius - 0.12 || d > u_reach * 2.5) {
    gl_FragColor = vec4(0.0);
    return;
  }
  vec2 dir = r > 0.0 ? pos / r : vec2(1.0, 0.0);
  float angle = radians(u_angle);
  float facing = clamp(0.5 + 0.5 * dot(dir, vec2(cos(angle), sin(angle))), 0.0, 1.0);
  float light = pow(facing, 1.0 + 8.0 * u_crescent * u_crescent);
  float arc = mix(1.0, light, u_crescent);
  float t = uTime * u_speed;
  const float TAU = 6.28318531;
  float turn = atan(dir.y, dir.x) / TAU + 0.5;
  float cells = floor(TAU * (u_radius + 0.16 * u_reach) * u_frequency + 0.5);

  // Broad lobes around the limb, with successively finer bundles inside.
  // Time translates the radial noise coordinate, keeping the rays anchored.
  vec2 phase = vec2(u_seed * 1.37, u_seed * 0.71 - t * 0.16);
  float lobe = gnoise(dir * (1.3 + u_radius) + phase);
  float circumference = TAU * r * min(uResolution.x, uResolution.y);
  float rays = 0.0;
  float gain = 1.0;
  float along = d * u_frequency * 0.12;
  for (int i = 0; i < 6; i++) {
    float offset = u_seed * 3.17 + float(i) * 19.13;
    // Fade out lattice cells narrower than 1.5 buffer pixels.
    float weight = smoothstep(0.9, 2.1, circumference / cells);
    rays += weight * gain * band(turn + fract(offset), cells, along + offset - t * 0.36);
    gain *= u_detail;
    cells = floor(cells * 2.07 + 0.5);
    along *= 1.52;
  }

  float reach = u_reach * (0.32 + 0.68 * arc);
  // Displace the distance, leaving d = 0 fixed at the circular rim.
  float offset = u_rayLength * (0.44 * rays + u_variation * lobe);
  float x = d / reach * exp2(-offset);
  // Keep a soft envelope even for extreme combinations of length and detail.
  float envelope = 1.0 - smoothstep(0.58, 2.5, d / u_reach);
  float corona = exp(-2.6 * x) * (1.0 - smoothstep(0.46, 1.45, x));
  float rim = exp(-32.0 * x);
  float v = (0.78 * corona + 0.22 * rim) * arc * (1.0 + 0.18 * u_variation * lobe);
  gl_FragColor = vec4(v * envelope, 0.0, 0.0, 1.0);
}
`;

// Pass 2: resolve the inner edge and colour the filtered field at output size.
const fragment = /* glsl */ `
${discGLSL}
${noiseGLSL}
${colorGLSL}
uniform sampler2D uBuffer;
uniform float u_bloom;
uniform float u_exposure;
uniform float u_space;
uniform vec3 u_color0;
uniform vec3 u_color1;
uniform vec3 u_color2;
uniform vec3 u_color3;
uniform vec3 u_color4;
uniform float u_pos1;
uniform float u_pos2;
uniform float u_pos3;

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  float d = length(discPosition(uv)) - u_radius;
  float pixel = 1.0 / min(uResolution.x, uResolution.y);
  float edge = smoothstep(-pixel, pixel, d);
  float bloom = exp(min(d, 0.0) / max(min(u_bloom, u_radius * 0.12), pixel));
  bloom *= smoothstep(-0.1, -0.02, d) * step(0.0001, u_bloom);
  float v = texture2D(uBuffer, uv).r * u_exposure * mix(0.52 * bloom, 1.0, edge);
  if (v <= 0.002) {
    gl_FragColor = vec4(u_color0, 1.0);
    return;
  }
  // Roll off bright flares without clipping the internal ray detail.
  if (v > 0.85) v = 1.0 - 0.15 * exp(-(v - 0.85) / 0.15);
  vec3 stops = vec3(u_pos1, u_pos2, u_pos3);
  vec3 col = rampOk5(v, u_color0, u_color1, u_color2, u_color3, u_color4, stops, int(u_space));
  col = ditherGrain(col, gl_FragCoord.xy, u_seed, 0.0);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

export const eclipseHalo: ShaderDef = {
  id: "eclipse-halo",
  name: "Eclipse Halo",
  fragment,
  buffer: { fragment: bufferFragment, scale: 0.5, maxPreviewSize: 1440 },
  params: [
    { type: "float", key: "centerX", label: "Center X", min: -0.5, max: 1.5, step: 0.01, folder: "Shape" },
    { type: "float", key: "centerY", label: "Center Y", min: -0.5, max: 1.5, step: 0.01, folder: "Shape" },
    { type: "float", key: "radius", label: "Disc radius", min: 0.06, max: 1.5, step: 0.005, folder: "Shape" },
    { type: "float", key: "angle", label: "Crescent angle (°)", min: 0, max: 360, step: 1, folder: "Shape" },
    { type: "float", key: "crescent", label: "Crescent", min: 0, max: 1, step: 0.01, folder: "Shape" },
    { type: "float", key: "reach", label: "Corona reach", min: 0.05, max: 1.5, step: 0.01, folder: "Shape" },
    { type: "float", key: "bloom", label: "Inner bloom", min: 0, max: 0.03, step: 0.001, folder: "Shape" },
    { type: "float", key: "rayLength", label: "Ray length", min: 0, max: 2, step: 0.01, folder: "Streaks" },
    { type: "float", key: "variation", label: "Variation", min: 0, max: 2, step: 0.01, folder: "Streaks" },
    { type: "float", key: "frequency", label: "Frequency", min: 4, max: 35, step: 1, folder: "Streaks" },
    { type: "float", key: "detail", label: "Detail", min: 0, max: 0.9, step: 0.01, folder: "Streaks" },
    { type: "color", key: "color0", label: "Stop 0 (dark)", folder: "Colors" },
    { type: "color", key: "color1", label: "Stop 1", folder: "Colors" },
    { type: "color", key: "color2", label: "Stop 2", folder: "Colors" },
    { type: "color", key: "color3", label: "Stop 3", folder: "Colors" },
    { type: "color", key: "color4", label: "Stop 4 (light)", folder: "Colors" },
    { type: "float", key: "pos1", label: "Position 1", min: 0.05, max: 0.39, step: 0.01, folder: "Colors" },
    { type: "float", key: "pos2", label: "Position 2", min: 0.4, max: 0.69, step: 0.01, folder: "Colors" },
    { type: "float", key: "pos3", label: "Position 3", min: 0.7, max: 0.98, step: 0.01, folder: "Colors" },
    { type: "float", key: "space", label: "Interpolation", min: 0, max: 3, step: 1, folder: "Colors" },
    { type: "float", key: "exposure", label: "Exposure", min: 0, max: 2, step: 0.01, folder: "Finish" },
    { type: "float", key: "speed", label: "Speed", min: 0, max: 1, step: 0.01, folder: "Finish" },
    { type: "float", key: "seed", label: "Seed", min: 0, max: 100, step: 0.01, folder: "Finish" },
  ],
  presets: {
    Totality: {
      centerX: 0.5, centerY: 0.5, radius: 0.215, angle: 30, crescent: 0.15, reach: 0.39, bloom: 0.009,
      rayLength: 1.08, variation: 1.02, frequency: 10, detail: 0.71,
      color0: "#000000", color1: "#090b68", color2: "#7927d6", color3: "#fb40ad", color4: "#ffe2ee",
      pos1: 0.24, pos2: 0.51, pos3: 0.78, space: 3, exposure: 1.16, speed: 0.18, seed: 3,
    },
    "Rose Horizon": {
      centerX: 0.37, centerY: -0.09, radius: 0.44, angle: 70, crescent: 1, reach: 0.68, bloom: 0.018,
      rayLength: 1.05, variation: 0.69, frequency: 9, detail: 0.7,
      color0: "#000000", color1: "#5a001d", color2: "#f60a60", color3: "#fb7ca6", color4: "#ffeeeb",
      pos1: 0.21, pos2: 0.49, pos3: 0.76, space: 0, exposure: 1.14, speed: 0.16, seed: 17,
    },
    "Polar Night": {
      centerX: 1.02, centerY: 1.08, radius: 0.86, angle: 211, crescent: 0.98, reach: 0.68, bloom: 0.014,
      rayLength: 1.18, variation: 1.04, frequency: 12, detail: 0.72,
      color0: "#000000", color1: "#090069", color2: "#006edc", color3: "#6cd3fa", color4: "#e7f9ff",
      pos1: 0.2, pos2: 0.49, pos3: 0.79, space: 2, exposure: 1.18, speed: 0.13, seed: 8,
    },
    Afterglow: {
      centerX: 0.69, centerY: 0.46, radius: 0.32, angle: 173, crescent: 0.92, reach: 0.8, bloom: 0.012,
      rayLength: 1.4, variation: 1.03, frequency: 13, detail: 0.66,
      color0: "#000000", color1: "#1e003f", color2: "#b00031", color3: "#f65311", color4: "#ffd9bb",
      pos1: 0.23, pos2: 0.5, pos3: 0.8, space: 3, exposure: 1.31, speed: 0.15, seed: 55,
    },
  },
};
