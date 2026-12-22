import { colorGLSL } from "../lib/color.glsl";
import { noiseGLSL } from "../lib/noise.glsl";
import type { ShaderDef } from "../types";

// One R16F target, split vertically. The displacement map needs far fewer
// samples along the wind than across it. Reserve the rest for the landscape.
const common = /* glsl */ `
uniform vec2 uResolution;
uniform float uTime;
uniform float u_seed;
uniform float u_speed;
uniform float u_tilt;
uniform float u_length;

const float split = 0.75;
${noiseGLSL}

vec2 wind() {
  float a = radians(u_tilt);
  return vec2(cos(a), sin(a));
}

// Projection of the viewport onto the wind and its normal.
vec2 windSize(vec2 size, vec2 dir) {
  return vec2(dot(size, abs(dir)), dot(size, abs(dir.yx)));
}

// Render beyond the viewport so the displaced crests continue off screen.
vec2 fieldSize(vec2 size, vec2 dir) {
  return size + 2.0 * abs(dir) * u_length + 0.015;
}
`;

const bufferFragment = /* glsl */ `
${common}
uniform float u_layers;
uniform float u_horizon;
uniform float u_span;
uniform float u_amplitude;
uniform float u_frequency;
uniform float u_slope;
uniform float u_rimWidth;
uniform float u_rimLight;
uniform float u_depth;
uniform float u_streakFreq;
uniform float u_detail;

float displacement(vec2 q, float t) {
  vec2 p = q * vec2(0.12, 1.0) * u_streakFreq + vec2(u_seed, 7.31);
  float sum = 0.0;
  float weight = 1.0;
  for (int i = 0; i < 5; i++) {
    // Animate the octaves independently without speeding up the fine lines.
    sum += weight * gnoise(p - vec2(t * (0.25 + float(i) * 0.09), 0.0));
    p = 2.09 * p + vec2(13.71, 5.42);
    weight *= u_detail;
  }
  return clamp(sum, -1.0, 1.0);
}

// Composite back to front. A narrow skirt of light above each crest gives
// way to a longer, shaded face that occludes everything behind it.
float dunes(vec2 p, float t) {
  float field = 0.0;
  for (int i = 0; i < 6; i++) {
    float layer = float(i);
    if (layer >= u_layers) break;
    float z = layer / (u_layers - 1.0);
    float phase = layer * 2.31 + u_seed * 1.37;
    // Signed frequency lets the lit face and travel direction flip together.
    float x = p.x * u_frequency * mix(1.25, 0.85, z) - t * (0.12 + 0.26 * z);
    float a = x + phase + 0.38 * sin(x * 1.35 - phase + t * 0.22);
    float wave = 0.78 * sin(a) + 0.31 * sin(1.73 * x - phase * 1.2 + t * 0.19);
    float height = u_horizon - z * u_span + p.x * u_slope
                 + u_amplitude * mix(0.6, 1.0, z) * wave;
    float light = 0.5 + 0.5 * sin(a + 0.95 + 0.42 * sin(phase + t * 0.24));
    float power = mix(0.29, 1.0, light * light) * (1.0 - u_depth * (1.0 - z));
    float width = u_rimWidth * mix(0.58, 1.0, z) * mix(0.48, 1.25, light);
    float d = (height - p.y) / width;
    float r = max(d, -d * 4.5);
    float rim = 0.34 * u_rimLight * exp2(-r * r * 18.0);
    float body = 0.66 * exp2(-r * 1.48);
    float cover = smoothstep(-0.48, 0.0, d);
    field = field * (1.0 - cover) + power * (rim + body);
  }
  // Cut the exponential tail before the palette to leave true black sky.
  return max(0.0, (field - 0.026) * 1.03);
}

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  vec2 size = vec2(uResolution.x / uResolution.y, 1.0);
  vec2 dir = wind();
  float t = uTime * u_speed;
  float value;
  if (uv.x < split) {
    vec2 p = (vec2(uv.x / split, uv.y) - 0.5) * fieldSize(size, dir);
    value = dunes(p + vec2(0.0, 0.5), t);
  } else {
    vec2 q = vec2((uv.x - split) / (1.0 - split), uv.y) - 0.5;
    value = displacement(q * windSize(size, dir), t);
  }
  gl_FragColor = vec4(value, 0.0, 0.0, 1.0);
}
`;

