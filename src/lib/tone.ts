import { colorGLSL } from "@/shaders/lib/color.glsl";
import { noiseGLSL } from "@/shaders/lib/noise.glsl";

/**
 * Global tone pass, applied after any shader. Works on OKLab lightness so the
 * shapes keep their perceived value whatever the palette.
 *   0 Couleur      pass-through (the pass is skipped entirely)
 *   1 Noir & blanc grey with the same OKLab L
 *   2 Full noir    black on black: L scaled down by `level`
 *   3 Full blanc   white on white: 1 - L * level (subtle)
 *   4 Encre        ink on paper:   1 - L * level (strong)
 * `tint` brings back some of the palette's hue (0 = pure grey).
 */
export const TONE_MODES: Record<string, number> = {
  Couleur: 0,
  "Noir & blanc": 1,
  "Full noir": 2,
  "Full blanc": 3,
  Encre: 4,
};

/** Default level per mode, applied when the mode changes. */
export const TONE_DEFAULT_LEVEL = [1, 1, 0.28, 0.2, 0.92];

export const toneFragment = /* glsl */ `
uniform sampler2D uInput;
uniform vec2 uResolution;
uniform float uTime;
uniform float uToneMode;
uniform float uToneLevel;
uniform float uToneTint;

${noiseGLSL}
${colorGLSL}

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  vec3 col = texture2D(uInput, uv).rgb;
  vec3 lab = srgbToOklab(clamp(col, 0.0, 1.0));
  float L = lab.x;
  int mode = int(uToneMode + 0.5);

  float L2 = L;
  vec2 ab = lab.yz;
  if (mode == 1) {
    ab *= uToneTint;
  } else if (mode == 2) {
    L2 = L * uToneLevel;
    ab *= uToneTint * (L2 / max(L, 1e-4));
  } else {
    // On white, near-black values (dither, field cut-offs) would show as grey
    // specks and hard rims: a toe (L^1.6) fades them while keeping the cores.
    L2 = 1.0 - pow(L, 1.6) * uToneLevel;
    ab *= uToneTint * 0.6;
  }

  vec3 outCol = oklabToSrgb(vec3(L2, ab));
  outCol = ditherGrain(outCol, gl_FragCoord.xy, fract(uTime), 0.0);
  gl_FragColor = vec4(clamp(outCol, 0.0, 1.0), 1.0);
}
`;
