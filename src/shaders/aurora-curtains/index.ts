import { colorGLSL } from "../lib/color.glsl";
import { noiseGLSL } from "../lib/noise.glsl";
import type { ShaderDef } from "../types";

const bufferFragment = /* glsl */ `
uniform vec2 uResolution;
uniform float uTime;
uniform float u_angle;
uniform float u_center;
uniform float u_reach;
uniform float u_spacing;
uniform float u_bend;
uniform float u_fade;
uniform float u_depth;
uniform float u_displacement;
uniform float u_frequency;
uniform float u_detail;
uniform float u_seed;
uniform float u_speed;

${noiseGLSL}

// x runs across the sheets. y increases from the source towards the hem.
vec2 flow(vec2 uv) {
  float a = radians(u_angle);
  vec2 dir = vec2(cos(a), sin(a));
  vec2 size = vec2(uResolution.x / uResolution.y, 1.0);
  vec2 pos = (uv - 0.5) * size;
  vec2 across = vec2(-dir.y, dir.x);
  // Keep at least one fold in view on portrait exports.
  float width = min(1.0, dot(abs(across), size));
  return vec2(dot(pos, across) / width - u_center,
              dot(pos, dir) / dot(abs(dir), size) + 0.5);
}

// Keep the octave axes aligned so the fine structure runs down each fold.
float streaks(vec2 q, float t) {
  vec2 p = q * vec2(1.0, 0.12) * u_frequency;
  float footprint = length(vec2(dFdx(p.x), dFdy(p.x)));
  float sum = 0.0;
  float gain = 1.0;
  for (int i = 0; i < 5; i++) {
    // Fade out wavelengths shorter than three buffer pixels on small previews.
    float resolved = 1.0 - smoothstep(0.33, 0.66, footprint);
    sum += gain * resolved * gnoise(p + vec2(u_seed, -0.23 * t));
    gain *= u_detail;
    footprint *= 2.13;
    p = p * 2.13 + vec2(5.3, 9.7);
  }
  return sum;
}

// The compressed side of a fold catches the light. The broad upper glow
// and narrow rim follow the same displaced hem at each depth.
float sheet(vec2 q, float t, float layer) {
  float seed = u_seed * 1.27 + layer * 9.7;
  float x = q.x / u_spacing + layer * 0.41;
  float y = q.y - u_reach + layer * 0.17;
  float bow = gnoise(vec2(x * 0.9 + seed, y * 0.94 - t * 0.1));
  float s = x + u_bend * (0.15 * bow + 0.13 * sin(y * 5.1 + seed + t * 0.3));
  float phase = s * 6.2831853 + seed + t * 0.16;
  float a = phase + 0.62 * sin(phase + 0.38);
  float fold = 0.5 + 0.5 * cos(a - 0.8);
  float hem = 0.145 * sin(a) + 0.35 * gnoise(vec2(s * 0.96, seed + t * 0.11));
  float h = (y - hem) / u_fade;
  float falloff = exp2(-h * h * (h < 0.0 ? 3.4 : 40.0));
  float edge = exp2(-90.0 * h * h);
  return (0.14 + 0.47 * fold * (0.55 + 0.45 * fold)) * falloff + (0.05 + 0.34 * fold) * edge;
}

void main() {
  vec2 q = flow(gl_FragCoord.xy / uResolution);
  float t = uTime * u_speed;
  q.y -= u_displacement * streaks(q, t);
  float value = sheet(q, t, 0.0)
              + u_depth * (0.59 * sheet(q, t, 1.0) + 0.32 * sheet(q, t, 2.0));
  value *= mix(0.35, 1.0, exp2(-2.2 * q.x * q.x));
  gl_FragColor = vec4(value, 0.0, 0.0, 1.0);
}
`;

const fragment = /* glsl */ `
uniform vec2 uResolution;
uniform sampler2D uBuffer;
uniform float u_exposure;
uniform float u_grain;
uniform float u_seed;
uniform float u_space;
uniform float u_pos1;
uniform float u_pos2;
uniform float u_pos3;
uniform vec3 u_color0;
uniform vec3 u_color1;
uniform vec3 u_color2;
uniform vec3 u_color3;
uniform vec3 u_color4;

${noiseGLSL}
${colorGLSL}

void main() {
  float field = texture2D(uBuffer, gl_FragCoord.xy / uResolution).r;
  float v = max(0.0, field * u_exposure - 0.065);
  // Compress overlapping highlights without clipping them to a solid patch.
  if (v > 0.8) v = 1.0 - 0.2 * exp(-5.0 * (v - 0.8));
  vec3 col = rampOk5(v, u_color0, u_color1, u_color2, u_color3, u_color4,
                     vec3(u_pos1, u_pos2, u_pos3), int(u_space));
  vec3 dithered = ditherGrain(col, gl_FragCoord.xy, u_seed, u_grain * smoothstep(0.0, 0.3, v));
  gl_FragColor = vec4(clamp(mix(col, dithered, smoothstep(0.0, 0.05, v)), 0.0, 1.0), 1.0);
}
`;