const fragment = /* glsl */ `
${common}
${colorGLSL}
uniform sampler2D uBuffer;
uniform vec3 u_color0, u_color1, u_color2, u_color3, u_color4;
uniform float u_pos1, u_pos2, u_pos3;
uniform float u_space;
uniform float u_exposure;
uniform float u_grain;

void main() {
  vec2 size = vec2(uResolution.x / uResolution.y, 1.0);
  vec2 p = (gl_FragCoord.xy / uResolution - 0.5) * size;
  vec2 dir = wind();
  vec2 q = vec2(dot(p, dir), dot(p, vec2(-dir.y, dir.x)));
  vec2 uv = q / windSize(size, dir) + 0.5;
  // Keep the linear filter footprint within each region, even at low preview quality.
  float texel = 1.0 / float(textureSize(uBuffer, 0).x);
  uv.x = max(mix(split, 1.0, uv.x), split + texel);
  float offset = texture2D(uBuffer, uv).r;
  vec2 sampleUV = (p + offset * u_length * dir) / fieldSize(size, dir) + 0.5;
  sampleUV.x = min(sampleUV.x * split, split - texel);
  float v = texture2D(uBuffer, sampleUV).r * u_exposure;
  vec3 col = rampOk5(v, u_color0, u_color1, u_color2, u_color3, u_color4,
                     vec3(u_pos1, u_pos2, u_pos3), int(u_space));
  float grain = u_grain * smoothstep(0.0, 0.3, v);
  vec3 finish = ditherGrain(col, gl_FragCoord.xy, u_seed, grain);
  gl_FragColor = vec4(mix(col, finish, smoothstep(0.0, 0.015, v)), 1.0);
}
`;

