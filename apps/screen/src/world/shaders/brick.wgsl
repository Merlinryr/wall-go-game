const STONE = 0u; const ROOF = 1u; const WOOD = 2u; const CLOTH = 3u; const PLASTER = 4u;
const GLOW = 5u; const ROCK = 6u; const GOLD = 7u; const PAD = 8u; const MOSS = 9u;
const CLOTH_SEGMENTS = 6.0;

struct Brick {
  @location(0) at: vec4f, // center, seed
  @location(1) turn: vec4f, // quaternion
  @location(2) size: vec4f, // size, bevel
  @location(3) color: vec4f,
  @location(4) mat: vec4f, // kind, glow, taper, pulse
}
struct BrickOut {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) local: vec3f,
  @location(3) face: vec3f, // normal before rotation: its bend marks the bevels
  @location(4) @interpolate(flat) color: vec4f,
  @location(5) @interpolate(flat) mat: vec4f,
  @location(6) @interpolate(flat) size: vec4f, // size, seed
}

fn rotate(q: vec4f, v: vec3f) -> vec3f {
  return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
}

// Vertex `8 * axis + signBits` of the chamfered box, see `brickIndices`.
fn corner(id: u32, b: Brick) -> array<vec3f, 3> {
  let owner = id >> 3u;
  let bits = vec3f(vec3u(id, id >> 1u, id >> 2u) & vec3u(1u));
  let side = bits * 2.0 - 1.0;
  let axis = vec3f(vec3u(owner) == vec3u(0u, 1u, 2u));
  var p = side * (b.size.xyz * 0.5 - (1.0 - axis) * b.size.w);
  let narrow = 1.0 - b.mat.z * bits.y;
  p = vec3f(p.x * narrow, p.y, p.z * narrow);
  var n = axis * side;
  let kind = u32(b.mat.x);
  if (kind == ROCK) {
    let key = side * 7.0 + b.at.w * 911.0;
    p *= 1.0 + 0.55 * (vec3f(hash13(key), hash13(key + 31.0), hash13(key + 67.0)) - 0.5);
  }
  if (kind == CLOTH) {
    let along = (b.at.w + bits.y) / CLOTH_SEGMENTS;
    let phase = along * 5.0 - u.eye.w * 3.4 + dot(b.at.xz, vec2f(1.7, 2.3));
    p.z += sin(phase) * along * b.size.y * 0.42 * u.light.w;
    n = normalize(n + vec3f(0.0, -cos(phase) * along * 0.75 * u.light.w * side.z * axis.z, 0.0));
  }
  return array(p, n, b.at.xyz + rotate(b.turn, p));
}

@vertex fn shadowVS(@builtin(vertex_index) id: u32, b: Brick) -> @builtin(position) vec4f {
  return u.lightViewProj * vec4f(corner(id, b)[2], 1.0);
}

@vertex fn vs(@builtin(vertex_index) id: u32, b: Brick) -> BrickOut {
  let c = corner(id, b);
  let color = vec4f(srgbToLinear(b.color.rgb), b.color.a);
  return BrickOut(u.viewProj * vec4f(c[2], 1.0), c[2], rotate(b.turn, c[1]), c[0], c[1], color, b.mat, vec4f(b.size.xyz, b.at.w));
}

fn grain(p: vec3f) -> f32 { return noiseTex3(noiseMap, noiseTile, p); }

