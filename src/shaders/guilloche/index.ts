import { colorGLSL } from "../lib/color.glsl";
import { noiseGLSL } from "../lib/noise.glsl";
import { PALETTES, paletteParams } from "../palettes";
import type { ShaderDef } from "../types";

const plate = /* glsl */ `
uniform vec2 uResolution;
uniform float uTime, u_speed, u_seed;
uniform float u_mode, u_zoom, u_offset, u_angle, u_lobes, u_amplitude, u_copies;

vec2 positionOnPlate() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uResolution) / min(uResolution.x, uResolution.y);
  if (uResolution.y > uResolution.x) p = vec2(p.y, -p.x);
  p.x -= u_offset;
  float a = radians(u_angle);
  return mat2(cos(a), -sin(a), sin(a), cos(a)) * p / u_zoom;
}

float azimuth(vec2 p) {
  return atan(p.y, p.x == 0.0 ? 1e-7 : p.x);
}

float drift() { return u_seed * 1.73 + uTime * u_speed; }
`;

const bufferFragment = /* glsl */ `
${noiseGLSL}
${plate}
uniform float u_swell, u_exposure;

float bell(float x) { return exp2(-x * x); }

float braid(float x, float wave) {
  float a = bell((x - wave) * 2.8);
  float b = bell((x + wave) * 2.8);
  return max(a, b) + 0.14 * max(bell((x - wave) * 0.94), bell((x + wave) * 0.94));
}

// The two ribbons are envelopes of *width*, never intersecting sets of cuts.
float rosette(vec2 p, float t) {
  float r = length(p);
  float a = azimuth(p) * u_lobes;
  float k = a + 0.18 * sin(t) + 0.55 * sin(a + 0.32 * sin(t));
  float petal = cos(k);
  float span = 0.056 + 0.32 * u_amplitude;
  float outer = 0.347 + span * petal + 0.012 * cos(2.0 * a - t);
  float x = (r - 0.255) / 0.115;
  float wings = cos(a + 1.75 * x + 0.24 * sin(t));
  float folds = sin(a - 2.7 * x - 0.5 * sin(t));
  float body = 0.12 + 0.62 * bell(2.4 * (x - 0.69 * wings))
             + 0.22 * bell(5.5 * (x + 0.84 * folds));
  body *= 1.0 - smoothstep(outer - 0.05, outer, r);
  body += 0.8 * bell((r - outer) * 103.0) + 0.44 * bell((r - outer - 0.022) * 185.0);
  float border = braid((r - outer - 0.058) * 53.0, sin(3.0 * a + t));
  body += 0.64 * border + 0.18 * bell((r - outer - 0.058) * 29.0);
  float hub = 0.06 + 0.74 * smoothstep(0.03, 0.055, r) * braid((r - 0.083) * 28.0, sin(a + 0.33 * t));
  hub += 0.86 * bell((r - 0.14) * 144.0) + 0.86 * bell((r - 0.032) * 176.0) + 0.72 * bell(r * 77.0);
  body = mix(hub, body, smoothstep(0.145, 0.154, r));
  // Counter-rotating scallops continue out of the frame.
  float edge = r - 0.62 - 0.066 * cos(a + 3.14 + 0.38 * sin(t));
  float tail = sin(17.0 * edge + 0.6 * cos(2.0 * a - t));
  body += 0.48 * bell(edge * 85.0) + smoothstep(0.0, 0.05, edge)
        * (0.09 + 0.4 * bell(3.0 * tail) + 0.26 * bell(7.0 * (tail - 0.57)));
  return body;
}

// Two turns of one knotted tube. The two branches exchange places at the
// polar seam. Alternate the overpass at each crossing using signed height.
vec2 strand(float r, float a, float phase, float t) {
  float orbit = 0.115 + 0.18 * u_amplitude;
  float radius = 0.316 + orbit * cos(phase);
  float slope = -1.5 * orbit * sin(phase) / radius;
  float d = (r - radius) * inversesqrt(1.0 + slope * slope) / 0.093;
  float z = sqrt(max(0.0, 1.0 - d*d));
  float n = a - atan(slope);
  float light = 0.53 * z + 0.81 * d * cos(n - 2.18);
  float flute = cos(0.5 * u_copies * asin(clamp(d, -1.0, 1.0)) + 6.0 * a + t);
  float cut = 0.36 + 0.51 * light + 0.19 * flute + 0.13 * sin(phase);
  cut += 0.28 * bell((abs(d) - 0.85) * 15.0);
  return vec2(cut, 1.0 - smoothstep(0.955, 1.0, abs(d)));
}

float relief(vec2 p, float t) {
  float r = length(p);
  float a = azimuth(p);
  float phase = 1.5 * a + 0.26 * sin(0.55 * t);
  vec2 top = strand(r, a, phase, t);
  vec2 bottom = strand(r, a, phase + 3.14159265, t);
  if (sin(phase) < 0.0) { vec2 tmp = top; top = bottom; bottom = tmp; }
  float ground = 0.045 + 0.12 * bell((r - 0.38) * 3.5);
  ground += 0.28 * bell(90.0 * (r - 0.594)) + 0.12 * bell(78.0 * (r - 0.615));
  return mix(mix(ground, bottom.x, bottom.y), top.x, top.y);
}

float moon(vec2 p) {
  float r = length(p);
  float z = sqrt(max(0.0, 1.0 - r*r));
  return (1.0 - smoothstep(0.91, 1.0, r))
       * (0.34 + 0.53 * dot(vec3(p, z), vec3(-0.74, 0.53, 0.41)));
}

float crosshatch(vec2 p, float t) {
  float r = length(p);
  float z = sqrt(max(0.0, 0.34 * 0.34 - r*r));
  float latitude = p.y + 0.23 * z;
  float clouds = fbm(vec2(p.x * 2.3 + 0.12 * t, latitude * 18.0 + u_seed));
  float bands = sin(latitude * u_copies * 2.6 + 1.6 * clouds);
  float sun = dot(vec3(p, z), vec3(-0.74, 0.53, 0.41)) / 0.34;
  float planet = 0.14 + 0.71 * smoothstep(-0.37, 0.84, sun)
               + 0.19 * clouds + 0.088 * bands + 0.18 * bell(z * 22.0);
  float ring = length(vec2(p.x, p.y * 3.9));
  float rings = 0.63 + 0.16 * sin(184.0 * ring) + 0.12 * sin(57.0 * ring);
  rings *= 1.0 - 0.93 * bell((ring - 0.539) * 105.0);
  float cover = smoothstep(0.395, 0.416, ring) * (1.0 - smoothstep(0.644, 0.653, ring));
  cover += bell((ring - 0.686) * 122.0) + 0.38 * bell((ring - 0.745) * 160.0);
  float shadow = smoothstep(-0.15, -0.13, latitude) * (1.0 - smoothstep(-0.095, -0.08, latitude));
  planet *= 1.0 - 0.65 * shadow;
  float sky = 0.025 + 0.16 * bell((r - 0.37) * 8.0);
  // Two satellites and an engraved orbital scale in the negative space.
  float a = azimuth(p);
  float ticks = smoothstep(0.62, 0.82, cos(120.0 * a));
  sky += 0.21 * bell(230.0 * (r - 0.494)) + 0.24 * ticks * bell(105.0 * (r - 0.51));
  sky += moon((p - vec2(0.378, 0.322)) / 0.052);
  sky += moon((p - vec2(-0.32, -0.382)) / 0.032);
  float disk = 1.0 - smoothstep(0.336, 0.342, r);
  float tone = mix(sky, planet, disk);
  if (p.y > 0.0) cover *= 1.0 - disk;
  return mix(tone, rings, cover);
}

void main() {
  vec2 p = positionOnPlate();
  float t = drift();
  float tone = u_mode < 0.5 ? rosette(p, t) :
               u_mode < 1.5 ? relief(p, t) : crosshatch(p, t);
  tone = clamp(mix(0.3, tone, u_swell) * u_exposure, 0.0, 1.0);
  gl_FragColor = vec4(tone, 0.0, 0.0, 1.0);
}
`;

