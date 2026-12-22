/** Shared GLSL helpers: hashes, gradient noise, fbm. Prepend to fragment shaders. */
export const noiseGLSL = /* glsl */ `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * .1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

// Gradient noise, roughly in [-1, 1].
float gnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 ga = hash22(i) * 2.0 - 1.0;
  vec2 gb = hash22(i + vec2(1.0, 0.0)) * 2.0 - 1.0;
  vec2 gc = hash22(i + vec2(0.0, 1.0)) * 2.0 - 1.0;
  vec2 gd = hash22(i + vec2(1.0, 1.0)) * 2.0 - 1.0;
  float a = dot(ga, f);
  float b = dot(gb, f - vec2(1.0, 0.0));
  float c = dot(gc, f - vec2(0.0, 1.0));
  float d = dot(gd, f - vec2(1.0, 1.0));
  return 1.6 * mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

const mat2 FBM_ROT = mat2(0.80, 0.60, -0.60, 0.80);

// 3-octave fbm, roughly in [-1, 1].
float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    s += a * gnoise(p);
    p = FBM_ROT * p * 2.03 + 11.7;
    a *= 0.5;
  }
  return s / 0.875;
}

// 5-stop palette ramp, v in [0, 1].
vec3 ramp5(float v, vec3 c0, vec3 c1, vec3 c2, vec3 c3, vec3 c4) {
  v = clamp(v, 0.0, 1.0) * 4.0;
  vec3 c = mix(c0, c1, clamp(v, 0.0, 1.0));
  c = mix(c, c2, clamp(v - 1.0, 0.0, 1.0));
  c = mix(c, c3, clamp(v - 2.0, 0.0, 1.0));
  c = mix(c, c4, clamp(v - 3.0, 0.0, 1.0));
  return c;
}
`;
