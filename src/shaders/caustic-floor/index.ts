import { colorGLSL } from "../lib/color.glsl";
import { noiseGLSL } from "../lib/noise.glsl";
import { PALETTES, paletteParams } from "../palettes";
import type { ShaderDef } from "../types";

const bufferFragment = /* glsl */ `
uniform vec2 uResolution;
uniform float uTime;
uniform float u_mode, u_waves, u_wavelength, u_anisotropy, u_tilt;
uniform float u_depth, u_gradient, u_softness, u_drift, u_seed, u_speed;

const float TAU = 6.28318530718;
float sq(float x) { return x * x; }

// A patch of water projects a Gaussian footprint with covariance J J^T.
// In the zero-aperture limit its peak is 1/abs(det J). Sum all patches
// that reach the pixel, including both sides of each fold.
float beam(vec2 delta, vec3 J, float eps, float radius) {
  vec2 a = J.zx * delta.y - J.yz * delta.x;
  float det = J.x * J.y - J.z * J.z;
  float e2 = eps * eps;
  float area2 = det * det + e2 * (e2 + dot(J,J) + J.z * J.z);
  float q = (dot(a,a) + e2 * dot(delta,delta)) / area2;
  return inversesqrt(area2) * exp2(-0.72134752 * q / (radius * radius));
}

// Two sets of four plane waves. Reuse the phase increments across the grid.
struct Waves {
  vec4 x, y, phase, amplitude;
};
Waves waves(float start, float t, bool reeds) {
  vec4 i = start + vec4(0,1,2,3);
  vec4 phase = (i + 1.0) * (i * 13.73 + u_seed * 2.71);
  vec4 angle = i * 1.94161 + 0.21 * sin(phase);
  vec4 freq = 1.0 + 0.29 * sin(i * 5.13 + u_seed);
  vec4 amp = step(i + 0.5, vec4(u_waves)) * (1.34 * inversesqrt(u_waves));
  if (reeds) {
    angle = 0.23 * sin(phase);
    freq = 1.55 + 0.58 * sin(i * 1.69);
    amp *= 0.8;
  }
  vec4 x = cos(angle) * freq, y = sin(angle) * freq;
  return Waves(x, y, phase + t * cos(i * 4.12) * sqrt(freq), amp / (freq * freq));
}

struct Sweep {
  vec4 s, c, ds, dc;
};
Sweep scan(Waves w, vec2 p, float stride) {
  vec4 phase = w.x * p.x + w.y * p.y + w.phase;
  return Sweep(sin(phase) * w.amplitude, cos(phase) * w.amplitude,
               sin(stride * w.x), cos(stride * w.x));
}

void sampleWave(Waves w, inout Sweep row, inout vec2 delta, inout vec3 J) {
  vec4 hx = row.c * w.x, hy = row.c * w.y;
  delta -= vec2(dot(row.s,w.x), dot(row.s,w.y));
  J -= vec3(dot(hx,w.x), dot(hy,w.y), dot(hx,w.y));
  vec4 s = row.s * row.dc + row.c * row.ds;
  row.c = row.c * row.dc - row.s * row.ds;
  row.s = s;
}

vec2 shift(Waves w, vec2 s) {
  vec4 a = sin(w.x * s.x + w.y * s.y + w.phase) * w.amplitude;
  return vec2(dot(a,w.x), dot(a,w.y));
}

float water(vec2 p, float depth, float t, float pixel, bool reeds) {
  Waves a = waves(0.0, t, reeds), b = waves(4.0, t, reeds);
  a.amplitude *= depth;
  b.amplitude *= depth;
  bool second = u_waves > 4.5;
  // Rays land at s - D(s). One damped step of s = p + D(s) finds the patch
  // that lights this pixel; a small grid around it holds the fold's branches
  // that a wide grid around p needed (13x13 -> 9x9, ~7 -> ~3.3 ms preview).
  vec2 d = shift(a,p);
  if (second) d += shift(b,p);
  vec2 c = p + 0.5 * d;
  float stride = (0.225 + 0.12 * depth) * (reeds ? 0.64 : 1.0);
  float radius = 0.68 * stride;
  float eps = max(0.55 * pixel, TAU * u_softness + 0.009 * depth * depth) / radius;
  float sum = 0.0;
  const int N = 4;
  for (int j = -N; j <= N; ++j) {
    // Drop the four far corners: they are the dimmest patches.
    int m = abs(j) == N ? N - 1 : N;
    vec2 offset = vec2(-float(m),float(j)) * stride;
    Sweep ra = scan(a,c + offset,stride);
    Sweep rb = scan(b,c + offset,stride);
    offset += c - p;
    for (int i = -N; i <= N; ++i) {
      if (i > 2 * m - N) break;
      vec2 delta = offset;
      vec3 J = vec3(1,1,0);
      sampleWave(a,ra,delta,J);
      if (second) sampleWave(b,rb,delta,J);
      sum += beam(delta,J,eps,radius);
      offset.x += stride;
    }
  }
  return sum / (TAU * 0.68 * 0.68);
}

// Tangents of a cup caustic C(a) = 2 exp(2ia) - exp(4ia).
// In the local frame of each reflected ray the transverse miss is f.
// Integrating a finite angular interval broadens the source by df * da.
// At a fold df vanishes, and at the cusp the second derivative vanishes too.
float cup(vec2 p, vec2 still, float depth, float t, float pixel) {
  float size = u_wavelength * (0.27 + 0.095 * depth);
  p /= size;
  p.x -= 0.8;
  still = still / size - vec2(0.8,0.0);
  float focus = smoothstep(0.3,1.2,depth);
  float eps = max(pixel * 0.65 / size, u_softness * 4.0 + 0.34 * (1.0-focus));
  float sum = 0.0;
  const int count = 156;
  const float da = 3.14159265 / float(count);
  const float width = 0.69 * da;
  for (int i = 0; i < count; ++i) {
    float a = da * float(i);
    vec2 ray = vec2(cos(3.0*a),sin(3.0*a));
    float f = dot(p,vec2(-ray.y,ray.x)) + 3.0 * sin(a);
    float df = 3.0 * (cos(a) - dot(p,ray));
    float inv = inversesqrt(eps * eps + width * width * df * df);
    float miss = f * inv;
    sum += inv * exp2(-0.72134752 * miss * miss);
  }
  float density = sum * da * 0.39894228;
  float floor_ = mix(1.0, 0.19 + 1.48 * density, 0.4 + 0.6 * focus);
  // The mirror is the cup wall, radius 3 around the origin; the lamp sits on
  // it at (-3,0). Outside the wall only the ceramic lip and the table remain.
  // The ceramic does not shimmer: measure the rim on the unwarped point.
  float r = length(still);
  float aa = max(pixel / size, 0.012);
  float lip = smoothstep(3.0 - aa, 3.0 + aa, r) - smoothstep(3.26 - aa, 3.26 + aa, r);
  float glint = exp2(-sq((r - 3.0) / (1.6 * aa + 0.02))) * (0.6 + 0.4 * still.x / r);
  float table = 0.34 * exp(-0.9 * max(r - 3.26, 0.0));
  float outside = mix(table, 0.82 + 0.14 * still.y / r, lip);
  return mix(floor_, outside, smoothstep(3.0 - aa, 3.0 + aa, r)) + 1.4 * glint;
}

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution - 0.5;
  float pixel = 1.0 / min(uResolution.x,uResolution.y);
  vec2 p = uv * uResolution * pixel;
  if (uResolution.y > uResolution.x) {
    p = vec2(p.y,-p.x);
    uv = vec2(uv.y,-uv.x);
  }
  float angle = radians(u_tilt);
  p = mat2(cos(angle),-sin(angle),sin(angle),cos(angle)) * p;
  float t = uTime * u_speed;
  float depth = u_depth * (1.0 + u_gradient * 1.25 * dot(uv,vec2(0.83,-0.55)));
  float k = TAU / u_wavelength;
  p.y /= u_anisotropy;
  p.x += u_drift * sin(t * 0.4 + u_seed);
  float light;
  if (u_mode > 1.5) {
    vec2 still = p;
    p.x += 0.012 * sin(7.5 * p.y + u_seed + t);
    p.y += 0.009 * sin(2.0 * u_waves * p.x - 0.75 * t);
    light = cup(p,still,depth,t,pixel);
  } else {
    // Cross-swells shear the wave fronts without changing their area.
    p *= k;
    p.x += 1.52 * sin(0.31 * p.y + 0.4 * t + u_seed);
    p.y += 0.94 * sin(0.46 * p.x - 0.53 * t);
    light = water(p,depth,t,pixel * k,u_mode > 0.5);
  }
  gl_FragColor = vec4(log2(max(light,0.0001)),0,0,1);
}
`;

