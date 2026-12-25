// Golden-angle gather after D. Gustafsson, "Bokeh depth of field in a single pass". Runs at low resolution.
@group(0) @binding(1) var sharp: texture_2d<f32>;
@group(0) @binding(2) var blurred: texture_2d<f32>;
@group(0) @binding(3) var lin: sampler;

const TAPS = 60u;

@fragment fn gather(in: VsOut) -> @location(0) vec4f {
  let widest = max(u.air.w, 1e-4);
  let aspect = vec2f(u.size.y / u.size.x, 1.0);
  let center = textureSampleLevel(sharp, lin, in.uv, 0.0);
  let own = abs(center.a);
  // Most of the board is sharp, with nothing blurred close to it
  var widestNear = own;
  for (var i = 0u; i < 8u; i++) {
    let a = f32(i) * 0.7853982;
    let r = widest * select(0.5, 1.0, (i & 1u) == 0u);
    widestNear = max(widestNear, abs(textureSampleLevel(sharp, lin, in.uv + vec2f(cos(a), sin(a)) * r * aspect, 0.0).a));
  }
  if (widestNear < 0.05 * widest) { return vec4f(center.rgb, 0.0); }
  let spin = fract(52.9829189 * fract(dot(in.pos.xy, vec2f(0.06711056, 0.00583715)))) * 6.2832;
  var color = center.rgb;
  var total = 1.0;
  var front = 0.0;
  for (var i = 1u; i < TAPS; i++) {
    let r = sqrt(f32(i) / f32(TAPS)) * widest;
    let a = f32(i) * 2.39996 + spin;
    let s = textureSampleLevel(sharp, lin, in.uv + vec2f(cos(a), sin(a)) * r * aspect, 0.0);
    // Behind the center, a sample may not spread over sharper pixels
    let size = select(abs(s.a), min(abs(s.a), own * 2.0), s.a > center.a);
    let m = smoothstep(r - 0.12 * widest, r + 0.12 * widest, size);
    color += mix(color / total, min(s.rgb, vec3f(24.0)), m);
    total += 1.0;
    front += m * step(s.a, -0.05 * widest);
  }
  let cover = max(smoothstep(0.06, 0.28, own / widest), saturate(front / f32(TAPS) * 2.5));
  return vec4f(color / total, cover);
}

@fragment fn combine(in: VsOut) -> @location(0) vec4f {
  // 4 bilinear taps hide the last gather noise
  let t = 0.75 / vec2f(textureDimensions(blurred));
  let b = 0.25 * (textureSampleLevel(blurred, lin, in.uv + t, 0.0) + textureSampleLevel(blurred, lin, in.uv - t, 0.0)
    + textureSampleLevel(blurred, lin, in.uv + vec2f(t.x, -t.y), 0.0) + textureSampleLevel(blurred, lin, in.uv - vec2f(t.x, -t.y), 0.0));
  return vec4f(mix(textureSampleLevel(sharp, lin, in.uv, 0.0).rgb, b.rgb, b.a), 1.0);
}
