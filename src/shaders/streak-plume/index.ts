import { colorGLSL } from "../lib/color.glsl";
import { noiseGLSL } from "../lib/noise.glsl";
import { paletteParams } from "../palettes";
import type { ShaderDef } from "../types";

/**
 * Streak Plume
 *
 * A soft light "plume" coming from one edge of the screen, smeared along its
 * flow direction with row-varying lengths (the stretched-pixel / slit-scan look).
 *
 * Flow space: x runs from the source edge (0) to the opposite edge (~1),
 * y runs across the flow (0 = middle of the screen, ±0.5 = screen edges).
 */
const uniformsGLSL = /* glsl */ `
uniform vec2 uResolution;
uniform float uTime;

uniform float u_angle;
uniform float u_center;
uniform float u_width;
uniform float u_taper;
uniform float u_reach;
uniform float u_meander;
uniform float u_warp;
uniform float u_plume;
uniform float u_ambient;
uniform float u_edge;
uniform float u_ambientReach;
uniform float u_ambientVar;
uniform float u_streakLength;
uniform float u_streakFreq;
uniform float u_streakVar;
uniform float u_streakHard;
uniform float u_streakTexture;
uniform float u_exposure;
uniform float u_curve;
uniform float u_grain;
uniform float u_speed;
uniform float u_seed;
uniform vec3 u_color0;
uniform vec3 u_color1;
uniform vec3 u_color2;
uniform vec3 u_color3;
uniform vec3 u_color4;
uniform float u_pos1;
uniform float u_pos2;
uniform float u_pos3;
uniform float u_space;

${noiseGLSL}
${colorGLSL}

struct Flow {
  vec2 q;      // flow-space position
  vec2 dir;    // flow direction in screen space
  float extent;
  float aspect;
};

// Screen uv -> flow space (x: 0 at the source edge, ~1 at the far edge; y: across).
Flow toFlow(vec2 uv, vec2 res) {
  Flow f;
  f.aspect = res.x / res.y;
  vec2 pos = (uv - 0.5) * vec2(f.aspect, 1.0);
  float ang = radians(u_angle);
  f.dir = vec2(cos(ang), sin(ang));
  vec2 nrm = vec2(-f.dir.y, f.dir.x);
  f.extent = abs(f.dir.x) * f.aspect + abs(f.dir.y);
  f.q = vec2((dot(pos, f.dir) + 0.5 * f.extent) / f.extent, dot(pos, nrm));
  return f;
}
`;

/** Pass 1: the smooth light field, rendered once per frame at reduced resolution. */
const bufferFragment = /* glsl */ `
${uniformsGLSL}

float field(vec2 q, float t) {
  vec2 s = vec2(u_seed * 1.37, u_seed * 0.71);

  // Domain warp: stretched along the flow so shapes read as "pulled".
  vec2 wq = q * vec2(1.1, 1.9);
  vec2 w = vec2(
    fbm(wq + s + vec2(-t * 0.35, t * 0.05)),
    fbm(wq + s.yx + vec2(4.1, -2.3) + vec2(-t * 0.28, -t * 0.07))
  );
  vec2 p = q + w * u_warp * vec2(0.30, 0.22);

  // Plume: tapered tongue. 1 at the source center, 0 on its outline.
  float c = u_center + fbm(vec2(p.x * 1.1 - t * 0.25, s.x)) * u_meander;
  float wd = u_width * mix(1.0, 0.15, clamp(max(p.x, 0.0) * u_taper, 0.0, 1.0));
  float d = (p.y - c) / max(wd, 1e-3);
  float along = clamp(1.0 - p.x / max(u_reach, 1e-3), 0.0, 1.0);
  float plume = max(0.0, along - d * d) * u_plume;

  // Ambient: a noisy front hugging the source edge (h > 0 inside).
  float a = fbm(p * vec2(0.9, 1.5) + s * 0.5 + vec2(-t * 0.2, t * 0.03));
  float h = 1.0 - max(p.x, 0.0) / max(u_ambientReach, 1e-3) + a * u_ambientVar;
  float amb = u_ambient * clamp(h, 0.0, 1.5);

  float I = plume + amb;
  // Sharpen the outer edge: crisp boundary against the dark, soft interior.
  return I * smoothstep(0.0, u_edge, I);
}

void main() {
  Flow f = toFlow(gl_FragCoord.xy / uResolution, uResolution);
  gl_FragColor = vec4(field(f.q, uTime * u_speed), 0.0, 0.0, 1.0);
}
`;

