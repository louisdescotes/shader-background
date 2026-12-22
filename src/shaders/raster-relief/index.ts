import { colorGLSL } from "../lib/color.glsl";
import { noiseGLSL } from "../lib/noise.glsl";
import { PALETTES, paletteParams } from "../palettes";
import type { ShaderDef } from "../types";

const grid = /* glsl */ `
uniform vec2 uResolution;
uniform float uTime, u_speed, u_lines, u_perspective, u_mode, u_amp;

// Project both the baseline and its lift through the same quadratic. This
// keeps the search radius in line units even at the compressed far edge.
float projectRow(float z) {
  return z * (1.0 + u_perspective * (1.0 - z));
}
float rowCount(float height) {
  return max(1.0, min(u_lines, floor(height * (1.0 - u_perspective) * 0.25)));
}
`;

const bufferFragment = /* glsl */ `
${noiseGLSL}
${grid}
uniform float u_noiseFloor, u_windowWidth, u_scatter, u_seed;

float bell(float x) { return exp2(-x * x); }

// Two drifting trains of returns. Scatter trades the long, correlated
// mountain silhouettes for short bursts that belong to a single trace.
float pulsar(float x, float y, float n, float t) {
  vec2 rnd = hash22(vec2(n, u_seed + 7.3)) - 0.5;
  float a = y * 7.8 + u_seed * 2.45 + t * 0.13;
  float drift = 0.34 * sin(a) + 0.11 * sin(1.8 * a + 1.4);
  float q = x - drift;
  float r = x + 0.6 * drift + 0.34 * cos(a * 0.56);
  float spine = 0.73 * bell(q * 4.1) + 0.5 * bell(r * 5.2);
  float rough = fbm(vec2(7.5 * x + u_seed, y * 8.0 + t * 0.16));
  float ridges = spine * (0.78 + 0.52 * rough)
               + 0.16 * bell(1.9 * x) * (1.0 + rough);
  float p = q - 0.4 * rnd.x;
  float s = r - 0.51 * rnd.y;
  float pulses = (0.62 + 0.55 * rnd.y) * bell(p * (8.0 + 5.0 * rnd.x))
               + (0.4 - 0.42 * rnd.x) * bell(s * 10.0)
               + 0.28 * bell((p - 0.17) * 16.0);
  float crackle = fbm(vec2(22.0 * x + t * 0.22, n + u_seed));
  return mix(ridges, 0.18 * ridges + pulses * (0.91 + 0.65 * crackle), u_scatter);
}

// A rippled annulus for the scan processor.
float spindle(vec2 p, float t) {
  float a = atan(p.y, p.x + 0.00001);
  float r = length(p);
  float phase = u_seed + 0.16 * t;
  float bend = sin(3.0 * a + phase + 1.9 * r);
  float d = r - 0.52 - 0.13 * bend - 0.056 * cos(2.0 * a - phase);
  float wave = cos(39.0 * d + 2.0 * sin(a * 4.0 - phase) - t * 0.7);
  return bell(d * 4.9) * (0.69 + 0.29 * wave) * smoothstep(0.06, 0.29, r);
}

// Nautilus cross-section for the engraver: a logarithmic spiral growing
// threefold per turn, each whorl a rounded tube cut by curved septa. The
// last half-turn is the open body chamber.
float nautilus(vec2 q, float t) {
  const float K = 0.17485;            // ln(3) / 2pi
  const float TAU = 6.2831853;
  const float END = 15.4;             // unwrapped angle of the aperture
  float r = length(q);
  float theta = atan(q.y, q.x + 0.00001) - u_seed - 0.03 * t;
  float u = log(max(r, 1e-4)) / K + END;      // outer wall reaches r = 1 at END
  float s = (u - theta) / TAU;
  float n = floor(s);
  float across = s - n;                       // 0 inner wall, 1 outer wall
  float phi = theta + TAU * (n + 1.0);        // unwrapped angle of the outer wall
  // Taper the aperture lip so the last whorl ends in a clean curve.
  float lip = 1.0 - smoothstep(END - 0.35, END + 0.02, phi + 0.5 * across * across);
  float tube = pow(max(4.0 * across * (1.0 - across), 0.0), 0.7);
  // Raking light from the upper left across each tube.
  float light = 0.4 + 0.6 * smoothstep(-1.0, 0.9, cos(atan(q.y, q.x) - 2.2));
  float sept = fract((phi - 1.05 * across * across) / 0.52);
  float wall = smoothstep(0.0, 0.11, sept) * smoothstep(1.0, 0.89, sept);
  wall = mix(wall, 1.0, smoothstep(END - 2.6, END - 2.3, phi)); // body chamber
  float stripe = smoothstep(0.45, 0.75, sin(phi * 5.5 + 4.0 * across) * 0.5 + 0.5)
               * smoothstep(0.35, 1.0, across) * smoothstep(END - 6.5, END - 1.5, phi);
  float h = tube * light * (0.3 + 0.7 * wall) * (1.0 - 0.6 * stripe);
  return h * lip * smoothstep(0.03, 0.12, r);
}

void main() {
  // Pack the field by base row. One texel row per moving trace keeps the
  // hash stable even when the baseline passes between two screen pixels.
  float k = floor(gl_FragCoord.y);
  float count = rowCount(2.0 * uResolution.y);
  if (k > count) { gl_FragColor = vec4(0.0); return; }
  float scroll = uTime * u_speed;
  float n = k + floor(scroll);
  float z = (k - fract(scroll)) / count;
  float base = projectRow(z);
  float x = (2.0 * gl_FragCoord.x / uResolution.x - 1.0) / u_windowWidth;
  float signal = 0.0;
  if (abs(x) < 1.0) {
    if (u_mode < 0.5) {
      signal = pulsar(x, n / count, n, scroll);
    } else if (u_mode < 1.5) {
      float center = 0.5 - 0.37 * u_amp / count;
      vec2 p = vec2(x, (base - center) * 2.35);
      signal = spindle(p, scroll);
    }
    signal *= (1.0 - smoothstep(0.72, 1.0, abs(x)))
            * smoothstep(0.03, 0.24, base) * (1.0 - smoothstep(0.66, 0.95, base));
  }
  if (u_mode > 1.5) {
    // Isotropic frame: the shell keeps its proportions in any orientation.
    vec2 px = vec2(gl_FragCoord.x - 0.5 * uResolution.x,
                   (base - 0.5 + 0.3 * u_amp / count) * uResolution.y);
    vec2 q = px / (0.5 * min(uResolution.x, uResolution.y) * u_windowWidth * 1.45);
    signal = nautilus(q - vec2(-0.1, -0.06), scroll);
  }
  // Keep the receiver noise resolved on narrow screens and at small windows.
  float rate = min(65.0, uResolution.x * u_windowWidth * 0.19);
  float hiss = gnoise(vec2(x * rate + u_seed, n * 1.7 + 0.13 * scroll));
  signal += u_noiseFloor * (0.48 + 0.5 * hiss);
  // A hard clip turns overlapping returns into flat mesas.
  if (signal > 0.68) signal = 1.0 - 0.32 * exp(-(signal - 0.68) / 0.32);
  gl_FragColor = vec4(max(signal, 0.0), 0.0, 0.0, 1.0);
}
`;

