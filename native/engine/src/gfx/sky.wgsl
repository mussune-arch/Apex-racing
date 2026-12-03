// APEX motoru — gökyüzü (tam ekran üçgen, kamera ışınından renk)
struct FrameU {
  view_proj: mat4x4<f32>, inv_view_proj: mat4x4<f32>, cam_pos: vec4<f32>, sun_dir: vec4<f32>, sun_color: vec4<f32>,
  sky_top: vec4<f32>, sky_hor: vec4<f32>, ground: vec4<f32>, fog: vec4<f32>, shadow_mat: mat4x4<f32>, params: vec4<f32>,
};
@group(0) @binding(0) var<uniform> F: FrameU;
struct VOut { @builtin(position) clip: vec4<f32>, @location(0) ndc: vec2<f32> };
@vertex
fn vs(@builtin(vertex_index) vi: u32) -> VOut {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  var o: VOut; o.clip = vec4<f32>(p[vi], 0.0, 1.0); o.ndc = p[vi]; return o;
}
fn hash(p: vec2<f32>) -> f32 { return fract(sin(dot(p, vec2<f32>(127.1, 311.7))) * 43758.5453); }
fn noise(p: vec2<f32>) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2<f32>(1.0, 0.0)), u.x), mix(hash(i + vec2<f32>(0.0, 1.0)), hash(i + vec2<f32>(1.0, 1.0)), u.x), u.y);
}
@fragment
fn fs(i: VOut) -> @location(0) vec4<f32> {
  let far = F.inv_view_proj * vec4<f32>(i.ndc, 1.0, 1.0);
  let d = normalize(far.xyz / far.w - F.cam_pos.xyz);
  let h = d.y;
  var c = mix(F.sky_hor.rgb, F.sky_top.rgb, pow(clamp(h, 0.0, 1.0), 0.5));
  if (h < 0.0) { c = mix(F.sky_hor.rgb, F.ground.rgb, clamp(-h * 6.0, 0.0, 1.0)); }
  let s = max(dot(d, F.sun_dir.xyz), 0.0);
  // güneş diski (yumuşak kenar) + hale; diske bakınca göz kamaştırmasın diye sınırlı parlaklık
  c += F.sun_color.rgb * (smoothstep(0.9993, 0.9997, s) * 5.0 + pow(s, 64.0) * 0.35 + pow(s, 6.0) * 0.12);
  // bulutlar: iki katman gürültü, ufka doğru incelir
  if (h > 0.0) {
    let uv = d.xz / (h + 0.12) * 1.4 + vec2<f32>(F.params.x * 0.004, 0.0);
    var n = noise(uv) * 0.5 + noise(uv * 2.3) * 0.3 + noise(uv * 5.1) * 0.2;
    let cov = smoothstep(0.5, 0.85, n) * smoothstep(0.0, 0.25, h) * F.sun_color.w;
    let lit = F.sky_hor.rgb * 0.6 + F.sun_color.rgb * 0.18 * (0.6 + 0.4 * s);
    c = mix(c, lit, cov * 0.75);
  }
  // ufuk sisi
  c = mix(c, F.fog.rgb, (1.0 - smoothstep(0.0, 0.08, abs(h))) * 0.35);
  return vec4<f32>(c, 1.0);
}
