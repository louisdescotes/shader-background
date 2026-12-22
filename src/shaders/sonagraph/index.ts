import { colorGLSL } from "../lib/color.glsl";
import { noiseGLSL } from "../lib/noise.glsl";
import { PALETTES, paletteParams } from "../palettes";
import type { ShaderDef } from "../types";

const common = /* glsl */ `
${noiseGLSL}
uniform vec2 uResolution;
uniform float uTime;
uniform float u_mode, u_syllables, u_glide, u_seed, u_speed;
uniform float u_window, u_logAxis, u_formant, u_speckle, u_harmonics, u_tilt;

const float TAU = 6.2831853;
float gaussian(float x) { return exp(-0.5 * x * x); }
bool bird() { return u_mode == 1.0; }
bool whale() { return u_mode == 2.0; }
float slotSeconds() { return bird() ? 0.145 : whale() ? 1.65 : 0.37; }
float bandwidth() {
  // Gaussian analysis window, in Hz. Longer calls use a longer window.
  return (whale() ? 0.27 : bird() ? 1.8 : 1.0) * 128.0 * exp2(-3.55 * u_window);
}
float frequency(float y) {
  float limit = bird() ? 8800.0 : whale() ? 1870.0 : 5650.0;
  return limit * mix(y, (exp2(5.0 * y) - 1.0) / 31.0, u_logAxis);
}

// R16F atlas. Three rows of time-only data, then the smooth vocal tract
// response, then the more finely sampled aperiodic energy.
float splitRow(float height) { return 3.0 + max(1.0, floor(height * 0.2)); }
// Syllables across the screen. Fewer in portrait, so a phone frame shows a
// readable stretch of the recording instead of a squeezed one.
float syllables() {
  return u_syllables * clamp(uResolution.x / uResolution.y / 1.6, 0.55, 1.0);
}
float scroll() { return uTime * u_speed / (slotSeconds() * syllables()); }
`;

