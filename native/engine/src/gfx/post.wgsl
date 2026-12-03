// APEX motoru — son işlem: parlama (bloom) birleştirme, ACES ton eşleme, vinyet
@group(0) @binding(0) var hdr: texture_2d<f32>;
@group(0) @binding(1) var bloom: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;
struct PostU { p: vec4<f32> }; // x pozlama, y bloom gücü, z vinyet, w doygunluk
@group(0) @binding(3) var<uniform> P: PostU;
struct VOut { @builtin(position) clip: vec4<f32>, @location(0) uv: vec2<f32> };
@vertex
fn vs(@builtin(vertex_index) vi: u32) -> VOut {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  var o: VOut; o.clip = vec4<f32>(p[vi], 0.0, 1.0); o.uv = vec2<f32>(p[vi].x * 0.5 + 0.5, 0.5 - p[vi].y * 0.5); return o;
}
fn aces(x: vec3<f32>) -> vec3<f32> {
  // Narkowicz ACES yaklaşımı
  let a = 2.51; let b = 0.03; let c = 2.43; let d = 0.59; let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}
@fragment
fn fs(i: VOut) -> @location(0) vec4<f32> {
  var c = textureSample(hdr, smp, i.uv).rgb;
  c += textureSample(bloom, smp, i.uv).rgb * P.p.y;
  c = aces(c * P.p.x);
  let l = dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
  c = mix(vec3<f32>(l), c, P.p.w);
  let q = i.uv - 0.5;
  c *= 1.0 - dot(q, q) * P.p.z;
  return vec4<f32>(c, 1.0);
}
// parlak bölgeleri ayıkla + küçült (4 örnekli)
@fragment
fn fs_bright(i: VOut) -> @location(0) vec4<f32> {
  let t = 1.0 / vec2<f32>(textureDimensions(hdr));
  var c = vec3<f32>(0.0);
  c += textureSample(hdr, smp, i.uv + vec2<f32>(-t.x, -t.y)).rgb;
  c += textureSample(hdr, smp, i.uv + vec2<f32>(t.x, -t.y)).rgb;
  c += textureSample(hdr, smp, i.uv + vec2<f32>(-t.x, t.y)).rgb;
  c += textureSample(hdr, smp, i.uv + vec2<f32>(t.x, t.y)).rgb;
  c *= 0.25 * P.p.x;
  let l = max(c.r, max(c.g, c.b));
  let k = max(l - 1.0, 0.0) / max(l, 0.0001);
  return vec4<f32>(min(c * k, vec3<f32>(30.0)), 1.0);
}
// ayrılabilir bulanıklık: P.p.zw = yön * texel
@fragment
fn fs_blur(i: VOut) -> @location(0) vec4<f32> {
  let dir = P.p.zw;
  var c = textureSample(hdr, smp, i.uv).rgb * 0.227027;
  c += textureSample(hdr, smp, i.uv + dir * 1.3846).rgb * 0.316216;
  c += textureSample(hdr, smp, i.uv - dir * 1.3846).rgb * 0.316216;
  c += textureSample(hdr, smp, i.uv + dir * 3.2308).rgb * 0.070270;
  c += textureSample(hdr, smp, i.uv - dir * 3.2308).rgb * 0.070270;
  return vec4<f32>(c, 1.0);
}
