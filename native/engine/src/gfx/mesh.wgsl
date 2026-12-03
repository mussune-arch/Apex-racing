// ============================================================
//  APEX motoru — ana yüzey gölgelendiricisi
//  Fiziksel tabanlı (GGX) güneş ışığı + yarım küre ortam ışığı +
//  gökyüzü yansıması + vernik (clearcoat) katmanı + PCF gölge + sis.
//  Çıktı HDR (doğrusal); ton eşleme ayrı geçişte yapılır.
// ============================================================
const PI: f32 = 3.14159265;

struct FrameU {
  view_proj: mat4x4<f32>,
  inv_view_proj: mat4x4<f32>,
  cam_pos: vec4<f32>,
  sun_dir: vec4<f32>,      // xyz: güneşe doğru yön
  sun_color: vec4<f32>,    // rgb: parlaklık
  sky_top: vec4<f32>,
  sky_hor: vec4<f32>,
  ground: vec4<f32>,
  fog: vec4<f32>,          // rgb renk, a yoğunluk
  shadow_mat: mat4x4<f32>,
  params: vec4<f32>,       // x zaman, y pozlama, z gölge texel, w ortam gücü
};
@group(0) @binding(0) var<uniform> F: FrameU;
@group(0) @binding(1) var shadow_tex: texture_depth_2d;
@group(0) @binding(2) var shadow_smp: sampler_comparison;

struct MatU {
  base: vec4<f32>,
  emissive: vec4<f32>,
  pbr: vec4<f32>,    // x pürüzlülük, y metal, z vernik, w alfa kesme
  flags: vec4<f32>,  // x doku var, y ışıksız, z cam, w tint boyası uygula
};
@group(1) @binding(0) var<uniform> M: MatU;
@group(1) @binding(1) var tex: texture_2d<f32>;
@group(1) @binding(2) var smp: sampler;

struct ObjU { model: mat4x4<f32>, tint: vec4<f32>, extra: vec4<f32> };
@group(2) @binding(0) var<uniform> O: ObjU;

struct VIn {
  @location(0) pos: vec3<f32>,
  @location(1) nor: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) col: vec4<f32>,
};
struct VOut {
  @builtin(position) clip: vec4<f32>,
  @location(0) wpos: vec3<f32>,
  @location(1) nor: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) col: vec4<f32>,
};

@vertex
fn vs(v: VIn) -> VOut {
  var o: VOut;
  let w = O.model * vec4<f32>(v.pos, 1.0);
  o.clip = F.view_proj * w;
  o.wpos = w.xyz;
  o.nor = (O.model * vec4<f32>(v.nor, 0.0)).xyz;
  o.uv = v.uv;
  o.col = v.col;
  return o;
}

fn sky_color(d: vec3<f32>, blur: f32) -> vec3<f32> {
  let h = d.y;
  var c = mix(F.sky_hor.rgb, F.sky_top.rgb, pow(clamp(h, 0.0, 1.0), 0.55));
  if (h < 0.0) { c = mix(F.sky_hor.rgb, F.ground.rgb, clamp(-h * 5.0, 0.0, 1.0)); }
  let s = max(dot(d, F.sun_dir.xyz), 0.0);
  let sharp = mix(900.0, 24.0, blur);
  c += F.sun_color.rgb * (pow(s, sharp) * mix(6.0, 0.4, blur) + pow(s, 10.0) * 0.12);
  return c;
}

fn shadow_at(wpos: vec3<f32>, n: vec3<f32>) -> f32 {
  let p = F.shadow_mat * vec4<f32>(wpos + n * 0.06, 1.0);
  let uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  if (uv.x <= 0.0 || uv.x >= 1.0 || uv.y <= 0.0 || uv.y >= 1.0 || p.z >= 1.0) { return 1.0; }
  let t = F.params.z;
  var s = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      s += textureSampleCompareLevel(shadow_tex, shadow_smp, uv + vec2<f32>(f32(x), f32(y)) * t, p.z - 0.0015);
    }
  }
  // kenarlara doğru gölgeyi yumuşakça bırak (gölge haritası sınırı görünmesin)
  let edge = smoothstep(0.0, 0.08, min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y)));
  return mix(1.0, s / 9.0, edge);
}

