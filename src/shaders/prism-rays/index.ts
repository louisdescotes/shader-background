import { colorGLSL } from "../lib/color.glsl";
import { noiseGLSL } from "../lib/noise.glsl";
import { PALETTES, paletteParams } from "../palettes";
import type { ShaderDef } from "../types";

// Project a slit mask along the light direction. Working in frame coordinates
// keeps the entry point and the far end of each shaft in view on a phone.
const bufferFragment = /* glsl */ `
uniform vec2 uResolution;
uniform float uTime;
uniform float u_sourceX, u_sourceY, u_angle, u_width, u_spread;
uniform float u_rays, u_variation, u_falloff, u_haze;
uniform float u_displacement, u_frequency, u_detail;
uniform float u_seed, u_speed;
${noiseGLSL}

// The transverse coordinate stays fixed along a ray. Move the noise only
// in depth so the tips breathe without making the window slide sideways.
float streaks(vec2 q, float t, float pixelWidth) {
  vec2 p = q * u_frequency * vec2(1.0, 0.12) + vec2(4.71, u_seed);
  float sum = 0.0, gain = 1.0;
  float footprint = pixelWidth * u_frequency;
  for (int i = 0; i < 5; i++) {
    float weight = 1.0 - smoothstep(0.35, 0.75, footprint);
    sum += gain * weight * gnoise(p - vec2(0.0, t * (0.25 + float(i) * 0.09)));
    p = p * 2.09 + vec2(7.31, 16.19);
    gain *= u_detail;
    footprint *= 2.09;
  }
  return sum;
}

void main() {
  vec2 p = gl_FragCoord.xy / uResolution - vec2(u_sourceX, u_sourceY);
  float a = radians(u_angle);
  vec2 dir = vec2(cos(a), sin(a));
  float depth = dot(p, dir);
  float width = u_width + u_spread * max(0.0, depth);
  float across = dot(p, vec2(-dir.y, dir.x)) / width;
  float pixelWidth = fwidth(across);
  if (depth < -0.08 || abs(across) > 0.85) {
    gl_FragColor = vec4(0.0);
    return;
  }

  float t = uTime * u_speed;
  float shift = streaks(vec2(across, depth), t, pixelWidth);
  float z = max(0.0, depth - u_displacement * shift * 1.65);
  float x = across * u_rays;
  float softness = 0.012 + z * 0.042 + pixelWidth * u_rays * 0.75;
  float light = 0.0;

  // Only the nearest three slits can contribute. A bright central opening
  // anchors the fan while the seed changes the neighbouring panes.
  for (int i = -1; i <= 1; i++) {
    float id = floor(x + 0.5) + float(i);
    vec2 h = hash22(vec2(id, u_seed + 5.17));
    vec2 j = hash22(vec2(id + 17.31, u_seed));
    float principal = 1.0 - step(0.5, abs(id));
    float power = mix(1.0, 0.13 + 0.87 * h.x * h.x, u_variation * (1.0 - principal));
    float centre = id + (j.x - 0.5) * 0.46 * u_variation;
    float halfWidth = mix(0.23, 0.06 + 0.3 * h.y, u_variation);
    float d = x - centre;
    float side = mix(-1.0, 1.0, step(0.5, j.y));
    float edge = d * side + halfWidth * 0.65;
    float slit = smoothstep(-softness, softness, edge)
               * exp2(-max(edge, 0.0) / halfWidth * 1.25);
    float scatter = exp2(-abs(edge) * 3.4);
    float echo = abs(edge + 0.07 + 0.14 * j.x);
    float line = exp2(-echo / (softness + 0.008));
    float mask = 1.0 - smoothstep(0.94, 1.5, abs(x - id));
    float back = exp2(-u_falloff * z * mix(1.4, 0.83, power));
    float pulse = 1.0 + 0.08 * sin(j.y * 6.28 + t);
    light += mask * power * pulse * back * (0.86 * slit + 0.43 * scatter + 0.35 * line);
  }
  float glow = u_haze * exp2(-across * across * 10.0 - z * u_falloff * 1.23);
  float aperture = 1.0 - smoothstep(0.26, 0.59, abs(across));
  float v = (light * aperture + glow) * smoothstep(-0.08, 0.0, depth);
  gl_FragColor = vec4(max(0.0, v - 0.036), 0.0, 0.0, 1.0);
}
`;

