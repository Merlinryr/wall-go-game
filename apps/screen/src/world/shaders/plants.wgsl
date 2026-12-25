struct PlantOut {
  @builtin(position) clip: vec4f,
  @location(0) color: vec3f,
}

// Lit per vertex: blades and leaves are smaller than the shading detail they need.
fn plantLight(p: vec3f, n: vec3f, shadow: f32, thin: f32) -> vec3f {
  let v = normalize(u.eye.xyz - p);
  let l = u.sun.xyz;
  let wrap = saturate(dot(n, l) * 0.7 + 0.3);
  let through = pow(saturate(dot(-v, l) * 0.5 + 0.5), 3.0) * thin;
  return lit(p, n, (wrap + through) * shadow);
}

struct Blade {
  @location(0) root: vec4f, // position, height
  @location(1) shape: vec4f, // yaw, width, tint, lean
}

@vertex fn bladeVS(@builtin(vertex_index) i: u32, b: Blade) -> PlantOut {
  if (offScreen(b.root.xyz, 0.6)) { return PlantOut(vec4f(0.0, 0.0, 2.0, 1.0), vec3f(0.0)); }
  let t = f32(i / 2u) / 3.0;
  let side = f32(i & 1u) * 2.0 - 1.0;
  let facing = vec2f(cos(b.shape.x), sin(b.shape.x));
  let wind = gust(b.root.xz);
  let flutter = sin(u.eye.w * 6.0 + b.shape.z * 40.0) * 0.05 * length(wind);
  let lean = facing * (b.shape.w + flutter) + wind * 1.15;
  let h = b.root.w;
  let rise = h * t * (1.0 - 0.28 * min(dot(lean, lean), 2.0) * t);
  let across = vec2f(-facing.y, facing.x) * side * b.shape.y * select(1.0 - 0.45 * t, 0.0, i == 6u);
  let p = b.root.xyz + vec3f(lean.x * h * t * t + across.x, rise, lean.y * h * t * t + across.y);

  let n = normalize(vec3f(lean.x * 0.35, 1.0, lean.y * 0.35));
  let base = meadow(b.root.xz);
  // Gusts flip blades to their pale side
  let sheen = smoothstep(0.25, 0.85, length(wind)) * t;
  let tip = mix(base * 1.65, vec3f(0.62, 0.60, 0.20), 0.28 * b.shape.z + 0.22 * sheen);
  let color = mix(base * 0.36, tip, pow(t, 0.8)) * (0.8 + 0.4 * b.shape.z);
  let shadow = sunFast(b.root.xyz + vec3f(0.0, h * (0.35 + 0.65 * t), 0.0), n, 3.0);
  return PlantOut(u.viewProj * vec4f(p, 1.0), color * plantLight(p, n, shadow, 0.9 * t));
}

struct Leaf {
  @location(0) base: vec4f, // position, size
  @location(1) axis: vec4f, // direction, width
  @location(2) normal: vec4f, // shading normal, sway
  @location(3) color: vec4f, // sRGB, gloss
}

fn leafPoint(i: u32, b: Leaf) -> vec3f {
  let seed = fract(dot(b.base.xyz, vec3f(12.7, 31.1, 7.3)));
  let wind = gust(b.base.xz * 0.6) * b.normal.w;
  let lift = saturate(b.base.y + 0.5);
  let shake = sin(u.eye.w * (3.0 + 2.0 * seed) + seed * 40.0) * 0.18 * b.normal.w * u.light.w;
  let axis = normalize(b.axis.xyz + b.normal.xyz * shake);
  let side = normalize(cross(axis, b.normal.xyz + vec3f(0.013, 0.007, 0.011)));
  // Strip: base, left, right, tip
  let t = array(0.0, 0.45, 0.45, 1.0)[i];
  let s = array(0.0, -0.5, 0.5, 0.0)[i] * b.axis.w;
  // Upright stems and reeds bend from the root
  let bend = vec3f(wind.x, 0.0, wind.y) * (0.16 * lift + 0.25 * t * b.base.w);
  return b.base.xyz + (axis * t + side * s) * b.base.w + bend;
}

@vertex fn leafVS(@builtin(vertex_index) i: u32, b: Leaf) -> PlantOut {
  if (offScreen(b.base.xyz, 1.0)) { return PlantOut(vec4f(0.0, 0.0, 2.0, 1.0), vec3f(0.0)); }
  let p = leafPoint(i, b);
  let n = b.normal.xyz;
  let shadow = sunFast(p + n * 0.10, n, 7.0);
  let v = normalize(u.eye.xyz - p);
  let vein = array(0.82, 0.96, 1.0, 1.14)[i];
  let gloss = b.color.a * specular(n, v, u.sun.xyz, 0.5, 0.04) * shadow * u.sun.w;
  return PlantOut(u.viewProj * vec4f(p, 1.0), srgbToLinear(b.color.rgb) * vein * plantLight(p, n, shadow, 0.55) + SUN * gloss);
}
@vertex fn leafShadowVS(@builtin(vertex_index) i: u32, b: Leaf) -> @builtin(position) vec4f {
  return u.lightViewProj * vec4f(leafPoint(i, b), 1.0);
}

@fragment fn fs(in: PlantOut) -> @location(0) vec4f { return vec4f(in.color, 1.0); }
