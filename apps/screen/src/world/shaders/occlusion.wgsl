// Low resolution. r: ambient occlusion, g: view depth, b: sun shafts.
@group(0) @binding(1) var depthMap: texture_depth_multisampled_2d;
@group(0) @binding(2) var shadowMap: texture_depth_2d;
@group(0) @binding(3) var shadowCompare: sampler_comparison;

const TAPS = 14u;
const STEPS = 14u;

fn position(px: vec2i) -> vec3f {
  let size = vec2i(textureDimensions(depthMap));
  let q = clamp(px, vec2i(0), size - 1);
  return viewPosition((vec2f(q) + 0.5) / vec2f(size), viewDepth(textureLoad(depthMap, q, 0)));
}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let px = vec2i(in.uv * u.size.xy);
  let raw = textureLoad(depthMap, px, 0);
  let d = viewDepth(raw);
  let p = position(px);
  // The smaller of the two differences does not cross an edge
  let e = p - position(px - vec2i(1, 0)); let w = position(px + vec2i(1, 0)) - p;
  let s = p - position(px - vec2i(0, 1)); let t = position(px + vec2i(0, 1)) - p;
  let dx = select(w, e, dot(e, e) < dot(w, w));
  let dy = select(t, s, dot(s, s) < dot(t, t));
  let n = normalize(cross(dy, dx));

  let noise = fract(52.9829189 * fract(dot(in.pos.xy, vec2f(0.06711056, 0.00583715))));
  let reach = 0.62;
  let radius = reach / (d * length(u.rayY.xyz)) * 0.5 * u.size.y; // full-resolution pixels
  var ao = 0.0;
  for (var i = 0u; i < TAPS; i++) {
    let a = f32(i) * 2.39996 + noise * 6.2832;
    let r = (f32(i) + 0.5) / f32(TAPS);
    let v = position(px + vec2i(vec2f(cos(a), sin(a)) * r * radius)) - p;
    let vv = dot(v, v);
    ao += max(dot(v, n) - 0.012 - 0.0008 * d, 0.0) / (vv + 0.012) * smoothstep(reach * reach, 0.0, vv) * sqrt(vv + 0.01);
  }
  let open = max(1.0 - 3.4 * ao / f32(TAPS), 0.0);

  // March the last stretch before the surface, where the garden is
  let ray = p - u.eye.xyz;
  let span = min(d * 0.55, 13.0) / d;
  var shaft = 0.0;
  for (var i = 0u; i < STEPS; i++) {
    let q = p - ray * span * (f32(i) + noise) / f32(STEPS);
    let c = u.lightViewProj * vec4f(q, 1.0);
    let inside = step(max(abs(c.x), abs(c.y)), 0.98);
    shaft += mix(0.5, textureSampleCompareLevel(shadowMap, shadowCompare, c.xy * vec2f(0.5, -0.5) + 0.5, c.z - 0.0005), inside) * exp(-max(q.y, 0.0) * 0.45);
  }
  return vec4f(open, d, shaft / f32(STEPS), 1.0);
}