fn apply_fog(c: vec3<f32>, wpos: vec3<f32>) -> vec3<f32> {
  let d = distance(wpos, F.cam_pos.xyz);
  let f = 1.0 - exp(-d * F.fog.a);
  let v = normalize(wpos - F.cam_pos.xyz);
  let sunGlow = pow(max(dot(v, F.sun_dir.xyz), 0.0), 8.0);
  let fc = F.fog.rgb + F.sun_color.rgb * sunGlow * 0.08;
  return mix(c, fc, clamp(f, 0.0, 1.0));
}

@fragment
fn fs(i: VOut, @builtin(front_facing) ff: bool) -> @location(0) vec4<f32> {
  var base = M.base * i.col;
  if (M.flags.w > 0.5) { base = vec4<f32>(O.tint.rgb, base.a); } else { base = base * O.tint; }
  if (M.flags.x > 0.5) { base = base * textureSample(tex, smp, i.uv); }
  if (M.pbr.w > 0.0 && base.a < M.pbr.w) { discard; }
  if (M.flags.y > 0.5) {
    return vec4<f32>(apply_fog(base.rgb + M.emissive.rgb, i.wpos) * base.a, base.a);
  }
  var n = normalize(i.nor);
  if (!ff) { n = -n; }
  let v = normalize(F.cam_pos.xyz - i.wpos);
  let l = F.sun_dir.xyz;
  let h = normalize(l + v);
  let rough = clamp(M.pbr.x, 0.045, 1.0);
  let metal = clamp(M.pbr.y, 0.0, 1.0);
  let ndl = max(dot(n, l), 0.0);
  let ndv = max(dot(n, v), 0.001);
  let ndh = max(dot(n, h), 0.0);
  let vdh = max(dot(v, h), 0.0);
  let f0 = mix(vec3<f32>(0.04), base.rgb, metal);

  // GGX doğrudan ışık
  let a = rough * rough;
  let a2 = a * a;
  let dd = ndh * ndh * (a2 - 1.0) + 1.0;
  let D = a2 / (PI * dd * dd);
  let k = (rough + 1.0) * (rough + 1.0) / 8.0;
  let G = (ndl / (ndl * (1.0 - k) + k)) * (ndv / (ndv * (1.0 - k) + k));
  let Fs = f0 + (vec3<f32>(1.0) - f0) * pow(1.0 - vdh, 5.0);
  let spec = D * G * Fs / (4.0 * ndl * ndv + 0.0001);
  let kd = (vec3<f32>(1.0) - Fs) * (1.0 - metal);
  let sh = shadow_at(i.wpos, n);
  let sun = F.sun_color.rgb * ndl * sh;
  var col = (kd * base.rgb + spec * PI) * sun;

  // ortam: yarım küre + gökyüzü yansıması
  let amb = F.params.w;
  let hemi = mix(F.ground.rgb, F.sky_top.rgb * 0.8 + F.sky_hor.rgb * 0.2, n.y * 0.5 + 0.5) * amb;
  let ao = mix(0.55, 1.0, sh * 0.5 + 0.5);
  col += kd * base.rgb * hemi * ao;
  let r = reflect(-v, n);
  let fr = f0 + (max(vec3<f32>(1.0 - rough), f0) - f0) * pow(1.0 - ndv, 5.0);
  let occl = mix(0.35, 1.0, clamp(r.y * 3.0 + 0.6, 0.0, 1.0)) * mix(0.6, 1.0, sh);
  let env = sky_color(r, rough) * amb;
  var specEnv = env * fr * occl * (1.0 - rough * 0.6);
  col += specEnv;

  // vernik: boya üzerinde ikinci, keskin yansıma katmanı
  let cc = M.pbr.z;
  if (cc > 0.0) {
    let fc = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
    let dc = 0.0016 / (PI * pow(ndh * ndh * (0.0016 - 1.0) + 1.0, 2.0));
    let ccSpec = sky_color(r, 0.02) * amb * fc * occl + F.sun_color.rgb * dc * 0.25 * ndl * sh;
    col = col * (1.0 - cc * fc) + ccSpec * cc;
    specEnv += ccSpec * cc;
  }
  col += M.emissive.rgb;
  col = apply_fog(col, i.wpos);
  // cam: önceden çarpılmış alfa (yansıma saydamlıkla sönmez)
  if (M.flags.z > 0.5) {
    let al = clamp(base.a + max(fr.r, 0.0) * 0.5, 0.0, 1.0);
    return vec4<f32>((col - specEnv) * al + specEnv, al);
  }
  return vec4<f32>(col * base.a, base.a);
}