const bufferFragment = /* glsl */ `
${common}

// Box-Muller at each lattice vertex. Normalise the variance of the blend
// so the centres of cells are as noisy as their corners. Smooth weights
// avoid lattice creases.
vec2 normalPair(vec2 p) {
  vec2 h = hash22(p);
  return sqrt(-2.0 * log(max(h.x, 0.00001))) * vec2(cos(TAU * h.y), sin(TAU * h.y));
}
vec2 gaussField(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 a = f*f*(3.0-2.0*f);
  vec2 s = mix(mix(normalPair(i), normalPair(i + vec2(1,0)), a.x),
               mix(normalPair(i + vec2(0,1)), normalPair(i + 1.0), a.x), a.y);
  vec2 var = a*a + (1.0-a)*(1.0-a);
  return s * inversesqrt(var.x * var.y);
}
// Spectral power averaged over three independent tapers (chi-square, 6 dof,
// mean 1). A single taper has zeros that turn into black veins in dB; the
// multitaper estimate keeps the grain but rarely drops below -10 dB.
float multitaper(vec2 p) {
  vec2 a = gaussField(p), b = gaussField(p + vec2(17.3, 41.9)), c = gaussField(p.yx + vec2(-63.1, 7.7));
  return (dot(a,a) + dot(b,b) + dot(c,c)) / 6.0;
}

// A finite fractal sum in time. Integrate and differentiate the same
// oscillators for glottal phase (cycles) and chirp rate (kHz/s).
float pitchTrack(float x, float id, vec2 r, float duration) {
  float base = bird() ? mix(1450.0, 3720.0, r.x) :
               whale() ? mix(58.0, 156.0, r.x) : mix(168.0, 307.0, r.x);
  float sweep = bird() ? 0.47 : whale() ? 0.39 : 0.19;
  vec4 weight = vec4(sweep, 0.28*sweep, 0.10*sweep, bird() ? 0.035 : whale() ? 0.003 : 0.007);
  vec4 w = TAU * vec4(vec3(0.55, 1.17, 2.45) * u_glide, 5.7 * duration);
  vec4 phase = TAU * vec4(r.y, hash22(vec2(id, 72.0)), r.x);
  vec4 a = w * x + phase;
  float f0 = base * (1.0 + dot(weight, cos(a)));
  if (gl_FragCoord.y < 1.0) return f0;
  if (gl_FragCoord.y < 2.0) return -0.001 * base * dot(weight * w, sin(a)) / duration;

  float cycles = base * duration * (x + dot(weight / w, sin(a) - sin(phase)));
  return fract(cycles);
}

float boundary(float slot) {
  return slot + (hash12(vec2(slot, u_seed + 4.1)) - 0.5) * 0.76;
}

float sampleAtlas() {
  // Lock the lattice to the recording. Only the fractional texel scroll
  // is done by the texture sampler in the final pass.
  float t = (gl_FragCoord.x + floor(scroll() * uResolution.x)) / uResolution.x * syllables();
  float nearest = floor(t + 0.5);
  float slot = t < boundary(nearest) ? nearest - 1.0 : nearest;
  float span = boundary(slot + 1.0) - boundary(slot);
  float x = (t - boundary(slot)) / span;
  float id = slot + 39.17 * u_seed;
  vec2 r = hash22(vec2(id, 18.5));
  vec2 shape = hash22(vec2(id, 3.1));
  float sf = bandwidth();
  if (gl_FragCoord.y < 3.0) return pitchTrack(x, id, r, span * slotSeconds());

  float split = splitRow(uResolution.y);
  bool envelope = gl_FragCoord.y < split;
  float y = envelope ? (gl_FragCoord.y - 3.0) / (split - 3.0)
                     : (gl_FragCoord.y - split) / (uResolution.y - split);
  float f = frequency(y);
  float start = mix(0.06, 0.23, shape.x);
  float stop = 0.97 - (bird() ? 0.27 : whale() ? 0.11 : 0.19) * shape.y;
  float z = (x - start) / (stop - start);
  float gate = smoothstep(0.0, 0.085, z) * (1.0 - smoothstep(0.54, 1.0, z));
  gate *= exp2(-2.9 * shape.y - 1.4 * z);
  float flutter = sin(TAU * (x * (bird() ? 4.6 : 2.8) + r.x));
  gate *= exp2(-shape.x * (bird() ? 3.2 : 1.4) * (1.0 - flutter));
  float g = whale() ? f * 3.6 : bird() ? f * 0.49 : f * 0.91;
  vec2 vowel = hash22(vec2(id, 9.1));
  float bend = sin(4.0*x + TAU*r.y);
  float f1 = 330.0 + vowel.x*510.0 + 145.0*bend;
  float f2 = 1040.0 + vowel.y*1010.0 - 290.0*bend;
  float f3 = 2310.0 + r.x*690.0 + 200.0*bend;
  float resonance = 0.84 * gaussian((g-f1)/105.0) + 1.65 * gaussian((g-f2)/155.0)
                  + 1.2 * gaussian((g-f3)/143.0) + 0.37 * gaussian((g-3630.0)/213.0);
  float tract = mix(0.42, 0.004 + resonance, u_formant);
  float rolloff = 1.0 - smoothstep(3380.0, 4750.0, g);

  float st = 1.0 / (2.0 * TAU * sf);
  // Wideband grain: short in time, tall in frequency, so fricatives read as
  // fine vertical striations instead of salt and pepper.
  float texelSeconds = slotSeconds() * syllables() / uResolution.x;
  vec2 cell = vec2(1.6 * texelSeconds, max(3.2 * sf, 2.5 * dFdy(f)));
  float power = multitaper(vec2(t * slotSeconds(), f) / cell + u_seed);
  float dust = sqrt(power);
  if (envelope) {
    float roughness = 0.6 * smoothstep(-60.0, -30.0, u_speckle);
    return gate * tract * rolloff * mix(1.0, power, roughness);
  }
  float onset = gaussian((x-start) / max(0.006, st / (slotSeconds()*span)));
  float hiss = gaussian((x - start - 0.063) / 0.043) * gaussian((g-3150.0)/710.0);
  float breath = gate * (0.032 + 1.5*resonance);
  float consonant = smoothstep(0.32, 0.88, vowel.x) * (1.5*onset + 1.9*hiss);
  float level = exp2(u_speckle / 6.0206) * (whale() ? 0.52 : bird() ? 0.35 : 1.0);
  return level * dust * (breath + consonant * smoothstep(0.0, 0.05, x)) * rolloff;
}

void main() {
  gl_FragColor = vec4(sampleAtlas(), 0.0, 0.0, 1.0);
}
`;

