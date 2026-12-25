// Shared by every pass that draws the scene. `renderer.ts` puts the Frame struct and the toolkit chunks before it.
@group(1) @binding(0) var shadowMap: texture_depth_2d;
@group(1) @binding(1) var shadowCompare: sampler_comparison;
@group(1) @binding(2) var shadowPoint: sampler;
@group(1) @binding(3) var noiseMap: texture_2d<f32>;
@group(1) @binding(4) var noiseTile: sampler;

const SUN = vec3f(1.0, 0.83, 0.58);
const SKY = vec3f(0.46, 0.62, 0.95);
const BOUNCE = vec3f(0.42, 0.40, 0.22);

// Speeds are multiples of 256 / 600: the noise tile and the clock then wrap together.
fn gust(p: vec2f) -> vec2f {
  let t = u.eye.w * 0.4266667;
  let slow = noiseTex2(noiseMap, noiseTile, p * 0.22 - vec2f(2.0, 1.0) * t).rg;
  let fast = noiseTex2(noiseMap, noiseTile, p * 0.9 - vec2f(4.0, 1.0) * t).ba;
  return ((slow - 0.35) * 1.3 + (fast - 0.5) * 0.35) * u.light.w;
}

fn clouds(p: vec2f) -> f32 {
  let t = u.eye.w * 0.4266667;
  let n = noiseTex2(noiseMap, noiseTile, p * 0.085 + vec2f(0.0, 1.0) * t * 0.5).r * 0.65 + noiseTex2(noiseMap, noiseTile, p * 0.21 + vec2f(1.0) * t * 0.5).g * 0.35;
  return mix(0.4, 1.0, smoothstep(0.26, 0.46, n));
}

fn sunSoft(p: vec3f, n: vec3f, pixel: vec2f) -> f32 {
  if (dot(n, u.sun.xyz) <= 0.0) { return 0.0; }
  // Eight wide probes first: only a penumbra needs the full kernel
  let c = shadowProject(u.lightViewProj, p, n, u.sun.xyz, u.light.z);
  var probe = 0.0;
  for (var i = 0u; i < 8u; i++) {
    probe += textureSampleCompareLevel(shadowMap, shadowCompare, c.xy + vogelDisk(i, 8u, 0.0) * 26.0 / f32(textureDimensions(shadowMap).x), c.z);
  }
  if (probe == 0.0 || probe == 8.0) { return probe / 8.0; }
  return shadowPcss(shadowMap, shadowCompare, shadowPoint, u.lightViewProj, p, n, u.sun.xyz, u.light.z, 420.0, pixel);
}
// Four bilinear taps, for the vertex stage
fn sunFast(p: vec3f, n: vec3f, texels: f32) -> f32 {
  let c = shadowProject(u.lightViewProj, p, n, u.sun.xyz, u.light.z);
  let r = texels / f32(textureDimensions(shadowMap).x);
  var s = 0.0;
  for (var i = 0u; i < 4u; i++) { s += textureSampleCompareLevel(shadowMap, shadowCompare, c.xy + vogelDisk(i, 4u, p.x * 97.0) * r, c.z); }
  let edge = min(min(c.x, 1.0 - c.x), min(c.y, 1.0 - c.y));
  return mix(1.0, s * 0.25, smoothstep(0.0, 0.04, edge));
}
fn offScreen(p: vec3f, margin: f32) -> bool {
  let c = u.viewProj * vec4f(p, 1.0);
  return max(abs(c.x), abs(c.y)) > c.w + margin;
}

// Pools of player color around the active pawns.
fn lampLight(p: vec3f, n: vec3f) -> vec3f {
  var sum = 0.0;
  for (var i = 0; i < 4; i++) {
    let d = u.lamps[i].xyz + vec3f(0.0, 0.35, 0.0) - p;
    let r2 = dot(d, d);
    sum += u.lamps[i].w * (0.35 + 0.65 * saturate(dot(n, normalize(d)))) / (1.0 + 9.0 * r2) * smoothstep(1.7, 0.4, sqrt(r2));
  }
  return srgbToLinear(u.accent.rgb) * sum * u.accent.w;
}

// Diffuse light of the whole scene. `sun` is the N·L term after shadows.
fn lit(p: vec3f, n: vec3f, sun: f32) -> vec3f {
  let sky = mix(BOUNCE, SKY, 0.5 + 0.5 * n.y);
  return SUN * u.sun.w * sun * clouds(p.xz) + sky * u.light.x + lampLight(p, n);
}

fn specular(n: vec3f, v: vec3f, l: vec3f, roughness: f32, f0: f32) -> f32 {
  let h = normalize(v + l + vec3f(0.0, 1e-5, 0.0));
  let ndh = saturate(dot(n, h));
  let ldh = saturate(dot(l, h));
  let a = max(roughness * roughness, 0.02);
  let d = ndh * ndh * (a * a - 1.0) + 1.0;
  let f = f0 + (1.0 - f0) * pow(1.0 - ldh, 5.0);
  return f * a * a / (12.566 * d * d * max(ldh * ldh, 0.1) * (roughness + 0.5));
}

// One source for the meadow color, so blades and ground blend.
fn meadow(p: vec2f) -> vec3f {
  let a = noiseTex2(noiseMap, noiseTile, p * 0.17 + 11.0).r;
  let b = noiseTex2(noiseMap, noiseTile, p * 0.6 + 31.0).g;
  let green = mix(vec3f(0.060, 0.165, 0.030), vec3f(0.175, 0.285, 0.040), smoothstep(0.2, 0.75, a));
  return mix(green, vec3f(0.33, 0.32, 0.075), smoothstep(0.55, 0.95, b * 0.7 + a * 0.4) * 0.6);
}