/** Pass 2: smear the field along the flow, colorize, add grain. Full resolution. */
const fragment = /* glsl */ `
${uniformsGLSL}

uniform sampler2D uBuffer;

#define SAMPLES 20

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  Flow f = toFlow(uv, uResolution);
  vec2 q = f.q;
  float t = uTime * u_speed;

  // Row-varying smear length: each "row" across the flow gets its own length.
  float n1 = gnoise(vec2(q.y * u_streakFreq, t * 0.15 + u_seed)) * 0.5 + 0.5;
  float n2 = gnoise(vec2(q.y * u_streakFreq * 0.21 + 7.3, t * 0.1 - u_seed)) * 0.5 + 0.5;
  float rowLen = clamp(n1 * n2 * 3.0, 0.0, 1.6);
  float len = u_streakLength * mix(1.0, rowLen, u_streakVar);

  // Smear: pull light from upstream (toward the source). A step of 1 in flow x
  // is extent * dir in screen space.
  vec2 stepUv = -len * f.extent * f.dir / vec2(f.aspect, 1.0);
  float acc = 0.0;
  float wsum = 0.0;
  float mx = 0.0;
  for (int i = 0; i < SAMPLES; i++) {
    float k = float(i) / float(SAMPLES - 1);
    float v = texture2D(uBuffer, uv + stepUv * k).r;
    float wgt = 1.0 - 0.6 * k;
    acc += v * wgt;
    wsum += wgt;
    mx = max(mx, v * (1.0 - 0.35 * k));
  }
  float I = mix(acc / wsum, mx, u_streakHard);

  // Fine streak lines running along the flow.
  float lines = gnoise(vec2(q.y * u_streakFreq * 2.7, q.x * 1.3 + u_seed));
  I *= 1.0 + lines * u_streakTexture;

  // Colorize.
  float v = pow(max(I * u_exposure, 0.0), u_curve);
  vec3 col = rampOk5(v, u_color0, u_color1, u_color2, u_color3, u_color4,
                     vec3(u_pos1, u_pos2, u_pos3), int(u_space));

  // Grain + dither.
  float g = hash12(gl_FragCoord.xy + fract(uTime * 7.13) * 97.0) - 0.5;
  col += g * (u_grain + 1.0 / 255.0);

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

export const streakPlume: ShaderDef = {
  id: "streak-plume",
  name: "Streak Plume",
  fragment,
  buffer: { fragment: bufferFragment, scale: 0.5, maxPreviewSize: 1280 },
  params: [
    { type: "float", key: "angle", label: "Direction (°)", min: 0, max: 360, step: 1, folder: "Shape" },
    { type: "float", key: "center", label: "Center", min: -1, max: 1, step: 0.01, folder: "Shape" },
    { type: "float", key: "width", label: "Width", min: 0.02, max: 2, step: 0.01, folder: "Shape" },
    { type: "float", key: "taper", label: "Taper", min: 0, max: 1.5, step: 0.01, folder: "Shape" },
    { type: "float", key: "reach", label: "Reach", min: 0.1, max: 2, step: 0.01, folder: "Shape" },
    { type: "float", key: "meander", label: "Meander", min: 0, max: 1, step: 0.01, folder: "Shape" },
    { type: "float", key: "warp", label: "Warp", min: 0, max: 2, step: 0.01, folder: "Shape" },
    { type: "float", key: "plume", label: "Plume intensity", min: 0, max: 2, step: 0.01, folder: "Shape" },
    { type: "float", key: "edge", label: "Edge softness", min: 0.01, max: 1, step: 0.01, folder: "Shape" },
    { type: "float", key: "ambient", label: "Ambient", min: 0, max: 2, step: 0.01, folder: "Ambient" },
    { type: "float", key: "ambientReach", label: "Ambient reach", min: 0.02, max: 2, step: 0.01, folder: "Ambient" },
    { type: "float", key: "ambientVar", label: "Ambient variation", min: 0, max: 1, step: 0.01, folder: "Ambient" },
    { type: "float", key: "streakLength", label: "Length", min: 0, max: 1, step: 0.005, folder: "Streaks" },
    { type: "float", key: "streakFreq", label: "Frequency", min: 5, max: 400, step: 1, folder: "Streaks" },
    { type: "float", key: "streakVar", label: "Variation", min: 0, max: 1, step: 0.01, folder: "Streaks" },
    { type: "float", key: "streakHard", label: "Hardness", min: 0, max: 1, step: 0.01, folder: "Streaks" },
    { type: "float", key: "streakTexture", label: "Line texture", min: 0, max: 0.5, step: 0.005, folder: "Streaks" },
    ...paletteParams,
    { type: "float", key: "exposure", label: "Exposure", min: 0, max: 3, step: 0.01, folder: "Colors" },
    { type: "float", key: "curve", label: "Curve", min: 0.2, max: 3, step: 0.01, folder: "Colors" },
    { type: "float", key: "grain", label: "Grain", min: 0, max: 0.2, step: 0.001, folder: "Finish" },
    { type: "float", key: "speed", label: "Speed", min: 0, max: 1, step: 0.01, folder: "Finish" },
    { type: "float", key: "seed", label: "Seed", min: 0, max: 100, step: 0.01, folder: "Finish" },
  ],
  presets: {
    "Violet Fall": {
      angle: 270, center: 0.5, width: 0.22, taper: 0.5, reach: 1.0, meander: 0.25, warp: 0.9, plume: 0.9, edge: 0.3,
      ambient: 0.8, ambientReach: 0.75, ambientVar: 0.8,
      streakLength: 0.12, streakFreq: 160, streakVar: 1.0, streakHard: 0.25, streakTexture: 0.02,
      color0: "#000000", color1: "#05054a", color2: "#3a0a9a", color3: "#9a00ff", color4: "#ff10ff",
      pos1: 0.25, pos2: 0.5, pos3: 0.75, space: 0,
      exposure: 1.0, curve: 1.0, grain: 0.02, speed: 0.15, seed: 3,
    },
    "Solar Jet": {
      angle: 0, center: -0.12, width: 0.42, taper: 0.9, reach: 0.95, meander: 0.5, warp: 1.0, plume: 0.85, edge: 0.15,
      ambient: 0.0, ambientReach: 0.3, ambientVar: 0.5,
      streakLength: 0.15, streakFreq: 170, streakVar: 1.0, streakHard: 0.35, streakTexture: 0.02,
      color0: "#000000", color1: "#000c8a", color2: "#1a6bff", color3: "#ff9a40", color4: "#f4ffe2",
      pos1: 0.25, pos2: 0.5, pos3: 0.75, space: 0,
      exposure: 1.0, curve: 1.0, grain: 0.02, speed: 0.15, seed: 11,
    },
    "Ember Drift": {
      angle: 180, center: 0.1, width: 0.55, taper: 0.6, reach: 1.05, meander: 0.45, warp: 1.0, plume: 1.0, edge: 0.2,
      ambient: 0.0, ambientReach: 0.25, ambientVar: 0.6,
      streakLength: 0.25, streakFreq: 150, streakVar: 1.0, streakHard: 0.35, streakTexture: 0.02,
      color0: "#000000", color1: "#4a0000", color2: "#c80000", color3: "#ff1500", color4: "#ff8a00",
      pos1: 0.25, pos2: 0.5, pos3: 0.75, space: 0,
      exposure: 1.0, curve: 1.2, grain: 0.02, speed: 0.15, seed: 27,
    },
    "Rose Rise": {
      angle: 90, center: 0.15, width: 0.9, taper: 0.2, reach: 0.55, meander: 0.35, warp: 1.0, plume: 0.5, edge: 0.4,
      ambient: 0.7, ambientReach: 1.3, ambientVar: 0.7,
      streakLength: 0.15, streakFreq: 240, streakVar: 1.0, streakHard: 0.15, streakTexture: 0.02,
      color0: "#05000a", color1: "#4a0018", color2: "#c8004a", color3: "#ff0a6e", color4: "#fff4f2",
      exposure: 0.9, curve: 1.0, grain: 0.02, speed: 0.15, seed: 42,
    },
  },
};