const fragment = /* glsl */ `
uniform vec2 uResolution;
uniform sampler2D uBuffer;
uniform vec3 u_color0, u_color1, u_color2, u_color3, u_color4;
uniform float u_pos1, u_pos2, u_pos3, u_space;
uniform float u_exposure, u_grain, u_seed;
${noiseGLSL}
${colorGLSL}

void main() {
  float v = texture2D(uBuffer, gl_FragCoord.xy / uResolution).r * u_exposure;
  if (v <= 0.0) {
    gl_FragColor = vec4(u_color0, 1.0);
    return;
  }
  if (v > 0.82) v = 1.0 - 0.18 * exp(-(v - 0.82) / 0.18);
  vec3 col = rampOk5(v, u_color0, u_color1, u_color2, u_color3, u_color4,
                     vec3(u_pos1, u_pos2, u_pos3), int(u_space));
  vec3 finish = ditherGrain(col, gl_FragCoord.xy, u_seed, u_grain * smoothstep(0.0, 0.3, v));
  gl_FragColor = vec4(mix(col, finish, smoothstep(0.0, 0.015, v)), 1.0);
}
`;

function palette(name: string) {
  const { colors, pos, space } = PALETTES.find((p) => p.name === name)!;
  const [color0, color1, color2, color3, color4] = colors;
  const [pos1, pos2, pos3] = pos;
  return { color0, color1, color2, color3, color4, pos1, pos2, pos3, space };
}

export const prismRays: ShaderDef = {
  id: "prism-rays",
  name: "Prism Rays",
  fragment,
  buffer: { fragment: bufferFragment, scale: 0.5, maxPreviewSize: 1440 },
  params: [
    { type: "float", key: "sourceX", label: "Source X", min: -0.5, max: 1.5, step: 0.01, folder: "Shape" },
    { type: "float", key: "sourceY", label: "Source Y", min: -0.5, max: 1.5, step: 0.01, folder: "Shape" },
    { type: "float", key: "angle", label: "Direction (°)", min: -180, max: 180, step: 1, folder: "Shape" },
    { type: "float", key: "width", label: "Window width", min: 0.05, max: 1.2, step: 0.01, folder: "Shape" },
    { type: "float", key: "spread", label: "Fan spread", min: 0, max: 1.6, step: 0.01, folder: "Shape" },
    { type: "float", key: "rays", label: "Ray count", min: 2, max: 24, step: 1, folder: "Shape" },
    { type: "float", key: "variation", label: "Beam variation", min: 0, max: 1, step: 0.01, folder: "Shape" },
    { type: "float", key: "falloff", label: "Falloff", min: 0.5, max: 8, step: 0.05, folder: "Shape" },
    { type: "float", key: "haze", label: "Haze", min: 0, max: 0.8, step: 0.01, folder: "Shape" },
    { type: "float", key: "displacement", label: "Displacement", min: 0, max: 0.4, step: 0.005, folder: "Streaks" },
    { type: "float", key: "frequency", label: "Frequency", min: 3, max: 24, step: 0.5, folder: "Streaks" },
    { type: "float", key: "detail", label: "Fine detail", min: 0, max: 0.9, step: 0.01, folder: "Streaks" },
    ...paletteParams,
    { type: "float", key: "exposure", label: "Exposure", min: 0, max: 2, step: 0.01, folder: "Finish" },
    { type: "float", key: "grain", label: "Grain", min: 0, max: 0.05, step: 0.001, folder: "Finish" },
    { type: "float", key: "speed", label: "Speed", min: 0, max: 1, step: 0.01, folder: "Finish" },
    { type: "float", key: "seed", label: "Seed", min: 0, max: 100, step: 1, folder: "Finish" },
  ],
  presets: {
    "Cathedral Glass": {
      sourceX: 0.19, sourceY: 1.12, angle: -58, width: 0.39, spread: 0.75,
      rays: 6, variation: 0.85, falloff: 3.4, haze: 0.38,
      displacement: 0.165, frequency: 17, detail: 0.74,
      ...palette("Sunset"), exposure: 1.35, grain: 0, speed: 0.14, seed: 28,
    },
    "Honeycomb": {
      sourceX: 1.13, sourceY: 0.75, angle: -158, width: 0.48, spread: 0.24,
      rays: 5, variation: 0.73, falloff: 2.5, haze: 0.31,
      displacement: 0.125, frequency: 12, detail: 0.68,
      ...palette("Gold Leaf"), exposure: 1.29, grain: 0, speed: 0.1, seed: 8,
    },
    "Canopy": {
      sourceX: 0.71, sourceY: 1.08, angle: -111, width: 0.21, spread: 1.16,
      rays: 13, variation: 0.85, falloff: 3.1, haze: 0.43,
      displacement: 0.115, frequency: 18, detail: 0.72,
      ...palette("Aurora"), exposure: 1.24, grain: 0, speed: 0.19, seed: 3,
    },
    "Blue Shift": {
      sourceX: 0.14, sourceY: -0.14, angle: 62, width: 0.49, spread: 0.12,
      rays: 3, variation: 0.9, falloff: 2.85, haze: 0.36,
      displacement: 0.12, frequency: 11, detail: 0.67,
      ...palette("Cherenkov"), exposure: 1.25, grain: 0, speed: 0.12, seed: 7,
    },
  },
};
