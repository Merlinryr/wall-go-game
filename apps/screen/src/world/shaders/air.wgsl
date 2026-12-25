// Applies occlusion, haze and shafts. Alpha is the signed blur radius: negative in front of the board, 0 on it.
@group(0) @binding(1) var depthMap: texture_depth_multisampled_2d;
@group(0) @binding(2) var colorMap: texture_2d<f32>;
@group(0) @binding(3) var airMap: texture_2d<f32>;
@group(0) @binding(4) var lin: sampler;

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let d = viewDepth(textureLoad(depthMap, vec2i(in.pos.xy), 0));
  let air = textureSampleLevel(airMap, lin, in.uv, 0.0);
  let open = mix(1.0, air.r, u.air.z);
  var color = textureLoad(colorMap, vec2i(in.pos.xy), 0).rgb;
  color *= mix(vec3f(open), vec3f(1.0), vec3f(0.16, 0.07, 0.10) * (1.0 - open)); // occlusion keeps some bounce color

  let view = normalize(viewPosition(in.uv, 1.0) - u.eye.xyz);
  let toward = saturate(dot(view, u.sun.xyz) * 0.5 + 0.5);
  let haze = mix(vec3f(0.36, 0.46, 0.52), vec3f(0.90, 0.68, 0.42), toward * toward);
  color = mix(color, haze, 1.0 - exp(-max(d - u.focus.y * 0.92, 0.0) * u.air.x));
  color += vec3f(1.0, 0.80, 0.52) * max(air.b - 0.18, 0.0) * u.air.y * (0.35 + toward);

  let far = saturate(max(d - u.focus.y, 0.0) / d * 3.2);
  let near = saturate(max(u.focus.x - d, 0.0) / d * 4.0);
  return vec4f(color, (far - near) * u.air.w);
}