const fragment = /* glsl */ `
${common}
${colorGLSL}
uniform sampler2D uBuffer;
uniform vec3 u_color0, u_color1, u_color2, u_color3, u_color4;
uniform float u_pos1, u_pos2, u_pos3, u_space, u_range, u_exposure;

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  vec2 size = vec2(textureSize(uBuffer, 0));
  float x = uv.x + fract(scroll() * size.x) / size.x;
  float split = splitRow(size.y);
  float row = clamp(mix(3.0, split, uv.y), 3.5, split-0.5);
  float gain = texture2D(uBuffer, vec2(x, row/size.y)).r;
  float noiseRow = max(split + 0.5, mix(split, size.y, uv.y));
  float level = texture2D(uBuffer, vec2(x, noiseRow/size.y)).r;
  float f = frequency(uv.y);
  float df = dFdy(f);

  if (gain > 0.0) {
    float f0 = texture2D(uBuffer, vec2(x, 0.5/size.y)).r;
    float rate = 1000.0 * texture2D(uBuffer, vec2(x, 1.5/size.y)).r;
    float sf = bandwidth();
    float st = 1.0 / (2.0 * TAU * sf);
    float h = f / f0;
    float k0 = floor(h + 0.5);
    float count = bird() ? min(3.0, ceil(u_harmonics/10.0)) : u_harmonics;
    float sum = 0.0;
    for (int i = -1; i <= 1; ++i) {
      float k = k0 + float(i);
      if (k < 1.0 || k > count) continue;
      float drift = k * rate * st;
      float width = max(0.7*df, sqrt(sf*sf + drift*drift));
      float taper = 1.0 - smoothstep(1.0, 1.5, abs(h - k));
      sum += taper * pow(k, -u_tilt) * gaussian((f - k*f0) / width) * sqrt(sf / width);
    }
    float wide = smoothstep(0.21, 0.53, sf / f0);
    float pulses = 1.0;
    if (wide > 0.0) {
      // Read the nearest phase without interpolating across a phase wrap.
      float px = min(x * size.x, size.x - 0.001);
      float phase = texelFetch(uBuffer, ivec2(int(px), 2), 0).r;
      float cyclesPerTexel = f0 * slotSeconds() * syllables() / size.x;
      float dt = fract(phase + (fract(px) - 0.5) * cyclesPerTexel);
      float width = f0 * st;
      float pair = gaussian(dt / width) + gaussian((1.0-dt) / width);
      pulses = mix(pair, min(1.0, 2.5066*width), smoothstep(0.32, 0.78, cyclesPerTexel));
    }
    float resolved = smoothstep(1.5, 2.5, f0 / df);
    level += gain * sum * resolved * mix(1.0, pulses, wide);
  }

  float db = 6.0206 * log2(max(1e-8, level * u_exposure));
  // Fade the recording in and out at the screen edges, so a syllable cut by
  // the frame dissolves into the dB floor instead of ending on a hard edge.
  float edge = min(uv.x, 1.0 - uv.x) * uResolution.x / min(uResolution.x, uResolution.y);
  db -= u_range * 0.85 * (1.0 - smoothstep(0.0, 0.16, edge));
  // Pivot the dB scale halfway: a narrow range raises contrast but keeps the
  // loud bands above the floor, a wide one shows more noise without flooding.
  float v = 1.0 + (db + 0.5 * (60.0 - u_range)) / u_range;
  if (v <= 0.0) {
    gl_FragColor = vec4(u_color0, 1.0);
    return;
  }
  // Roll off the loudest ink instead of clipping it to a flat core.
  v = v < 0.85 ? v : 0.85 + 0.15 * (1.0 - exp(-(v - 0.85) / 0.15));
  vec3 col = rampOk5(v, u_color0, u_color1, u_color2, u_color3, u_color4,
                     vec3(u_pos1, u_pos2, u_pos3), int(u_space));
  gl_FragColor = vec4(col, 1.0);
}
`;

