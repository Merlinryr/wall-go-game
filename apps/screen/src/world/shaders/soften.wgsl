// 4x4 box that removes the interleaved noise of `occlusion.wgsl` and stops at depth edges.
@group(0) @binding(0) var src: texture_2d<f32>;

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let size = vec2i(textureDimensions(src));
  let px = vec2i(in.pos.xy);
  let c = textureLoad(src, px, 0);
  var sum = vec4f(0.0);
  for (var y = -2; y < 2; y++) { for (var x = -2; x < 2; x++) {
    let s = textureLoad(src, clamp(px + vec2i(x, y), vec2i(0), size - 1), 0);
    sum += vec4f(s.r, 0.0, s.b, 1.0) * (1e-3 + saturate(1.0 - abs(s.g - c.g) * 5.0));
  } }
  return vec4f(sum.r / sum.a, c.g, sum.b / sum.a, 1.0);
}