const fragment = /* glsl */ `
${noiseGLSL}
${colorGLSL}
uniform vec2 uResolution;
uniform sampler2D uBuffer;
uniform vec3 u_color0, u_color1, u_color2, u_color3, u_color4;
uniform float u_pos1, u_pos2, u_pos3, u_space;
uniform float u_exposure, u_ground, u_seed;

void main() {
  float logI = texture2D(uBuffer, gl_FragCoord.xy / uResolution).r;
  float v = u_ground + 0.16 * u_exposure * log2(0.37 + 0.89 * exp2(logI));
  if (v > 0.82) v = 1.0 - 0.18 * exp(-(v - 0.82) / 0.18);
  if (v < 0.25) v = 0.25 * exp((v - 0.25) / 0.25);
  vec3 col = rampOk5(v, u_color0, u_color1, u_color2, u_color3, u_color4,
                     vec3(u_pos1, u_pos2, u_pos3), int(u_space));
  gl_FragColor = vec4(clamp(ditherGrain(col, gl_FragCoord.xy, u_seed, 0.0),0.0,1.0),1.0);
}
`;

function palette(name: string) {
  const { colors, pos, space } = PALETTES.find((entry) => entry.name === name)!;
  const [color0, color1, color2, color3, color4] = colors;
  const [pos1, pos2, pos3] = pos;
  return { color0, color1, color2, color3, color4, pos1, pos2, pos3, space };
}