@fragment fn fs(in: BrickOut) -> @location(0) vec4f {
  let facet = cross(dpdx(in.world), dpdy(in.world));
  let texel = length(fwidth(in.local));
  let v = normalize(u.eye.xyz - in.world);
  let l = u.sun.xyz;
  let kind = u32(in.mat.x);
  let pulse = mix(1.0, 0.72 + 0.28 * u.accent.w, in.mat.w);
  var n = normalize(in.normal);
  var color = in.color.rgb;

  if (kind == PAD) {
    let q = abs(in.local) / (in.size.xyz * 0.5);
    let rim = smoothstep(0.80, 0.90, max(q.x, q.z)) * step(0.5, abs(in.face.y)) + smoothstep(0.72, 0.9, q.y) * step(abs(in.face.y), 0.5);
    let weave = 0.8 + 0.2 * step(0.5, fract((in.world.x + in.world.z) * 7.0 - u.eye.w * 0.25));
    let sun = saturate(l.y) * sunSoft(in.world, n, in.clip.xy);
    let body = color * (lit(in.world, vec3f(0.0, 1.0, 0.0), sun) * 0.8 + in.mat.y * pulse);
    return vec4f(body * (1.0 + rim * 0.5), in.color.a * mix(0.62 * weave, 1.0, saturate(rim)) * pulse);
  }

  let p = in.local + vec3f(in.size.w * 37.0, in.size.w * 91.0, in.size.w * 53.0);
  let broad = grain(p * 5.0 + 3.0);
  let mid = grain(p * 17.0);
  let fine = grain(p * 52.0);
  let bend = normalize(in.face);
  let wear = smoothstep(0.02, 0.22, 1.0 - max(abs(bend.x), max(abs(bend.y), abs(bend.z))));
  let up = saturate(n.y);
  let wild = smoothstep(3.6, 4.4, max(abs(in.world.x), abs(in.world.z))); // the court stays clean
  var roughness = 0.85;
  var f0 = 0.04;
  var emissive = vec3f(0.0);
  var bump = 0.0;
  var moss = 0.0;

  switch kind {
    case ROOF: {
      let t = in.local.y / in.size.y + 0.5;
      color *= mix(0.72, 1.12, smoothstep(0.9, 0.05, t)) * (0.78 + 0.44 * mid) * (0.9 + 0.2 * grain(vec3f(p.x * 60.0, p.y * 6.0, p.z)));
      color = mix(color, color * 1.45 + 0.02, wear * 0.55);
      moss = smoothstep(0.55, 0.82, grain(in.world * 2.1) * 0.75 + broad * 0.35) * 0.7 * wild;
      roughness = 0.62;
      bump = 0.22;
    }
    case WOOD: {
      let long = max(in.size.x, max(in.size.y, in.size.z));
      let stretch = select(vec3f(1.0), vec3f(0.08), in.size.xyz >= vec3f(long - 1e-4));
      let ring = grain(p * 58.0 * stretch);
      color *= (0.6 + 0.65 * ring) * (0.8 + 0.4 * broad);
      color = mix(color, color * 1.6, wear * 0.4);
      roughness = 0.75;
      bump = 0.25;
    }
    case CLOTH: {
      // Gold border and a nested-wall emblem on player or royal color
      let along = (in.size.w + in.local.y / in.size.y + 0.5) / CLOTH_SEGMENTS;
      let across = abs(in.local.x) / (in.size.x * 0.5);
      let q = vec2f(in.local.x, (along - 0.5) * in.size.y * CLOTH_SEGMENTS) / in.size.x;
      let ring = max(abs(q.x), abs(q.y));
      let aa = texel / in.size.x;
      let emblem = smoothstep(0.035 + aa, 0.035, abs(ring - 0.27)) + smoothstep(0.12 + aa, 0.12, abs(q.x) + abs(q.y));
      let border = smoothstep(0.80, 0.84, across) + smoothstep(0.93, 0.95, along);
      let weave = 0.86 + 0.28 * grain(vec3f(in.local.xy * 240.0, 1.0));
      let isBanner = step(0.3, in.size.x);
      color = mix(color * weave, vec3f(0.62, 0.40, 0.09) * weave, saturate(border + emblem) * isBanner);
      roughness = 0.8;
    }
    case PLASTER: {
      color *= 0.86 + 0.24 * broad;
      let bare = smoothstep(0.66, 0.72, grain(in.world * 1.9 + 5.0) * 0.8 + mid * 0.25);
      color = mix(color, vec3f(0.36, 0.25, 0.15) * (0.7 + 0.6 * mid), bare * 0.7);
      color *= mix(0.72, 1.0, smoothstep(-0.5, 0.35, in.local.y));
      bump = 0.12;
    }
    case GLOW: {
      let bars = smoothstep(0.08, 0.14, abs(fract((in.local.x + in.local.y) * 13.0) - 0.5)) * smoothstep(0.08, 0.14, abs(fract((in.local.x - in.local.y) * 13.0) - 0.5));
      let flicker = 0.92 + 0.08 * sin(u.eye.w * 5.0 + in.size.w * 40.0 + in.world.x * 9.0);
      emissive = color * in.mat.y * pulse * flicker * mix(1.0, 0.35 + 0.65 * bars, step(0.12, in.size.y));
    }
    case GOLD: { roughness = 0.28; f0 = 0.75; color *= 0.75 + 0.3 * mid; }
    case MOSS: { color *= 0.6 + 0.7 * mid; n = normalize(n + (vec3f(mid, broad, fine) - 0.5) * 0.7); }
    case ROCK: {
      n = normalize(facet * sign(dot(facet, v)) + n * 0.35 * length(facet));
      color *= (0.72 + 0.36 * broad) * (0.85 + 0.3 * mid);
      moss = smoothstep(0.35, 0.75, n.y * 0.75 + broad * 0.45 - 0.12);
      bump = 0.22;
    }
    default: {
      // Painted stone: broad wash, chipped light edges, pits
      color *= (0.80 + 0.36 * broad) * (0.90 + 0.2 * mid);
      color = mix(color, color * vec3f(1.12, 1.0, 0.84), smoothstep(0.4, 0.8, grain(in.world * 1.3)));
      color = mix(color, color * 1.4 + 0.02, wear * (0.2 + 0.9 * mid));
      color *= 1.0 - 0.38 * smoothstep(0.70, 0.80, fine * 0.6 + mid * 0.4);
      moss = smoothstep(0.62, 0.86, grain(in.world * 1.7 + 9.0) * 0.8 + mid * 0.3 + up * 0.08) * 0.75 * wild;
      emissive = in.color.rgb * in.mat.y;
      bump = 0.3;
    }
  }
  let mossColor = mix(vec3f(0.10, 0.15, 0.025), vec3f(0.24, 0.27, 0.06), fine);
  color = mix(color, mossColor, moss);
  n = normalize(n + (vec3f(mid, fine, grain(p.zxy * 23.0)) - 0.5) * bump);

  let ndl = saturate(dot(n, l));
  let sun = sunSoft(in.world, normalize(in.normal), in.clip.xy);
  // Cloth lets the sun through
  let through = select(0.0, 0.35 * saturate(-dot(in.normal, l)), kind == CLOTH);
  let ambientShine = pow(1.0 - saturate(dot(n, v)), 4.0) * u.light.y * (1.0 - 0.7 * roughness);
  let shine = SUN * u.sun.w * specular(n, v, l, roughness, f0) * ndl * sun + SKY * u.light.x * (ambientShine + f0 * 0.5);
  let tint = select(vec3f(1.0), in.color.rgb * 1.6, kind == GOLD);
  let light = lit(in.world, n, ndl * sun + through);
  return vec4f(max(color * light + shine * tint + emissive, vec3f(0.0)), 1.0);
}
