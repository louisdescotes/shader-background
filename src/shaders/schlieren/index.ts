import { colorGLSL } from "../lib/color.glsl";
import { noiseGLSL } from "../lib/noise.glsl";
import { PALETTES, paletteParams } from "../palettes";
import type { ShaderDef } from "../types";

const bufferFragment = /* glsl */ `
${noiseGLSL}
uniform vec2 uResolution;
uniform float uTime, u_speed, u_seed, u_mode, u_motif;
uniform float u_angle, u_spacing, u_turbulence;

// Each vec4 carries (density, dx, dy, Laplacian) in the plane of the glass.
// The chain rule also differentiates the warp and the rotation of each eddy.
vec4 dc(float v) { return vec4(v, 0., 0., 0.); }
vec4 product(vec4 a, vec4 b) {
  return vec4(a.x*b.x, a.x*b.yz + b.x*a.yz,
              a.x*b.w + b.x*a.w + 2.*dot(a.yz,b.yz));
}
vec4 chain(vec4 x, float f, float df, float ddf) {
  return vec4(f, df*x.yz, df*x.w + ddf*dot(x.yz,x.yz));
}
vec4 wave(vec4 x) {
  return chain(x, sin(x.x), cos(x.x), -sin(x.x));
}
vec4 decay(vec4 x) {
  float e = exp(-x.x);
  return chain(x, e, -e, e);
}
vec4 bell(vec4 x) {
  float v = exp(-x.x*x.x);
  return chain(x, v, -2.*x.x*v, (4.*x.x*x.x-2.)*v);
}

// Quintic value noise has continuous curvature, including at the cell edges.
vec4 smoothCell(vec4 x) {
  float f = fract(x.x), q = f*(f-1.);
  return chain(x, f*f*f*(f*(6.*f-15.)+10.), 30.*q*q, 60.*q*(2.*f-1.));
}
vec4 warp(vec4 x, vec4 y) {
  vec4 sum = vec4(0.);
  float a = 1.;
  for (int i=0; i<3; ++i) {
    vec2 p = floor(vec2(x.x, y.x));
    float l = hash12(p), r = hash12(p+vec2(1.,0.));
    float u = hash12(p+vec2(0.,1.)), v = hash12(p+1.);
    vec4 s = smoothCell(x), t = smoothCell(y);
    sum += a * (dc(l-.5) + (r-l)*s + product(t,dc(u-l)+(l-r-u+v)*s));
    vec4 h = 1.63*x + 1.24*y;
    y = 1.63*y - 1.24*x + dc(3.1);
    x = h + dc(9.4);
    a *= .36;
  }
  return sum;
}

// Limit subpixel Gaussian sheets on small previews. Use the same width
// for the profile and both derivatives.
vec4 sheetBell(vec4 z, float frequency) {
  float pixel = 1. / (min(uResolution.x,uResolution.y)*u_spacing);
  float fp = frequency*pixel;
  float filterScale = inversesqrt(1.+.25*fp*fp*dot(z.yz,z.yz));
  return filterScale*bell((frequency*filterScale)*z);
}

vec4 street(vec4 x, vec4 y, float t) {
  vec4 density = vec4(0.);
  for (int row=0; row<2; ++row) {
    float side = 2.*float(row)-1.;
    vec4 along = x - dc(t*.56 + float(row));
    float id = 2.*floor(.5*along.x);
    for (int j=0; j<2; ++j) {
      float k = id + 2.*float(j);
      vec2 h = hash22(vec2(k + 3.7*u_seed, side));
      float size = .78 + .34*h.x;
      vec4 a = (along - dc(k)) / size;
      vec4 b = (y - dc(side*(.34+.16*h.y))) / size;
      vec4 rr = product(a,a) + product(b,b);
      if (rr.x > 3.) continue;
      // Wind a flattened Gaussian around a low-pressure core. The two
      // staggered rows turn in opposite directions and travel together.
      vec4 theta = side*((8.6 + 2.4*h.y + .5*sin(t+6.*h.x))*decay(2.35*rr) - dc(.52));
      vec4 crossFlow = product(a,wave(theta)) + product(b,wave(theta+dc(1.57079633)));
      vec4 sheet = crossFlow - dc(side*.23);
      density += .005*size*(decay(4.2*rr) + product(decay(3.6*rr),
                    bell(4.4*sheet) + .21*sheetBell(sheet-dc(side*.215),12.)));
    }
  }
  return density;
}

// A finite-thickness compression front. The derivative of the softened step
// x/sqrt(1+x*x) is a peak, its second derivative is a bipolar line pair.
vec4 front(vec4 x) {
  float s = inversesqrt(1.+x.x*x.x);
  return chain(x,x.x*s,s*s*s,-3.*x.x*s*s*s*s*s);
}
vec4 gate(vec4 x) { return .5*(dc(1.)+front(x)); }
vec4 softAbs(vec4 x, float e) {
  float s = sqrt(x.x*x.x+e*e);
  return chain(x, s, x.x/s, e*e/(s*s*s));
}
vec4 reciprocal(vec4 x) {
  float r = 1./x.x;
  return chain(x, r, -r*r, 2.*r*r*r);
}
vec4 root(vec4 x) {
  float r = sqrt(max(x.x,1e-6));
  return chain(x, r, .5/r, -.25/(r*r*r));
}

// Self-warped plane waves at golden-angle headings. Value noise shows its
// lattice once the shadowgraph takes the Laplacian; these waves do not.
vec4 eddies(vec4 x, vec4 y, float k, float gain) {
  vec4 sum = vec4(0.);
  float a = 1.;
  for (int i=0; i<4; ++i) {
    float h = 2.39996*float(i) + .4;
    sum += a*wave(k*(cos(h)*x + sin(h)*y) + dc(1.7*float(i)) + 1.2*sum);
    k *= 1.68;
    a *= gain;
  }
  return sum;
}

// Warm plumes rise from just below the frame: a laminar stem, a sinuous
// section where the puffing instability grows, then a turbulent crown.
// Warm air is thinner, so each plume is a density deficit.
vec4 plume(vec4 x, vec4 y, float t, float u0, float lift, float seed, float size) {
  float base = -.5*uResolution.y/min(uResolution.x,uResolution.y)/u_spacing - .15;
  vec4 h = y - dc(base);
  vec4 hh = product(h,h);
  vec4 rise = gate(10.*h);
  vec4 turbulent = gate(2.4*(h - dc(lift)));
  vec4 sway = product(dc(.02)+.045*hh, wave(2.3*h - dc(2.4*t + seed)))
            + product(.022*hh, wave(4.3*h - dc(3.9*t + 2.*seed)));
  // Value noise for the knife and colour filters, lattice-free waves for
  // the shadowgraph (see eddies below).
  bool shadow = u_mode == 2.;
  vec4 churn = shadow ? .5*eddies(x + dc(seed), y - dc(.55*t), 1.7, .5)
                      : warp(1.9*x + dc(seed), 1.9*(y - dc(.55*t)));
  vec4 u = x - dc(u0) - sway - product(.55*turbulent, churn);
  vec4 fine = shadow ? .25*eddies(x + dc(3.*seed), y - dc(.9*t), 4.6, .5)
                     : warp(5.2*x + dc(3.*seed), 5.2*(y - dc(.9*t)));
  u -= product(.16*turbulent, fine);
  vec4 width = size*(dc(.06) + .08*h + .1*product(turbulent, h-dc(lift)));
  vec4 z = product(u, reciprocal(width));
  vec4 profile = bell(z) + .3*sheetBell(softAbs(z,.05) - dc(1.05), 6.);
  return -product(product(rise, decay(.28*h)), profile);
}

vec4 thermal(vec4 x, vec4 y, float t) {
  float span = .5*min(uResolution.x/min(uResolution.x,uResolution.y), 1.8)/u_spacing;
  vec4 density = vec4(0.);
  // One dominant plume off centre, a smaller one and a faint far one.
  for (int i=0; i<3; ++i) {
    vec2 h = hash22(vec2(float(i)+.5, u_seed+5.4));
    float u0 = span*(i==0 ? -.3 : i==1 ? .38 : .8) + .25*(h.x-.5);
    float lift = (i==0 ? 1.5 : .8) + .6*h.y;
    float weight = i==0 ? .018 : i==1 ? .009 : .0045;
    density += weight*plume(x, y, t, u0, lift, 6.28*h.x, i==0 ? 1.25 : .8);
  }
  return density;
}

// An underexpanded jet leaves the nozzle just off the left edge. Oblique
// shocks cross the core and reflect from the boundary, so each cell holds an
// X and the cells join into diamonds. Cells shorten and weaken downstream
// while the shear layer thickens into eddies. Screech waves run upstream.
vec4 shock(vec4 x, vec4 y, float t) {
  float aspect = max(uResolution.x,uResolution.y)/min(uResolution.x,uResolution.y);
  float x0 = -(.5*aspect+.05)/u_spacing, y0 = -.08/u_spacing;
  vec4 s = x - dc(x0);
  vec4 v = y - dc(y0);
  vec4 on = gate(14.*s);
  vec4 R = .29*(dc(1.)+.075*s);
  vec4 phase = .88*s + .045*product(s,s);
  vec4 f = vec4(fract(phase.x), phase.yzw);
  vec4 tri = softAbs(dc(1.)-2.*f, .035);
  vec4 r = softAbs(v, .02);
  vec4 fade = product(decay(.45*s), on);

  // Diamonds: the denser gas between the crossing shocks.
  vec4 d = r - .94*product(R,tri);
  vec4 cells = .5*(front(d*(1./.028))-dc(1.));
  // A Mach disk spans the first cell where the shocks would meet.
  vec4 m = s - dc(.57);
  vec4 disk = product(bell(m*(1./.03)), dc(1.)-gate((r-dc(.1))*(1./.02)));
  vec4 density = .0042*product(fade, cells) + .0024*product(on,disk);

  // Boundary: it bulges once per cell, then frays with the shear layer.
  vec4 Rb = product(R, dc(1.07)+.07*wave(6.2831853*phase-dc(1.5708)));
  // Value noise reads as crumpled turbulence under a knife edge, but its
  // lattice shows in the Laplacian. The shadowgraph uses smooth waves.
  bool shadow = u_mode == 2.;
  vec4 eddy = shadow ? .45*eddies(x-dc(.85*t), y+dc(7.3), 2.1, .55)
                     : warp(2.4*(x-dc(.85*t)), 2.4*y+dc(7.3));
  vec4 edge = r - Rb - product(dc(.03)+.085*s, eddy);
  vec4 width = dc(.02)+.035*s;
  vec4 inside = .5*(dc(1.)-front(product(edge,reciprocal(width))));
  density -= .0046*product(on,inside);

  vec4 fine = shadow ? .17*eddies(x-dc(1.5*t)+.55*eddy, y+.4*eddy+dc(2.1), 5., .5)
                     : .45*warp(7.*(x-dc(1.5*t)), 7.*y+dc(2.1));
  vec4 layer = bell(product(edge,reciprocal(dc(.05)+.075*s)));
  density += .0034*product(product(fine,layer), product(on,dc(1.)-decay(.45*s)));

  // Screech: faint arcs from the third cell, mostly travelling upstream.
  vec4 dx = x-dc(x0+2.4), dy = v;
  vec4 rr = root(product(dx,dx)+product(dy,dy)+dc(.04));
  vec4 upstream = .5*(dc(1.)-product(dx,reciprocal(rr)));
  vec4 rings = product(bell(1.7*(dc(1.)-wave(9.*rr-dc(3.*t)))), decay(.38*rr));
  density += .0012*product(product(rings,upstream), dc(1.)-inside);
  return density;
}

vec4 glass(vec4 x, vec4 y, float t) {
  vec4 density = vec4(0.);
  float row = floor(y.x);
  for (int i=-1; i<=2; ++i) {
    float k = row+float(i);
    vec2 h = hash22(vec2(k+15.,u_seed+17.));
    vec4 s = (.53+.54*h.y)*x+dc(6.28*h.x+.29*t);
    vec4 z = y-dc(k+.33*h.x) + .42*wave(s) + .13*wave(1.8*s+dc(k));
    vec4 fold = product(z,dc(1.)+.46*wave(s+dc(2.)));
    density += (.56+.62*h.y)*(.013*bell(3.2*z) + .0038*bell(13.*fold)
                + .0013*sheetBell(fold-dc(.14),28.) + .0007*sheetBell(fold-dc(.21),44.));
  }
  return density;
}

void main() {
  vec2 p = (gl_FragCoord.xy-.5*uResolution) / min(uResolution.x,uResolution.y);
  int motif = int(u_motif);
  // Plumes keep rising up the screen; the other motifs follow the long side.
  if (uResolution.y > uResolution.x && motif != 1) p = vec2(p.y,-p.x);
  float tilt = motif == 0 ? .35 : motif == 1 ? .05 : motif == 2 ? .07 : 1.02;
  float t = uTime*u_speed;
  p = mat2(cos(tilt),-sin(tilt),sin(tilt),cos(tilt))*p/u_spacing;
  vec4 x = vec4(p.x,1.,0.,0.), y = vec4(p.y,0.,1.,0.);
  vec4 n = warp(.63*x+dc(u_seed-.18*t), .81*y+dc(3.47+.09*t));
  vec4 m = warp(.45*x+dc(11.9+.11*t), .72*y+dc(u_seed+.04*t));
  float strength = u_turbulence*(motif == 2 ? .24 : motif == 1 ? .3 : 1.);
  x += strength*n;
  y += strength*m;
  vec4 field;
  if (motif == 0) field = street(x,y,t);
  else if (motif == 1) field = thermal(x,y,t);
  else if (motif == 2) field = shock(x,y,t);
  else field = glass(x,y,t);
  float angle = radians(u_angle)-tilt;
  float g = dot(field.yz, vec2(cos(angle),sin(angle)));
  // R16F has one channel. Select the observable before quantisation.
  float lapScale = motif == 0 ? .026 : motif == 1 ? .02 : motif == 2 ? .065 : .032;
  // Colour schlieren needs both gradient components, so it stores the
  // density and differentiates in the main pass.
  float stored = u_mode == 2. ? field.w*lapScale : u_mode == 1. ? field.x : g;
  gl_FragColor = vec4(stored, 0., 0., 1.);
}
`;

