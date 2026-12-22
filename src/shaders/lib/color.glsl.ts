/**
 * Shared colour system. Include AFTER noiseGLSL (uses hash12).
 * Colours are sRGB 0..1 (hex/255). See docs/NOTES.md for when to use which space.
 *
 *   space: 0 = sRGB (matches the reference images best, with bridge stops)
 *          1 = linear light (avoid for ramps)
 *          2 = OKLab (stops close in hue)
 *          3 = OKLCH (big hue jumps, e.g. blue -> pink -> orange without a bridge stop)
 *
 *   rampOk5(v, c0..c4, vec3(p1, p2, p3), space)  5 stops with custom inner positions
 *   rampN(v, cols, pos, n, space)                 up to 8 stops
 *   ditherGrain(col, gl_FragCoord.xy, seed, grain * smoothstep(0.0, 0.3, v))
 */
export const colorGLSL = /* glsl */ `
vec3 srgbToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
vec3 linearToSrgb(vec3 c) {
  c = max(c, 0.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
// Matrices written row-major and applied as v * M (GLSL mat3 ctor is column-major).
const mat3 OK_M1  = mat3(0.4122214708, 0.5363325363, 0.0514459929,
                         0.2119034982, 0.6806995451, 0.1073969566,
                         0.0883024619, 0.2817188376, 0.6299787005);
const mat3 OK_M2  = mat3(0.2104542553, 0.7936177850, -0.0040720468,
                         1.9779984951, -2.4285922050, 0.4505937099,
                         0.0259040371, 0.7827717662, -0.8086757660);
const mat3 OK_M2I = mat3(1.0, 0.3963377774, 0.2158037573,
                         1.0, -0.1055613458, -0.0638541728,
                         1.0, -0.0894841775, -1.2914855480);
const mat3 OK_M1I = mat3(4.0767416621, -3.3077115913, 0.2309699292,
                         -1.2684380046, 2.6097574011, -0.3413193965,
                         -0.0041960863, -0.7034186147, 1.7076147010);
vec3 linearToOklab(vec3 c) {
  vec3 lms = c * OK_M1;
  lms = sign(lms) * pow(abs(lms), vec3(1.0 / 3.0));
  return lms * OK_M2;
}
vec3 oklabToLinear(vec3 lab) {
  vec3 lms = lab * OK_M2I;
  return (lms * lms * lms) * OK_M1I;
}
vec3 srgbToOklab(vec3 c) { return linearToOklab(srgbToLinear(c)); }
vec3 oklabToSrgb(vec3 lab) { return linearToSrgb(oklabToLinear(lab)); }

// Mix two sRGB colours through OKLab. Returns sRGB.
vec3 oklabMix(vec3 a, vec3 b, float t) {
  return oklabToSrgb(mix(srgbToOklab(a), srgbToOklab(b), t));
}
// Mix through OKLCH (shortest hue arc). Near-grey ends borrow the other hue
// so black/white stops don't drag in a random hue. Returns sRGB.
vec3 oklchMix(vec3 a, vec3 b, float t) {
  vec3 A = srgbToOklab(a), B = srgbToOklab(b);
  float ca = length(A.yz), cb = length(B.yz);
  float ha = atan(A.z, A.y), hb = atan(B.z, B.y);
  if (ca < 0.02) ha = hb;
  if (cb < 0.02) hb = ha;
  float dh = mod(hb - ha + 3.14159265, 6.28318531) - 3.14159265;
  float h = ha + dh * t, c = mix(ca, cb, t);
  return oklabToSrgb(vec3(mix(A.x, B.x, t), c * cos(h), c * sin(h)));
}
// space: 0 sRGB, 1 linear light, 2 OKLab, 3 OKLCH
vec3 mixIn(vec3 a, vec3 b, float t, int space) {
  if (space == 0) return mix(a, b, t);
  if (space == 1) return linearToSrgb(mix(srgbToLinear(a), srgbToLinear(b), t));
  if (space == 3) return oklchMix(a, b, t);
  return oklabMix(a, b, t);
}
// 5 stops, inner stop positions p = (p1, p2, p3), 0 < p1 < p2 < p3 < 1.
// Drop-in for ramp5: rampOk5(v, c0..c4, vec3(0.25, 0.5, 0.75), 2).
vec3 rampOk5(float v, vec3 c0, vec3 c1, vec3 c2, vec3 c3, vec3 c4, vec3 p, int space) {
  v = clamp(v, 0.0, 1.0);
  vec3 a = c0, b = c1; float lo = 0.0, hi = p.x;
  if (v > p.x) { a = c1; b = c2; lo = p.x; hi = p.y; }
  if (v > p.y) { a = c2; b = c3; lo = p.y; hi = p.z; }
  if (v > p.z) { a = c3; b = c4; lo = p.z; hi = 1.0; }
  return mixIn(a, b, clamp((v - lo) / max(hi - lo, 1e-5), 0.0, 1.0), space);
}
// N stops (n <= RAMP_MAX) with explicit positions pos[0]=0 .. pos[n-1]=1.
#define RAMP_MAX 8
vec3 rampN(float v, vec3 col[RAMP_MAX], float pos[RAMP_MAX], int n, int space) {
  v = clamp(v, 0.0, 1.0);
  vec3 a = col[0], b = col[1]; float lo = pos[0], hi = pos[1];
  for (int i = 1; i < RAMP_MAX - 1; i++) {
    if (i >= n - 1 || v <= pos[i]) break;
    a = col[i]; b = col[i + 1]; lo = pos[i]; hi = pos[i + 1];
  }
  return mixIn(a, b, clamp((v - lo) / max(hi - lo, 1e-5), 0.0, 1.0), space);
}

// Triangular-PDF dither of +-1 LSB (mean 0, keeps black black) plus optional grain.
// Mask grain to lit areas: grain * smoothstep(0.0, 0.3, v).
vec3 ditherGrain(vec3 srgb, vec2 fragCoord, float seed, float grain) {
  float r1 = hash12(fragCoord + seed * 17.0);
  float r2 = hash12(fragCoord.yx + seed * 31.0 + 7.1);
  return srgb + (r1 + r2 - 1.0) * (1.0 / 255.0 + grain);
}
`;
