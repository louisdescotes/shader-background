import { colorGLSL } from "../lib/color.glsl";
import { noiseGLSL } from "../lib/noise.glsl";
import { PALETTES, paletteParams } from "../palettes";
import type { ShaderDef } from "../types";

const coordinates = /* glsl */ `
uniform vec2 uResolution;
uniform float u_mode, u_tilt, u_compression, u_seed;

vec2 positionOnSheet() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uResolution) / uResolution.y;
  float a = radians(u_tilt);
  return mat2(cos(a), -sin(a), sin(a), cos(a)) * p;
}

// The derivative of the sine integral varies from 1-c to 1+c.
// Its ratio is exactly the requested compression, with no row reversals.
float compression() {
  return (u_compression - 1.0) / (u_compression + 1.0);
}

float currentRow(vec2 p) {
  float bend = 1.6 * sin(5.0 * p.x + u_seed);
  return p.y + compression() * sin(11.0 * p.y + bend + u_seed) / 11.0;
}
`;

// Store only the bounded displacement, in periods. A half-float absolute
// stripe index would lose subpixel precision at the outside of the frame.
const bufferFragment = /* glsl */ `
${coordinates}
void main() {
  vec2 p = positionOnSheet();
  float wave;
  if (u_mode < 0.5) {
    float x = 5.0 * p.x + u_seed;
    float phase = 25.0 * p.x + 2.4 * sin(x) + 1.4 * sin(5.0 * currentRow(p) + u_seed);
    wave = (0.65 + 0.35 * cos(x)) * sin(phase);
  } else if (u_mode < 1.5) {
    wave = sin(5.0 * p.x + u_seed);
  } else {
    wave = 0.55 * sin(6.0 * p.x + 1.5 * sin(2.6 * p.y + u_seed) + u_seed)
         + 0.45 * cos(6.5 * p.y - 2.0 * p.x + u_seed);
  }
  gl_FragColor = vec4(wave, 0.0, 0.0, 1.0);
}
`;

const fragment = /* glsl */ `
${noiseGLSL}
${colorGLSL}
${coordinates}
uniform sampler2D uBuffer;
uniform float uTime, u_speed, u_exposure;
uniform float u_stripes, u_warp, u_duty, u_pairs;
uniform float u_bulge, u_radius, u_angle, u_ratio;
uniform vec3 u_color0, u_color1, u_color2, u_color3, u_color4;
uniform float u_pos1, u_pos2, u_pos3, u_space;

vec3 ink(float v) {
  return rampOk5(v, u_color0, u_color1, u_color2, u_color3, u_color4,
                 vec3(u_pos1, u_pos2, u_pos3), int(u_space));
}

// Differentiate before wrapping, so the AA footprint stays one pixel
// even across a period boundary or a change of stripe parity.
float grating(float phase, float duty) {
  float pixel = clamp(fwidth(phase), 1e-6, min(duty, 1.0 - duty));
  float d = abs(fract(phase) - 0.5) - 0.5 * duty;
  return clamp(0.5 - d / pixel, 0.0, 1.0);
}

void main() {
  vec2 p = positionOnSheet();
  float wave = texture2D(uBuffer, gl_FragCoord.xy / uResolution).r;
  float t = uTime * u_speed;
  float drift = 0.18 * sin(t) + fract(u_seed * 0.618034);
  float n = u_stripes;
  float c = compression();
  float a = u_warp;
  float coverage;
  vec3 paper = ink(0.0);
  vec3 pigment = ink(u_exposure);

  // Limit density once for the whole sheet. A local clamp would splice
  // adjacent lines together at the tightest part of each bend.
  if (u_mode < 0.5) {
    float row = currentRow(p);
    // Upper bounds for |d phase / dx| and |d phase / dy|, including the row bend.
    vec2 slope = (n + 7.0 * a) * vec2(0.73 * c, 1.0 + c) + vec2(39.0 * a, 0.0);
    float scale = min(1.0, uResolution.y / (8.0 * length(slope)));
    float phase = scale * (n * row + a * wave) + drift;
    float pair = 2.0 * mod(floor(phase), 2.0) - 1.0;
    float swell = sin(9.0 * p.x + 8.0 * row + u_seed);
    float duty = u_duty + pair * u_pairs * swell * (0.32 - abs(u_duty - 0.5));
    coverage = grating(phase, duty);
  } else if (u_mode < 1.5) {
    // Squaring the lens falloff matches the slope of the flat grid at
    // the rim. The maximum radial stretch is 1 + 0.8 * bulge.
    float radius = u_radius * min(1.0, uResolution.x / uResolution.y);
    float lens = max(0.0, 1.0 - dot(p, p) / (radius * radius));
    vec2 q = p * (1.0 - u_bulge * lens * lens);
    q.x += c * sin(6.2831853 * q.x + u_seed) / 6.2831853;
    float slope = 0.5 * n * (1.0 + c) * (1.0 + 0.8 * u_bulge) + 5.0 * a;
    float scale = min(1.0, uResolution.y / (8.0 * slope));
    vec2 phase = scale * (0.5 * n * q + vec2(0.0, a * wave)) + vec2(drift, 0.25);
    float x = grating(phase.x, u_duty);
    float y = grating(phase.y, u_duty);
    coverage = x + y - 2.0 * x * y;
  } else {
    float angle = radians(u_angle + 0.08 * sin(t * 0.7));
    float slope = n * max(1.0, u_ratio) * (1.0 + c) + 8.0 * a;
    float scale = min(1.0, uResolution.y / (4.0 * slope));
    p.y += c * sin(6.2831853 * p.y + u_seed) / 6.2831853;
    float other = dot(p, vec2(sin(angle), cos(angle)));
    float first = grating(scale * n * p.y + drift, u_duty);
    float second = grating(scale * (n * u_ratio * other + a * wave) - drift, u_duty);
    float both = first * second;
    float one = first + second - 2.0 * both;
    // Mix coverage of discrete inks only. Sampling the ramp at an AA
    // edge would draw coloured hairlines along black and white stripes.
    vec3 col = paper * (1.0 - first) * (1.0 - second) + ink(0.5 * u_exposure) * one + pigment * both;
    gl_FragColor = vec4(col, 1.0);
    return;
  }
  gl_FragColor = vec4(mix(paper, pigment, coverage), 1.0);
}
`;