const fragment = /* glsl */ `
${noiseGLSL}
${colorGLSL}
uniform vec2 uResolution;
uniform sampler2D uBuffer;
uniform float u_mode, u_motif, u_ground, u_clip, u_sensitivity, u_span;
uniform vec3 u_color0, u_color1, u_color2, u_color3, u_color4;
uniform float u_pos1, u_pos2, u_pos3, u_space;
uniform float u_exposure, u_seed, u_spacing, u_angle;

// Box-filtered clamp with a narrow knee. Beyond it the plateaus are flat.
float knife(float x, float w) {
  float a = abs(x);
  if (w>1.) { a /= w; w = 1./w; }
  float r = clamp(1.+w-a,0.,2.*w);
  return sign(x)*(a < 1.-w ? a : 1.-r*r/(4.*w));
}

// Colour schlieren: a circular filter replaces the knife, so the hue
// follows the direction of the gradient and its strength sets the chroma.
// The ground stays a near-neutral tint of the palette.
vec3 colourSchlieren(vec2 uv, float knifeAngle) {
  vec2 e = 2./uResolution;
  float fx = texture2D(uBuffer, uv+vec2(e.x,0.)).r - texture2D(uBuffer, uv-vec2(e.x,0.)).r;
  float fy = texture2D(uBuffer, uv+vec2(0.,e.y)).r - texture2D(uBuffer, uv-vec2(0.,e.y)).r;
  // Same units as the analytic gradient of the other modes.
  vec2 grad = vec2(fx,fy)*.25*min(uResolution.x,uResolution.y)*u_spacing;
  vec2 k = vec2(cos(knifeAngle),sin(knifeAngle));
  float along = dot(grad,k), across = dot(grad,vec2(-k.y,k.x));
  float strength = u_sensitivity*length(grad)/u_clip;
  // Weak gradients stay on the neutral ground.
  float sat = strength*strength/(1.+strength*strength);
  sat *= u_exposure/(1.+(u_exposure-1.)*sat);
  float c = along/max(length(grad),1e-8);
  float side = across/max(length(grad),1e-8);
  // The filter is the palette laid across the aperture.
  vec3 filterCol = rampOk5(.5+.5*u_span*c, u_color0, u_color1, u_color2, u_color3, u_color4,
                           vec3(u_pos1,u_pos2,u_pos3), int(u_space));
  vec3 groundCol = rampOk5(u_ground, u_color0, u_color1, u_color2, u_color3, u_color4,
                           vec3(u_pos1,u_pos2,u_pos3), int(u_space));
  vec3 g = srgbToOklab(groundCol), f = srgbToOklab(filterCol);
  float h = atan(f.z,f.y) + .9*side*sat;
  float chroma = clamp(length(f.yz)*1.3, .09, .19);
  vec3 lab;
  float relief = along*u_sensitivity/u_clip;
  // A shallow knife-edge relief keeps the lightness-only tone modes legible.
  lab.x = g.x + .17*relief/sqrt(1.+relief*relief) + .02*sat;
  lab.yz = mix(.12*g.yz, chroma*vec2(cos(h),sin(h)), sat);
  return oklabToSrgb(lab);
}

void main() {
  vec2 uv = gl_FragCoord.xy/uResolution;
  if (u_mode == 1.) {
    float a = radians(u_angle) + (uResolution.y > uResolution.x && u_motif != 1. ? 1.5707963 : 0.);
    vec3 col = ditherGrain(colourSchlieren(uv, a), gl_FragCoord.xy, u_seed, 0.);
    gl_FragColor = vec4(clamp(col,0.,1.),1.);
    return;
  }
  float g = texture2D(uBuffer, uv).r;
  float x = u_sensitivity * g / u_clip;
  float w = max(.055, (u_motif == 2. ? .5 : .35)*fwidth(x));
  float signal = knife(x,w);
  // Expose the midtones without moving the zero point or the clip limits.
  signal *= u_exposure / (1. + (u_exposure-1.)*abs(signal));
  float v = u_ground + .5*signal;
  vec3 col = rampOk5(v, u_color0, u_color1, u_color2, u_color3, u_color4,
                     vec3(u_pos1,u_pos2,u_pos3), int(u_space));
  if (abs(signal) < 1.) col = ditherGrain(col,gl_FragCoord.xy,u_seed,0.);
  gl_FragColor = vec4(clamp(col,0.,1.),1.);
}
`;