export const auroraCurtains: ShaderDef = {
  id: "aurora-curtains",
  name: "Aurora Curtains",
  fragment,
  buffer: { fragment: bufferFragment, scale: 0.5, maxPreviewSize: 1440 },
  params: [
    { type: "float", key: "angle", label: "Direction (°)", min: 0, max: 360, step: 1, folder: "Shape" },
    { type: "float", key: "center", label: "Center", min: -1, max: 1, step: 0.01, folder: "Shape" },
    { type: "float", key: "reach", label: "Reach", min: 0, max: 1, step: 0.01, folder: "Shape" },
    { type: "float", key: "spacing", label: "Fold spacing", min: 0.25, max: 1.5, step: 0.01, folder: "Shape" },
    { type: "float", key: "bend", label: "Bend", min: 0, max: 2, step: 0.01, folder: "Shape" },
    { type: "float", key: "fade", label: "Hem softness", min: 0.3, max: 2, step: 0.01, folder: "Shape" },
    { type: "float", key: "depth", label: "Backlight", min: 0, max: 1.5, step: 0.01, folder: "Shape" },
    { type: "float", key: "displacement", label: "Length", min: 0, max: 0.25, step: 0.005, folder: "Streaks" },
    { type: "float", key: "frequency", label: "Frequency", min: 3, max: 16, step: 0.5, folder: "Streaks" },
    { type: "float", key: "detail", label: "Fine detail", min: 0, max: 0.85, step: 0.01, folder: "Streaks" },
    { type: "color", key: "color0", label: "Shadow", folder: "Colors" },
    { type: "color", key: "color1", label: "Stop 1", folder: "Colors" },
    { type: "float", key: "pos1", label: "Position 1", min: 0.05, max: 0.35, step: 0.01, folder: "Colors" },
    { type: "color", key: "color2", label: "Stop 2", folder: "Colors" },
    { type: "float", key: "pos2", label: "Position 2", min: 0.36, max: 0.69, step: 0.01, folder: "Colors" },
    { type: "color", key: "color3", label: "Stop 3", folder: "Colors" },
    { type: "float", key: "pos3", label: "Position 3", min: 0.7, max: 0.95, step: 0.01, folder: "Colors" },
    { type: "color", key: "color4", label: "Core", folder: "Colors" },
    { type: "float", key: "space", label: "Space", min: 0, max: 3, step: 1, folder: "Colors" },
    { type: "float", key: "exposure", label: "Exposure", min: 0, max: 2, step: 0.01, folder: "Finish" },
    { type: "float", key: "grain", label: "Grain", min: 0, max: 0.04, step: 0.001, folder: "Finish" },
    { type: "float", key: "speed", label: "Speed", min: 0, max: 1, step: 0.01, folder: "Finish" },
    { type: "float", key: "seed", label: "Seed", min: 0, max: 100, step: 0.01, folder: "Finish" },
  ],
  presets: {
    "Polar Night": {
      angle: 270, center: 0.21, reach: 0.46, spacing: 0.73, bend: 1, fade: 1, depth: 0.82,
      displacement: 0.055, frequency: 9, detail: 0.7,
      color0: "#000000", color1: "#001240", color2: "#006b88", color3: "#42e6ad", color4: "#e4fad8",
      pos1: 0.24, pos2: 0.53, pos3: 0.8, space: 2, exposure: 1.06, grain: 0, speed: 0.18, seed: 17,
    },
    "Orchid Rain": {
      angle: 263, center: 0.48, reach: 0.39, spacing: 0.93, bend: 0.87, fade: 1.18, depth: 0.7,
      displacement: 0.055, frequency: 9, detail: 0.68,
      color0: "#000000", color1: "#090b68", color2: "#7927d6", color3: "#fb40ad", color4: "#ffe2ee",
      pos1: 0.25, pos2: 0.55, pos3: 0.83, space: 3, exposure: 1.07, grain: 0, speed: 0.15, seed: 12,
    },
    "Rose Tide": {
      angle: 90, center: -0.15, reach: 0.51, spacing: 0.87, bend: 0.96, fade: 1.14, depth: 0.84,
      displacement: 0.065, frequency: 9, detail: 0.65,
      color0: "#000000", color1: "#5a001d", color2: "#f60a60", color3: "#fb7ca6", color4: "#ffeeeb",
      pos1: 0.25, pos2: 0.54, pos3: 0.82, space: 0, exposure: 1.13, grain: 0, speed: 0.21, seed: 21,
    },
    "Blue Hour": {
      angle: 302, center: -0.31, reach: 0.48, spacing: 0.94, bend: 1.42, fade: 0.92, depth: 0.85,
      displacement: 0.04, frequency: 10, detail: 0.63,
      color0: "#000000", color1: "#090069", color2: "#006edc", color3: "#6cd3fa", color4: "#e7f9ff",
      pos1: 0.23, pos2: 0.52, pos3: 0.78, space: 2, exposure: 1.03, grain: 0, speed: 0.17, seed: 32,
    },
  },
};