export const causticFloor: ShaderDef = {
  id: "caustic-floor",
  name: "Caustic Floor",
  fragment,
  buffer: { fragment: bufferFragment, scale: 0.5, maxPreviewSize: 720 },
  params: [
    { type: "float", key: "mode", label: "Mode (0 Pool · 1 Reeded · 2 Cup)", min: 0, max: 2, step: 1, folder: "Shape" },
    { type: "float", key: "waves", label: "Waves", min: 3, max: 7, step: 1, folder: "Shape" },
    { type: "float", key: "wavelength", label: "Wavelength", min: 0.15, max: 0.5, step: 0.005, folder: "Shape" },
    { type: "float", key: "anisotropy", label: "Anisotropy", min: 1, max: 4, step: 0.05, folder: "Shape" },
    { type: "float", key: "tilt", label: "Tilt (°)", min: -90, max: 90, step: 1, folder: "Shape" },
    { type: "float", key: "depth", label: "Depth", min: 0.3, max: 2.5, step: 0.01, folder: "Water" },
    { type: "float", key: "gradient", label: "Depth gradient", min: 0, max: 1, step: 0.01, folder: "Water" },
    { type: "float", key: "softness", label: "Line softness", min: 0.002, max: 0.05, step: 0.001, folder: "Water" },
    { type: "float", key: "drift", label: "Drift", min: 0, max: 0.3, step: 0.005, folder: "Water" },
    ...paletteParams,
    { type: "float", key: "ground", label: "Ground", min: 0.25, max: 0.5, step: 0.01, folder: "Finish" },
    { type: "float", key: "exposure", label: "Exposure", min: 0.5, max: 1.5, step: 0.01, folder: "Finish" },
    { type: "float", key: "speed", label: "Speed", min: 0, max: 1, step: 0.01, folder: "Finish" },
    { type: "float", key: "seed", label: "Seed", min: 0, max: 100, step: 0.01, folder: "Finish" },
  ],
  presets: {
    "Pool Net": {
      ...palette("Seafoam"),
      mode: 0, waves: 5, wavelength: 0.175, anisotropy: 1.2, tilt: 23,
      depth: 1.32, gradient: 0.37, softness: 0.003, drift: 0.035,
      ground: 0.48, exposure: 1.05, speed: 0.3, seed: 4,
    },
    "Reeded Glass": {
      ...palette("Champagne"),
      mode: 1, waves: 4, wavelength: 0.21, anisotropy: 1.35, tilt: 26,
      depth: 1.6, gradient: 0.62, softness: 0.005, drift: 0.06,
      ground: 0.47, exposure: 1.04, speed: 0.24, seed: 7,
    },
    "Coffee Cusp": {
      ...palette("Copper"),
      mode: 2, waves: 4, wavelength: 0.325, anisotropy: 1.1, tilt: -26,
      depth: 1.5, gradient: 0.4, softness: 0.005, drift: 0.03,
      ground: 0.43, exposure: 1.45, speed: 0.16, seed: 12,
    },
    "Night Swim": {
      ...palette("Biolume"),
      mode: 0, waves: 6, wavelength: 0.2, anisotropy: 1.3, tilt: 40,
      depth: 1.7, gradient: 0.6, softness: 0.003, drift: 0.025,
      ground: 0.32, exposure: 1.1, speed: 0.22, seed: 21,
    },
  },
};