const fragment = /* glsl */ `
${noiseGLSL}
${colorGLSL}
${plate}
uniform sampler2D uBuffer;
uniform float u_lines, u_depth, u_threshold;
uniform vec3 u_color0, u_color1, u_color2, u_color3, u_color4;
uniform float u_pos1, u_pos2, u_pos3, u_space;

// Integrate both edges of a cut over one pixel. This also handles a subpixel
// cut or gap. Below three pixels per period, use mean coverage instead.
float engraving(float phase, float width) {
  float pitch = 1.0 / max(fwidth(phase), 1e-5);
  float d = abs(fract(phase) - 0.5) * pitch;
  float w = width * pitch;
  float ink = clamp(w - d + 0.5, 0.0, 1.0) - clamp(0.5 - w - d, 0.0, 1.0);
  ink += clamp(w + d - pitch + 0.5, 0.0, 1.0);
  return mix(2.0 * width, ink, smoothstep(2.0, 3.0, pitch));
}

void main() {
  vec2 p = positionOnPlate();
  float t = drift();
  float tone = texture2D(uBuffer, gl_FragCoord.xy / uResolution).r;
  float width = mix(0.04, 0.46, tone);
  float pixels = min(uResolution.x, uResolution.y) * u_zoom;
  float count = min(u_lines * pixels / uResolution.y, pixels * 0.25);
  float ink;
  float pigment;
  if (u_mode < 0.5) {
    float r = length(p);
    float a = azimuth(p) * u_lobes;
    // Successive cuts turn a little within each set of copies. Bound the
    // radial derivative of the displacement so cuts stay in order.
    float amp = 0.85 * u_amplitude / (1.0 + u_lobes * u_amplitude);
    float turn = min(0.85 * count / u_copies, 0.48 / max(amp, 1e-5));
    float envelope = r*r / (r*r + 0.34*0.34);
    // max |envelope'| < 1.92 and max envelope/r < 1.48. Reserve
    // four physical pixels even on the steep side of a lobe.
    float radial = amp * (1.92 + 0.88 * turn);
    float angular = 1.48 * 1.24 * amp * u_lobes;
    count = min(count, 0.25 * pixels / length(vec2(1.0 + radial, angular)));
    float wave = 0.76 * cos(a + turn * (r - 0.35) + 0.18 * sin(t))
               + 0.24 * cos(2.0 * a - 0.5 * turn * r - 0.34 * t);
    float phase = (r - amp * envelope * wave) * count;
    ink = engraving(phase, width);
    pigment = 0.79 + 0.13 * cos(6.2831853 * (floor(phase) + 0.5) / u_copies);
  } else {
    // Reserve room for the two noise octaves, including on small previews.
    // The gradient of h is bounded by 35 (quintic slope <= 1.875).
    float depth = min(u_depth, count / 72.0);
    count = min(count, pixels * 0.25 - 35.0 * depth);
    vec2 q = p * 2.4 + vec2(0.11 * t, u_seed);
    float h = 0.69 * gnoise(q) + 0.31 * gnoise(FBM_ROT * q * 2.03);
    float phase = p.y * count + depth * h;
    ink = engraving(phase, width);
    if (u_mode > 1.5) {
      float gate = smoothstep(u_threshold, u_threshold + 0.15, tone);
      float crossPhase = dot(p, vec2(0.8660254, 0.5)) * count - depth * h;
      float hatch = engraving(crossPhase, gate * width * 0.77);
      ink += (1.0 - ink) * hatch;
    }
    pigment = 0.82 + 0.055 * cos(0.043 * phase + 0.2 * t);
  }
  vec3 dye = rampOk5(pigment, u_color0, u_color1, u_color2, u_color3, u_color4,
                     vec3(u_pos1, u_pos2, u_pos3), int(u_space));
  gl_FragColor = vec4(mix(u_color0, dye, ink), 1.0);
}
`;