function palette(name: string) {
  const { colors, pos, space } = PALETTES.find((entry) => entry.name === name)!;
  const [color0, color1, color2, color3, color4] = colors;
  const [pos1, pos2, pos3] = pos;
  return { color0, color1, color2, color3, color4, pos1, pos2, pos3, space };
}

export const kineticGrating: ShaderDef = {
  id: "kinetic-grating",
  name: "Kinetic Grating",
  fragment,
  buffer: { fragment: bufferFragment, scale: 0.5 },
  params: [
    { type: "float", key: "mode", label: "0 Current · 1 Vega · 2 Moiré", min: 0, max: 2, step: 1, folder: "Shape" },
    { type: "float", key: "tilt", label: "Tilt (°)", min: -90, max: 90, step: 1, folder: "Shape" },
    { type: "float", key: "compression", label: "Compression", min: 1, max: 6, step: 0.05, folder: "Shape" },
    { type: "float", key: "bulge", label: "Vega bulge", min: 0, max: 0.6, step: 0.01, folder: "Shape" },
    { type: "float", key: "radius", label: "Vega radius", min: 0.2, max: 0.7, step: 0.01, folder: "Shape" },
    { type: "float", key: "stripes", label: "Stripes / height", min: 30, max: 140, step: 1, folder: "Stripes" },
    { type: "float", key: "warp", label: "Warp (periods)", min: 0, max: 1.5, step: 0.01, folder: "Stripes" },
    { type: "float", key: "duty", label: "Duty cycle", min: 0.3, max: 0.7, step: 0.01, folder: "Stripes" },
    { type: "float", key: "pairs", label: "Current pairs", min: 0, max: 1, step: 0.01, folder: "Stripes" },
    { type: "float", key: "angle", label: "Moiré angle (°)", min: 0.3, max: 6, step: 0.1, folder: "Stripes" },
    { type: "float", key: "ratio", label: "Moiré ratio", min: 0.95, max: 1.05, step: 0.001, folder: "Stripes" },
    ...paletteParams,
    { type: "float", key: "exposure", label: "Exposure", min: 0.65, max: 1, step: 0.01, folder: "Finish" },
    { type: "float", key: "speed", label: "Speed", min: 0, max: 1, step: 0.01, folder: "Finish" },
    { type: "float", key: "seed", label: "Seed", min: 0, max: 100, step: 0.01, folder: "Finish" },
  ],
  presets: {
    "Undertow": {
      ...palette("Buttercream"),
      mode: 0, tilt: 77, compression: 5.8, bulge: 0.6, radius: 0.48,
      stripes: 51, warp: 1.5, duty: 0.5, pairs: 0, angle: 1.5, ratio: 1.02,
      exposure: 1, speed: 0.27, seed: 5.9,
    },
    "Counterpoint": {
      ...palette("Firefly"),
      mode: 0, tilt: -19, compression: 2.1, bulge: 0.6, radius: 0.48,
      stripes: 38, warp: 0.68, duty: 0.49, pairs: 0.96, angle: 2.2, ratio: 0.97,
      exposure: 1, speed: 0.2, seed: 5.8,
    },
    "Vega": {
      ...palette("Lantern"),
      mode: 1, tilt: 9, compression: 1.55, bulge: 0.6, radius: 0.49,
      stripes: 34, warp: 0, duty: 0.5, pairs: 0, angle: 1.2, ratio: 1.01,
      exposure: 1, speed: 0.15, seed: 3.1,
    },
    "Interference": {
      ...palette("Electric Cyan"),
      mode: 2, tilt: 27, compression: 1.45, bulge: 0.6, radius: 0.48,
      stripes: 84, warp: 1.35, duty: 0.48, pairs: 0, angle: 1.1, ratio: 1.019,
      exposure: 1, speed: 0.16, seed: 4.2,
    },
  },
};