export const silkDunes: ShaderDef = {
  id: "silk-dunes",
  name: "Silk Dunes",
  fragment,
  buffer: { fragment: bufferFragment, scale: 0.5, maxPreviewSize: 1440 },
  params: [
    { type: "float", key: "layers", label: "Layers", min: 3, max: 6, step: 1, folder: "Shape" },
    { type: "float", key: "horizon", label: "Horizon height", min: 0.2, max: 1, step: 0.01, folder: "Shape" },
    { type: "float", key: "span", label: "Layer spread", min: 0.05, max: 0.85, step: 0.01, folder: "Shape" },
    { type: "float", key: "amplitude", label: "Wave height", min: 0, max: 0.45, step: 0.005, folder: "Shape" },
    { type: "float", key: "frequency", label: "Wave frequency", min: -12, max: 12, step: 0.05, folder: "Shape" },
    { type: "float", key: "slope", label: "Slope", min: -0.5, max: 0.5, step: 0.01, folder: "Shape" },
    { type: "float", key: "rimWidth", label: "Rim width", min: 0.02, max: 0.35, step: 0.005, folder: "Shape" },
    { type: "float", key: "rimLight", label: "Rim intensity", min: 0, max: 2, step: 0.01, folder: "Shape" },
    { type: "float", key: "depth", label: "Depth falloff", min: 0, max: 1, step: 0.01, folder: "Shape" },
    { type: "float", key: "tilt", label: "Tilt (°)", min: -90, max: 90, step: 1, folder: "Streaks" },
    { type: "float", key: "length", label: "Displacement", min: 0, max: 0.22, step: 0.005, folder: "Streaks" },
    { type: "float", key: "streakFreq", label: "Frequency", min: 3, max: 20, step: 0.5, folder: "Streaks" },
    { type: "float", key: "detail", label: "Fine detail", min: 0.2, max: 0.85, step: 0.01, folder: "Streaks" },
    { type: "color", key: "color0", label: "Sky", folder: "Colors" },
    { type: "color", key: "color1", label: "Stop 1", folder: "Colors" },
    { type: "color", key: "color2", label: "Stop 2", folder: "Colors" },
    { type: "color", key: "color3", label: "Stop 3", folder: "Colors" },
    { type: "color", key: "color4", label: "Core", folder: "Colors" },
    { type: "float", key: "pos1", label: "Position 1", min: 0.05, max: 0.35, step: 0.01, folder: "Colors" },
    { type: "float", key: "pos2", label: "Position 2", min: 0.36, max: 0.68, step: 0.01, folder: "Colors" },
    { type: "float", key: "pos3", label: "Position 3", min: 0.69, max: 0.98, step: 0.01, folder: "Colors" },
    { type: "float", key: "space", label: "Space (0–3)", min: 0, max: 3, step: 1, folder: "Colors" },
    { type: "float", key: "exposure", label: "Exposure", min: 0, max: 2, step: 0.01, folder: "Finish" },
    { type: "float", key: "grain", label: "Grain", min: 0, max: 0.08, step: 0.001, folder: "Finish" },
    { type: "float", key: "speed", label: "Speed", min: 0, max: 1, step: 0.01, folder: "Finish" },
    { type: "float", key: "seed", label: "Seed", min: 0, max: 100, step: 0.01, folder: "Finish" },
  ],
  presets: {
    Afterglow: {
      layers: 4, horizon: 0.65, span: 0.33, amplitude: 0.18, frequency: 3.8, slope: 0.04,
      rimWidth: 0.175, rimLight: 1.15, depth: 0.55,
      tilt: 0, length: 0.065, streakFreq: 8.5, detail: 0.63,
      color0: "#000000", color1: "#1b0052", color2: "#ab0089", color3: "#fb794a", color4: "#ffe3be",
      pos1: 0.22, pos2: 0.51, pos3: 0.81, space: 3,
      exposure: 1, grain: 0, speed: 0.13, seed: 5,
    },
    "Polar Night": {
      layers: 5, horizon: 0.68, span: 0.44, amplitude: 0.12, frequency: 4.7, slope: -0.19,
      rimWidth: 0.135, rimLight: 1.07, depth: 0.58,
      tilt: -10, length: 0.065, streakFreq: 8.5, detail: 0.62,
      color0: "#000000", color1: "#090069", color2: "#006edc", color3: "#6cd3fa", color4: "#e7f9ff",
      pos1: 0.25, pos2: 0.54, pos3: 0.83, space: 2,
      exposure: 1, grain: 0, speed: 0.09, seed: 11,
    },
    "Fuchsia Veil": {
      layers: 3, horizon: 0.59, span: 0.33, amplitude: 0.215, frequency: -3.65, slope: -0.2,
      rimWidth: 0.175, rimLight: 1.04, depth: 0.49,
      tilt: -9, length: 0.085, streakFreq: 7, detail: 0.68,
      color0: "#000000", color1: "#5a001d", color2: "#f60a60", color3: "#fb7ca6", color4: "#ffeeeb",
      pos1: 0.24, pos2: 0.56, pos3: 0.82, space: 0,
      exposure: 1, grain: 0, speed: 0.16, seed: 2.4,
    },
    "Gilded Sand": {
      layers: 6, horizon: 0.7, span: 0.5, amplitude: 0.125, frequency: 3.35, slope: -0.03,
      rimWidth: 0.12, rimLight: 1.05, depth: 0.54,
      tilt: 0, length: 0.075, streakFreq: 9, detail: 0.63,
      color0: "#000000", color1: "#370600", color2: "#9c5300", color3: "#edb333", color4: "#fcf2cd",
      pos1: 0.21, pos2: 0.49, pos3: 0.8, space: 2,
      exposure: 1, grain: 0, speed: 0.1, seed: 19,
    },
  },
};