const fragment = /* glsl */ `
${noiseGLSL}
${colorGLSL}
${grid}
uniform sampler2D uBuffer;
uniform float u_stroke, u_inset, u_exposure, u_fillTone;
uniform vec3 u_color0, u_color1, u_color2, u_color3, u_color4;
uniform float u_pos1, u_pos2, u_pos3, u_space;

vec3 ink(float value) {
  return rampOk5(value, u_color0, u_color1, u_color2, u_color3, u_color4,
                 vec3(u_pos1, u_pos2, u_pos3), int(u_space));
}

float coverage(float d, float width) {
  return clamp(0.5 + 0.5 * width - abs(d), 0.0, min(width, 1.0));
}

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  float h = uResolution.y;
  vec2 texSize = vec2(textureSize(uBuffer, 0));
  float count = rowCount(2.0 * texSize.y);
  float offset = fract(uTime * u_speed);
  float edge = min(uv.x, 1.0 - uv.x);
  float mask = clamp((edge - u_inset) * uResolution.x + 0.5, 0.0, 1.0);
  if (mask == 0.0) { gl_FragColor = vec4(u_color0, 1.0); return; }

  // Inverse projection, rationalized to include perspective = 0.
  float b = 1.0 + u_perspective;
  float row = count * 2.0 * uv.y / (b + sqrt(b*b - 4.0*u_perspective*uv.y)) + offset;
  vec2 texel = 1.0 / texSize;
  bool engraving = u_mode > 1.5;
  bool additive = !engraving && u_mode > 0.5;
  // The engraver lifts its lines only slightly; width carries most of the tone.
  float reach = engraving ? 0.3 * u_amp : u_amp;
  float first = max(0.0, floor(row - reach));
  float last = min(count, ceil(row));
  // The OKLab ramp is the expensive part, so strokes and fills only gather
  // weights and ramp positions here; each is coloured once after the loop.
  // Neighbouring traces sit close on the ramp, so mixing positions instead of
  // colours changes nothing visible.
  float inkW = 0.0, inkV = 0.0, paperW = 0.0, paperV = 0.0;
  float remaining = 1.0;
  for (int i = 0; i < 16; ++i) {
    float k = first + float(i);
    if (k > last) break;
    float z = (k - offset) / count;
    float base = projectRow(z);
    float fade = smoothstep(0.0, 2.0 / count, min(base, 1.0 - base) - u_inset);
    if (fade == 0.0) continue;
    vec2 sampleAt = vec2(uv.x, (k + 0.5) * texel.y);
    float f = textureLod(uBuffer, sampleAt, 0.0).r;
    float raised = z + reach * f / count;
    float dy = gl_FragCoord.y - h * projectRow(raised);
    float width = u_stroke;
    if (engraving) {
      // Swell up to 62% of the line pitch so a gap always survives.
      float spacing = (b - 2.0 * u_perspective * z) * h / count;
      width = max(u_stroke, min(0.62 * spacing, u_stroke + 0.62 * spacing * f));
    }
    // Slope is capped at 10, so beyond 10.05 half-widths no stroke can reach
    // this pixel and the two extra reads are skipped (most of the sky).
    if (abs(dy) < 10.05 * (0.5 + 0.5 * width)) {
      // Central difference across two buffer texels, in output pixels.
      vec2 dx = vec2(texel.x, 0.0);
      float right = textureLod(uBuffer, sampleAt + dx, 0.0).r;
      float left = textureLod(uBuffer, sampleAt - dx, 0.0).r;
      float slope = min(10.0, abs(right - left) * (b - 2.0 * u_perspective * raised)
                  * reach * h / (2.0 * count * texel.x * uResolution.x));
      dy *= inversesqrt(1.0 + slope * slope);
    }
    float alpha = coverage(dy, width);
    if (additive) {
      float w = alpha * fade;
      inkW += w;
      inkV += w * (0.31 + 0.69 * sqrt(f));
    } else if (alpha > 0.0 || dy < 0.0) {
      float tint = engraving ? 0.5 + 0.45 * sqrt(f) : 0.62 + 0.25 * base + 0.26 * f;
      // Above the curve only the stroke covers the next trace. Below it
      // the entire strip occludes, except as it scrolls out of the frame.
      float cover = dy < 0.0 ? 1.0 : alpha;
      float w = remaining * fade;
      inkW += w * alpha;
      inkV += w * alpha * tint;
      paperW += w * (cover - alpha);
      paperV += w * (cover - alpha) * (0.08 + 0.28 * base);
      remaining *= 1.0 - cover * fade;
      if (remaining <= 0.0) break;
    }
  }
  // Beyond the first and last traces nothing occludes: extend the depth tint
  // to the frame instead of leaving strips of bare stop 0.
  if (!additive && u_fillTone > 0.0 && remaining > 0.0) {
    float inside = remaining * clamp((min(uv.y, 1.0 - uv.y) - u_inset) * h + 0.5, 0.0, 1.0);
    paperW += inside;
    paperV += inside * (0.08 + 0.28 * uv.y);
  }
  vec3 col = u_color0;
  if (inkW > 0.0) col += inkW * (ink(inkV / inkW) - u_color0);
  if (u_fillTone > 0.0 && paperW > 0.0)
    col += paperW * (ink(u_fillTone * paperV / paperW) - u_color0);
  gl_FragColor = vec4(clamp(u_color0 + (col - u_color0) * mask * u_exposure, 0.0, 1.0), 1.0);
}
`;

