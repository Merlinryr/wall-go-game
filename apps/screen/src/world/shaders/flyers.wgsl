struct FlyerOut {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) color: vec3f,
  @location(2) light: vec3f,
}

fn quad(i: u32) -> vec2f { return vec2f(f32(i & 1u), f32(i >> 1u)); }
fn random(i: u32, k: u32) -> f32 { return hashFloat(hashPcg(i * 16u + k)); }

// A lazy loop around one flower bed. All rates fit the 600 s clock.
fn flight(i: u32, time: f32) -> vec3f {
  let a = random(i, 0u) * 6.2832;
  let r = 5.0 + 4.0 * random(i, 1u);
  let k = floor(30.0 + 30.0 * random(i, 2u)) * 0.0104720;
  let s = time * k + a * 3.0;
  return vec3f(cos(a) * r + 1.3 * sin(s) + 0.5 * sin(s * 3.0), 0.35 + 0.35 * sin(s * 2.0) + 0.5 * random(i, 3u) + 0.05 * sin(s * 14.0), sin(a) * r + 1.2 * cos(s) + 0.5 * sin(s * 2.0 + 1.0));
}

@vertex fn butterflyVS(@builtin(vertex_index) id: u32, @builtin(instance_index) inst: u32) -> FlyerOut {
  let i = inst / 2u;
  let side = f32(inst & 1u) * 2.0 - 1.0;
  let uv = quad(id);
  let p = flight(i, u.eye.w);
  let ahead = flight(i, u.eye.w + 0.12) - p;
  let forward = normalize(vec3f(ahead.x, 0.0, ahead.z) + vec3f(1e-4, 0.0, 0.0));
  let right = vec3f(-forward.z, 0.0, forward.x);
  let glide = smoothstep(0.2, 0.7, sin(u.eye.w * 1.3 + f32(i) * 2.1));
  let flap = mix(0.35 + 0.95 * sin(u.eye.w * 19.0 + f32(i) * 5.0), 0.35, glide * 0.8);
  let wing = right * side * cos(flap) + vec3f(0.0, sin(flap), 0.0);
  let size = 0.12 + 0.06 * random(i, 4u);
  let world = p + (wing * uv.x + (forward + vec3f(0.0, 0.25, 0.0)) * (uv.y - 0.5)) * size;
  let palette = array(vec3f(0.95, 0.42, 0.06), vec3f(0.10, 0.36, 0.95), vec3f(0.95, 0.88, 0.70), vec3f(0.95, 0.70, 0.10), vec3f(0.80, 0.24, 0.48));
  let n = normalize(cross(forward, wing) * side + vec3f(0.0, 0.6, 0.0));
  let shadow = sunFast(world, vec3f(0.0, 1.0, 0.0), 3.0);
  return FlyerOut(u.viewProj * vec4f(world, 1.0), uv, palette[i % 5u], lit(world, n, (0.45 + 0.55 * abs(dot(n, u.sun.xyz))) * shadow));
}

@fragment fn butterflyFS(in: FlyerOut) -> @location(0) vec4f {
  let p = vec2f(in.uv.x, in.uv.y - 0.5);
  // Fore wing and hind wing
  let a = length((p - vec2f(0.44, 0.17)) * mat2x2f(0.85, 0.52, -0.52, 0.85) / vec2f(0.54, 0.27));
  let b = length((p - vec2f(0.29, -0.23)) / vec2f(0.31, 0.24));
  let d = min(a, b);
  let aa = fwidth(d);
  if (d > 1.0 + aa) { discard; }
  let edge = smoothstep(0.70, 0.84, d);
  let vein = smoothstep(0.05, 0.0, abs(fract(atan2(p.y, p.x) * 2.4) - 0.5)) * 0.5;
  let dots = smoothstep(0.07, 0.04, abs(d - 0.88)) * step(0.6, fract(atan2(p.y, p.x) * 5.0));
  let body = smoothstep(0.07, 0.05, p.x);
  let color = mix(mix(in.color, vec3f(0.018, 0.012, 0.01), max(max(edge, vein), body)), vec3f(0.9), dots * edge);
  return vec4f(color * in.light * 1.15, 1.0);
}

// Pollen in the sun
@vertex fn moteVS(@builtin(vertex_index) id: u32, @builtin(instance_index) i: u32) -> FlyerOut {
  let uv = quad(id) * 2.0 - 1.0;
  let k = vec3f(random(i, 0u), random(i, 1u), random(i, 2u));
  let t = u.eye.w * 0.0104720; // 2 pi / 600
  let drift = vec3f(sin(t * floor(6.0 + 14.0 * k.x) + k.y * 6.0), 0.6 * sin(t * floor(14.0 + 24.0 * k.y) + k.z * 6.0), cos(t * floor(6.0 + 14.0 * k.z) + k.x * 6.0));
  let p = (k - vec3f(0.5, 0.0, 0.5)) * vec3f(22.0, 3.4, 20.0) + drift * vec3f(1.2, 0.5, 1.2);
  let twinkle = pow(0.5 + 0.5 * sin(t * floor(90.0 + 160.0 * k.y) + k.x * 40.0), 3.0);
  let size = 0.014 + 0.016 * k.z;
  let world = p + (normalize(u.rayX.xyz) * uv.x + normalize(u.rayY.xyz) * uv.y) * size;
  return FlyerOut(u.viewProj * vec4f(world, 1.0), uv, SUN * twinkle * sunFast(p, vec3f(0.0, 1.0, 0.0), 2.0), vec3f(1.0));
}
@fragment fn moteFS(in: FlyerOut) -> @location(0) vec4f {
  let glow = saturate(1.0 - dot(in.uv, in.uv));
  return vec4f(in.color * glow * glow * 2.2, 0.0);
}