function palette(name: string) {
  const { colors, pos, space } = PALETTES.find((entry) => entry.name === name)!;
  const [color0, color1, color2, color3, color4] = colors;
  const [pos1, pos2, pos3] = pos;
  return { color0, color1, color2, color3, color4, pos1, pos2, pos3, space };
}

export const sonagraph: ShaderDef = {
  id: "sonagraph",
  name: "Sonagraph",
  fragment,
  buffer: { fragment: bufferFragment, scale: 0.5 },
  params: [
    { type: "float", key: "mode", label: "0 Voice · 1 Birdsong · 2 Abyss", min: 0, max: 2, step: 1, folder: "Mode" },
    { type: "float", key: "syllables", label: "Syllables", min: 3, max: 20, step: 1, folder: "Voice" },
    { type: "float", key: "glide", label: "Glide rate", min: 0.25, max: 2, step: 0.01, folder: "Voice" },
    { type: "float", key: "harmonics", label: "Harmonics", min: 4, max: 30, step: 1, folder: "Voice" },
    { type: "float", key: "tilt", label: "Spectral tilt", min: 0.5, max: 2, step: 0.01, folder: "Voice" },
    { type: "float", key: "formant", label: "Formant strength", min: 0, max: 1, step: 0.01, folder: "Voice" },
    { type: "float", key: "window", label: "Wide → narrow", min: 0, max: 1, step: 0.01, folder: "Analysis" },
    { type: "float", key: "range", label: "Dynamic range (dB)", min: 30, max: 90, step: 1, folder: "Analysis" },
    { type: "float", key: "logAxis", label: "Log axis", min: 0, max: 1, step: 0.01, folder: "Analysis" },
    { type: "float", key: "speckle", label: "Speckle (dB)", min: -60, max: -30, step: 1, folder: "Analysis" },
    ...paletteParams,
    { type: "float", key: "exposure", label: "Exposure", min: 1, max: 4, step: 0.01, folder: "Finish" },
    { type: "float", key: "speed", label: "Speed", min: 0, max: 0.25, step: 0.001, folder: "Finish" },
    { type: "float", key: "seed", label: "Seed", min: 0, max: 100, step: 0.01, folder: "Finish" },
  ],
  presets: {
    Vowels: {
      ...palette("Honey"),
      mode: 0, syllables: 5, glide: 0.84, harmonics: 20, tilt: 0.62, formant: 0.96,
      window: 0.98, range: 59, logAxis: 0.43, speckle: -47, exposure: 3.2, speed: 0.04, seed: 5,
    },
    Starling: {
      ...palette("Matcha"),
      mode: 1, syllables: 7, glide: 1.22, harmonics: 22, tilt: 1.33, formant: 0.36,
      window: 0.47, range: 63, logAxis: 0.15, speckle: -52, exposure: 4, speed: 0.029, seed: 4,
    },
    Sounding: {
      ...palette("Biolume"),
      mode: 2, syllables: 3, glide: 0.88, harmonics: 12, tilt: 0.92, formant: 0.64,
      window: 0.83, range: 61, logAxis: 1, speckle: -38, exposure: 2.7, speed: 0.052, seed: 2,
    },
    Plosives: {
      ...palette("Infrared"),
      mode: 0, syllables: 4, glide: 0.75, harmonics: 24, tilt: 0.83, formant: 1,
      window: 0.02, range: 62, logAxis: 0.18, speckle: -40, exposure: 3.6, speed: 0.045, seed: 7,
    },
  },
};