function palette(name: string) {
  const { colors, pos, space } = PALETTES.find((entry) => entry.name === name)!;
  const [color0, color1, color2, color3, color4] = colors;
  const [pos1, pos2, pos3] = pos;
  return { color0, color1, color2, color3, color4, pos1, pos2, pos3, space };
}

export const rasterRelief: ShaderDef = {
  id: "raster-relief",
  name: "Raster Relief",
  fragment,
  buffer: { fragment: bufferFragment, scale: 0.5 },
  params: [
    { type: "float", key: "mode", label: "0 Pulsar · 1 Rutt-Etra · 2 Engraving", min: 0, max: 2, step: 1, folder: "Mode" },
    { type: "float", key: "lines", label: "Lines per height", min: 40, max: 140, step: 1, folder: "Lines" },
    { type: "float", key: "stroke", label: "Stroke (px)", min: 0.7, max: 2.2, step: 0.05, folder: "Lines" },
    { type: "float", key: "perspective", label: "Perspective", min: 0, max: 0.5, step: 0.01, folder: "Lines" },
    { type: "float", key: "inset", label: "Frame inset", min: 0, max: 0.18, step: 0.01, folder: "Lines" },
    { type: "float", key: "amp", label: "Amplitude (lines)", min: 2, max: 14, step: 0.1, folder: "Signal" },
    { type: "float", key: "noiseFloor", label: "Noise floor", min: 0, max: 0.15, step: 0.001, folder: "Signal" },
    { type: "float", key: "windowWidth", label: "Window width", min: 0.3, max: 0.9, step: 0.01, folder: "Signal" },
    { type: "float", key: "scatter", label: "Pulse scatter", min: 0, max: 1, step: 0.01, folder: "Signal" },
    ...paletteParams,
    { type: "float", key: "fillTone", label: "Depth tint", min: 0, max: 1, step: 0.01, folder: "Colors" },
    { type: "float", key: "exposure", label: "Exposure", min: 0.5, max: 1.5, step: 0.01, folder: "Finish" },
    { type: "float", key: "speed", label: "Scroll (lines/s)", min: 0, max: 5, step: 0.01, folder: "Finish" },
    { type: "float", key: "seed", label: "Seed", min: 0, max: 100, step: 0.01, folder: "Finish" },
  ],
  presets: {
    "Radio Silence": {
      ...palette("Champagne"),
      mode: 0, lines: 96, stroke: 1.8, perspective: 0.06, inset: 0.11,
      amp: 10.2, noiseFloor: 0.045, windowWidth: 0.66, scatter: 0.92,
      fillTone: 0, exposure: 1.12, speed: 0.7, seed: 1.2,
    },
    "Fault Range": {
      ...palette("Sunset"),
      mode: 0, lines: 62, stroke: 2.1, perspective: 0.42, inset: 0,
      amp: 13.6, noiseFloor: 0.004, windowWidth: 0.9, scatter: 0.04,
      fillTone: 0.68, exposure: 1.03, speed: 1.1, seed: 7,
    },
    "Phase Loop": {
      ...palette("Electric Cyan"),
      mode: 1, lines: 112, stroke: 1.85, perspective: 0.09, inset: 0,
      amp: 12.5, noiseFloor: 0, windowWidth: 0.76, scatter: 0,
      fillTone: 0, exposure: 1.15, speed: 1.6, seed: 2.4,
    },
    "Nautilus": {
      ...palette("Toxic Lime"),
      mode: 2, lines: 96, stroke: 0.9, perspective: 0, inset: 0.06,
      amp: 8, noiseFloor: 0, windowWidth: 0.66, scatter: 0,
      fillTone: 0, exposure: 1, speed: 0.5, seed: 5.1,
    },
  },
};
