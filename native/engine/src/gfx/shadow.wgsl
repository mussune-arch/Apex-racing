// APEX motoru — gölge haritası geçişi (yalnızca derinlik)
struct ShadowU { light: mat4x4<f32> };
@group(0) @binding(0) var<uniform> S: ShadowU;
struct ObjU { model: mat4x4<f32>, tint: vec4<f32>, extra: vec4<f32> };
@group(1) @binding(0) var<uniform> O: ObjU;
@vertex
fn vs(@location(0) pos: vec3<f32>) -> @builtin(position) vec4<f32> {
  return S.light * O.model * vec4<f32>(pos, 1.0);
}
