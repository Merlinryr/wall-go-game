struct GroundOut {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) dirt: f32,
  @location(3) depth: f32, // water depth
}

@vertex fn vs(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) mask: vec2f) -> GroundOut {
  return GroundOut(u.viewProj * vec4f(p, 1.0), p, n, mask.x, mix(-1.0, WATER_LEVEL - p.y, mask.y));
}

@fragment fn fs(in: GroundOut) -> @location(0) vec4f {
  let p = in.world.xz;
  let a = noiseTex2(noiseMap, noiseTile, p * 2.3);
  let b = noiseTex2(noiseMap, noiseTile, p * 9.0 + 40.0);
  let pebble = smoothstep(0.70, 0.86, noiseTex2(noiseMap, noiseTile, p * 26.0).r);
  let grass = meadow(p) * (0.42 + 0.25 * b.r);
  var dirt = mix(vec3f(0.25, 0.15, 0.075), vec3f(0.42, 0.28, 0.145), a.r * 0.6 + b.r * 0.4);
  dirt = mix(dirt, vec3f(0.52, 0.42, 0.29), pebble * 0.45);
  let wet = smoothstep(-0.10, 0.02, in.depth);
  let t = smoothstep(0.32, 0.62, in.dirt + (b.g - 0.5) * 0.5);
  let color = mix(grass, dirt, t) * mix(1.0, 0.45, wet);
  let n = normalize(in.normal + vec3f(b.b - 0.5, 0.0, b.a - 0.5) * 0.35);
  let sun = saturate(dot(n, u.sun.xyz)) * sunSoft(in.world, normalize(in.normal), in.clip.xy);
  return vec4f(color * lit(in.world, n, sun), 1.0);
}

// The same mesh, flattened to the water level.
@vertex fn waterVS(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) mask: vec2f) -> GroundOut {
  let flat = vec3f(p.x, WATER_LEVEL, p.z);
  return GroundOut(u.viewProj * vec4f(flat, 1.0), flat, vec3f(0.0, 1.0, 0.0), 0.0, mix(-1.0, WATER_LEVEL - p.y, mask.y));
}

@fragment fn waterFS(in: GroundOut) -> @location(0) vec4f {
  let p = in.world.xz;
  let t = u.eye.w * 0.4266667;
  let w1 = noiseTex2(noiseMap, noiseTile, p * 2.1 + vec2f(1.0, 0.5) * t).rgb - 0.5;
  let w2 = noiseTex2(noiseMap, noiseTile, p * 5.3 - vec2f(1.0, 2.0) * t).gbr - 0.5;
  let n = normalize(vec3f(w1.x * 0.13 + w2.x * 0.08, 1.0, w1.y * 0.13 + w2.y * 0.08));
  let v = normalize(u.eye.xyz - in.world);
  let sun = sunSoft(in.world, n, in.clip.xy);
  let deep = smoothstep(0.02, 0.5, in.depth);
  let body = mix(vec3f(0.07, 0.25, 0.21), vec3f(0.008, 0.075, 0.11), deep);
  let fresnel = 0.03 + 0.97 * pow(1.0 - saturate(dot(n, v)), 5.0);
  let mirror = mix(vec3f(0.42, 0.52, 0.42), SKY * 0.9, saturate(reflect(-v, n).y)) * u.light.x;
  let glint = min(specular(n, v, u.sun.xyz, 0.10, 0.03) * 3.0, 14.0) * smoothstep(0.5, 0.75, w2.z + w1.x + 0.6) * sun;
  let edge = in.depth + (w1.z * 0.05);
  let foam = smoothstep(0.055, 0.02, abs(edge - 0.035 - 0.012 * sin(u.eye.w * 1.4 + p.x * 3.0))) * 0.5;
  let color = body * lit(in.world, n, sun * 0.7) + mirror * (fresnel + 0.05) + SUN * glint + foam * lit(in.world, n, sun) * 0.6;
  return vec4f(color, smoothstep(0.0, 0.03, in.depth) * mix(0.62, 0.94, deep));
}