function palette(name: string) {
  const { colors, pos, space } = PALETTES.find((entry) => entry.name === name)!;
  const [color0, color1, color2, color3, color4] = colors;
  const [pos1, pos2, pos3] = pos;
  return { color0, color1, color2, color3, color4, pos1, pos2, pos3, space };
}

export const schlieren: ShaderDef = {
  id: "schlieren",
  name: "Schlieren Relief",
  fragment,
  buffer: { fragment: bufferFragment, scale: 0.75, maxPreviewSize: 2160 },
  params: [
    { type: "float", key: "mode", label: "Mode (0 Knife · 1 Rainbow · 2 Shadowgraph)", min: 0, max: 2, step: 1, folder: "Mode/Motif" },
    { type: "float", key: "motif", label: "Motif (0 Vortex · 1 Plumes · 2 Jet · 3 Striae)", min: 0, max: 3, step: 1, folder: "Mode/Motif" },
    { type: "float", key: "spacing", label: "Vortex spacing", min: 0.15, max: 0.4, step: 0.005, folder: "Mode/Motif" },
    { type: "float", key: "turbulence", label: "Turbulence", min: 0, max: 0.5, step: 0.01, folder: "Mode/Motif" },
    { type: "float", key: "angle", label: "Knife angle (°)", min: 0, max: 360, step: 1, folder: "Optics" },
    { type: "float", key: "sensitivity", label: "Sensitivity", min: 2, max: 40, step: 0.1, folder: "Optics" },
    { type: "float", key: "clip", label: "Clip range", min: 0.3, max: 1, step: 0.01, folder: "Optics" },
    { type: "float", key: "ground", label: "Ground", min: 0.4, max: 0.6, step: 0.01, folder: "Optics" },
    { type: "float", key: "span", label: "Rainbow span", min: 0.5, max: 1, step: 0.01, folder: "Optics" },
    ...paletteParams,
    { type: "float", key: "exposure", label: "Exposure", min: 0.5, max: 1.5, step: 0.01, folder: "Finish" },
    { type: "float", key: "speed", label: "Speed", min: 0, max: 1, step: 0.01, folder: "Finish" },
    { type: "float", key: "seed", label: "Seed", min: 0, max: 100, step: 0.01, folder: "Finish" },
  ],
  presets: {
    "Karman Wake": {
      ...palette("Sea Glass"),
      mode: 0, motif: 0, spacing: 0.355, turbulence: 0.26,
      angle: 127, sensitivity: 15, clip: 0.83, ground: 0.5, span: 0.82,
      exposure: 1, speed: 0.19, seed: 8,
    },
    "Heat Exchange": {
      ...palette("Solar Jet"),
      mode: 1, motif: 1, spacing: 0.28, turbulence: 0.46,
      angle: 93, sensitivity: 14, clip: 0.9, ground: 0.42, span: 0.68,
      exposure: 1, speed: 0.22, seed: 14,
    },
    "Mach Diamonds": {
      ...palette("Champagne"),
      mode: 0, motif: 2, spacing: 0.275, turbulence: 0.08,
      angle: 120, sensitivity: 14, clip: 0.76, ground: 0.5, span: 0.85,
      exposure: 1, speed: 0.24, seed: 7,
    },
    "Drawn Glass": {
      ...palette("Steel"),
      mode: 0, motif: 3, spacing: 0.23, turbulence: 0.32,
      angle: 146, sensitivity: 12, clip: 0.81, ground: 0.5, span: 0.84,
      exposure: 1, speed: 0.18, seed: 23,
    },
  },
};