function palette(name: string) {
  const { colors, pos, space } = PALETTES.find((entry) => entry.name === name)!;
  const [color0, color1, color2, color3, color4] = colors;
  const [pos1, pos2, pos3] = pos;
  return { color0, color1, color2, color3, color4, pos1, pos2, pos3, space };
}

export const guilloche: ShaderDef = {
  id: "guilloche",
  name: "Guilloché Plate",
  fragment,
  buffer: { fragment: bufferFragment, scale: 0.5 },
  params: [
    { type: "float", key: "mode", label: "Mode (0 Rose · 1 Relief · 2 Hatch)", min: 0, max: 2, step: 1, folder: "Shape" },
    { type: "float", key: "zoom", label: "Scale", min: 0.75, max: 2.5, step: 0.01, folder: "Shape" },
    { type: "float", key: "offset", label: "Offset", min: -0.45, max: 0.45, step: 0.01, folder: "Shape" },
    { type: "float", key: "angle", label: "Angle (°)", min: -90, max: 90, step: 1, folder: "Shape" },
    { type: "float", key: "lobes", label: "Lobes", min: 3, max: 24, step: 1, folder: "Shape" },
    { type: "float", key: "amplitude", label: "Lobe amplitude", min: 0, max: 0.25, step: 0.005, folder: "Shape" },
    { type: "float", key: "copies", label: "Copies", min: 8, max: 64, step: 1, folder: "Shape" },
    { type: "float", key: "lines", label: "Lines per height", min: 60, max: 220, step: 1, folder: "Lines" },
    { type: "float", key: "depth", label: "Relief depth", min: 0, max: 0.9, step: 0.01, folder: "Lines" },
    { type: "float", key: "swell", label: "Swell contrast", min: 0.3, max: 1, step: 0.01, folder: "Lines" },
    { type: "float", key: "threshold", label: "Hatch threshold", min: 0.5, max: 0.8, step: 0.01, folder: "Lines" },
    ...paletteParams,
    { type: "float", key: "exposure", label: "Exposure", min: 0.55, max: 1.4, step: 0.01, folder: "Finish" },
    { type: "float", key: "speed", label: "Phase drift", min: 0, max: 0.6, step: 0.01, folder: "Finish" },
    { type: "float", key: "seed", label: "Seed", min: 0, max: 100, step: 0.01, folder: "Finish" },
  ],
  presets: {
    "Mint Seal": {
      ...palette("Gold Leaf"),
      mode: 0, zoom: 0.94, offset: 0, angle: 0, lobes: 12, amplitude: 0.115, copies: 31,
      lines: 172, depth: 0.65, swell: 1, threshold: 0.62, exposure: 0.96, speed: 0.09, seed: 3,
    },
    "Verdigris": {
      ...palette("Sea Glass"),
      mode: 0, zoom: 1.91, offset: 0.42, angle: 16, lobes: 7, amplitude: 0.2, copies: 48,
      lines: 148, depth: 0.6, swell: 0.98, threshold: 0.66, exposure: 1, speed: 0.08, seed: 1,
    },
    "Endless Knot": {
      ...palette("Copper"),
      mode: 1, zoom: 0.91, offset: 0, angle: 19, lobes: 9, amplitude: 0.14, copies: 20,
      lines: 186, depth: 0.86, swell: 1, threshold: 0.6, exposure: 1, speed: 0.12, seed: 4,
    },
    "Orrery": {
      ...palette("Steel"),
      mode: 2, zoom: 1.05, offset: 0, angle: -26, lobes: 8, amplitude: 0.12, copies: 42,
      lines: 193, depth: 0.64, swell: 1, threshold: 0.59, exposure: 0.96, speed: 0.1, seed: 2,
    },
  },
};

