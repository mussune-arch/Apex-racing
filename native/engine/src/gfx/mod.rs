// ============================================================
//  APEX motoru — çizim motoru (wgpu üstünde)
//  Geçişler: gölge haritası → gökyüzü → opak → saydam (cam) → parlama → ton eşleme → arayüz
// ============================================================
pub mod mesh;
pub mod texture;

use glam::{Mat4, Vec3, Vec4};
use std::num::NonZeroU64;
use std::sync::Arc;
use wgpu::util::DeviceExt;

pub use mesh::{MeshData, Vertex};
pub use texture::TextureData;

use crate::ui::UiBatch;

pub const HDR_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;
pub const DEPTH_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;
const SHADOW_SIZE: u32 = 2048;
const OBJ_STRIDE: u64 = 256;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct MeshId(pub u32);
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct MaterialId(pub u32);
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct TextureId(pub u32);

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Blend {
    Opaque,
    /// alfa kesme (yaprak, çit vb.)
    Mask(f32),
    /// yarı saydam (cam, duman)
    Alpha,
}

#[derive(Clone, Debug)]
pub struct MaterialDesc {
    pub base: [f32; 4],
    pub emissive: [f32; 3],
    pub rough: f32,
    pub metal: f32,
    pub clearcoat: f32,
    pub texture: Option<TextureId>,
    pub blend: Blend,
    pub double_sided: bool,
    pub unlit: bool,
    pub glass: bool,
    /// true: çizimdeki `tint` rengi taban rengin yerine geçer (araç boyası)
    pub paint: bool,
    /// gölge düşürür mü
    pub cast_shadow: bool,
}

impl Default for MaterialDesc {
    fn default() -> Self {
        Self {
            base: [1.0; 4],
            emissive: [0.0; 3],
            rough: 0.6,
            metal: 0.0,
            clearcoat: 0.0,
            texture: None,
            blend: Blend::Opaque,
            double_sided: false,
            unlit: false,
            glass: false,
            paint: false,
            cast_shadow: true,
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Camera {
    pub pos: Vec3,
    pub target: Vec3,
    pub up: Vec3,
    /// dikey görüş açısı (derece)
    pub fov_y: f32,
    pub near: f32,
    pub far: f32,
}

impl Default for Camera {
    fn default() -> Self {
        Self { pos: Vec3::new(0.0, 3.0, -8.0), target: Vec3::ZERO, up: Vec3::Y, fov_y: 62.0, near: 0.1, far: 3000.0 }
    }
}

impl Camera {
    pub fn view(&self) -> Mat4 {
        Mat4::look_at_rh(self.pos, self.target, self.up)
    }
    pub fn proj(&self, aspect: f32) -> Mat4 {
        Mat4::perspective_rh(self.fov_y.to_radians(), aspect, self.near, self.far)
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Environment {
    /// güneşe doğru birim yön
    pub sun_dir: Vec3,
    pub sun_color: Vec3,
    pub sky_top: Vec3,
    pub sky_horizon: Vec3,
    pub ground: Vec3,
    pub fog_color: Vec3,
    pub fog_density: f32,
    pub ambient: f32,
    pub exposure: f32,
    pub bloom: f32,
    pub vignette: f32,
    pub saturation: f32,
    pub clouds: f32,
    /// gölge haritasının ortalandığı nokta ve yarıçapı (m)
    pub shadow_center: Vec3,
    pub shadow_radius: f32,
}

impl Default for Environment {
    fn default() -> Self {
        Self {
            sun_dir: Vec3::new(0.4, 0.75, 0.3).normalize(),
            sun_color: Vec3::new(3.2, 3.0, 2.7),
            sky_top: Vec3::new(0.18, 0.36, 0.78),
            sky_horizon: Vec3::new(0.72, 0.82, 0.95),
            ground: Vec3::new(0.25, 0.24, 0.22),
            fog_color: Vec3::new(0.66, 0.76, 0.9),
            fog_density: 0.0012,
            ambient: 0.9,
            exposure: 1.0,
            bloom: 0.6,
            vignette: 0.7,
            saturation: 1.08,
            clouds: 1.0,
            shadow_center: Vec3::ZERO,
            shadow_radius: 60.0,
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Draw {
    pub mesh: MeshId,
    pub material: MaterialId,
    pub model: Mat4,
    pub tint: Vec4,
}

/// Oyunun her karede doldurduğu sahne açıklaması
#[derive(Default)]
pub struct Frame {
    pub camera: Camera,
    pub env: Environment,
    pub draws: Vec<Draw>,
    pub time: f32,
}

impl Frame {
    pub fn draw(&mut self, mesh: MeshId, material: MaterialId, model: Mat4) {
        self.draws.push(Draw { mesh, material, model, tint: Vec4::ONE });
    }
    pub fn draw_tinted(&mut self, mesh: MeshId, material: MaterialId, model: Mat4, tint: Vec4) {
        self.draws.push(Draw { mesh, material, model, tint });
    }
}

struct GpuMesh {
    vbuf: wgpu::Buffer,
    ibuf: wgpu::Buffer,
    count: u32,
    center: Vec3,
    radius: f32,
}

struct GpuMaterial {
    bind: wgpu::BindGroup,
    blend: Blend,
    double_sided: bool,
    cast_shadow: bool,
}

struct GpuTexture {
    view: wgpu::TextureView,
    _tex: wgpu::Texture,
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct FrameUniform {
    view_proj: [[f32; 4]; 4],
    inv_view_proj: [[f32; 4]; 4],
    cam_pos: [f32; 4],
    sun_dir: [f32; 4],
    sun_color: [f32; 4],
    sky_top: [f32; 4],
    sky_hor: [f32; 4],
    ground: [f32; 4],
    fog: [f32; 4],
    shadow_mat: [[f32; 4]; 4],
    params: [f32; 4],
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct MatUniform {
    base: [f32; 4],
    emissive: [f32; 4],
    pbr: [f32; 4],
    flags: [f32; 4],
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct ObjUniform {
    model: [[f32; 4]; 4],
    tint: [f32; 4],
    extra: [f32; 4],
}

/// ekran boyutuna bağlı hedefler (yeniden boyutlanınca yeniden kurulur)
struct Targets {
    width: u32,
    height: u32,
    msaa_color: wgpu::TextureView,
    depth: wgpu::TextureView,
    hdr: wgpu::TextureView,
    bloom_a: wgpu::TextureView,
    bloom_b: wgpu::TextureView,
    post_final: wgpu::BindGroup,
    post_bright: wgpu::BindGroup,
    post_blur_h: wgpu::BindGroup,
    post_blur_v: wgpu::BindGroup,
    post_bufs: [wgpu::Buffer; 4],
}

pub enum Output {
    Surface { surface: wgpu::Surface<'static>, config: wgpu::SurfaceConfiguration },
    Offscreen { tex: wgpu::Texture },
}

pub struct Renderer {
    pub device: wgpu::Device,
    pub queue: wgpu::Queue,
    pub output: Output,
    pub out_format: wgpu::TextureFormat,
    pub adapter_info: wgpu::AdapterInfo,
    msaa: u32,
    meshes: Vec<GpuMesh>,
    materials: Vec<GpuMaterial>,
    textures: Vec<GpuTexture>,
    white: TextureId,
    frame_buf: wgpu::Buffer,
    frame_bind: wgpu::BindGroup,
    shadow_buf: wgpu::Buffer,
    shadow_bind: wgpu::BindGroup,
    shadow_view: wgpu::TextureView,
    obj_buf: wgpu::Buffer,
    obj_cap: u64,
    obj_bind: wgpu::BindGroup,
    obj_bgl: wgpu::BindGroupLayout,
    mat_bgl: wgpu::BindGroupLayout,
    post_bgl: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
    clamp_sampler: wgpu::Sampler,
    pipe_opaque: wgpu::RenderPipeline,
    pipe_opaque_ds: wgpu::RenderPipeline,
    pipe_alpha: wgpu::RenderPipeline,
    pipe_shadow: wgpu::RenderPipeline,
    pipe_sky: wgpu::RenderPipeline,
    pipe_post: wgpu::RenderPipeline,
    pipe_bright: wgpu::RenderPipeline,
    pipe_blur: wgpu::RenderPipeline,
    sky_bind: Option<wgpu::BindGroup>,
    pub(crate) ui: crate::ui::UiRenderer,
    targets: Targets,
    pub stats: Stats,
    /// çözünürlük ölçeği (performans için iç çizim çözünürlüğü)
    pub scale: f32,
}

#[derive(Default, Clone, Copy, Debug)]
pub struct Stats {
    pub draws: u32,
    pub culled: u32,
    pub triangles: u64,
}

fn mat(m: Mat4) -> [[f32; 4]; 4] {
    m.to_cols_array_2d()
}

impl Renderer {
    /// pencereye bağlı çizim motoru
    pub async fn new_windowed(window: Arc<winit::window::Window>) -> Result<Self, String> {
        let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor { backends: wgpu::Backends::PRIMARY | wgpu::Backends::GL, ..Default::default() });
        let surface = instance.create_surface(window.clone()).map_err(|e| format!("yüzey oluşturulamadı: {e}"))?;
        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions { power_preference: wgpu::PowerPreference::HighPerformance, compatible_surface: Some(&surface), force_fallback_adapter: false })
            .await
            .ok_or("Uygun ekran kartı bulunamadı")?;
        let (device, queue) = Self::device(&adapter).await?;
        let size = window.inner_size();
        let caps = surface.get_capabilities(&adapter);
        let format = caps.formats.iter().copied().find(|f| f.is_srgb()).unwrap_or(caps.formats[0]);
        let present_mode = if caps.present_modes.contains(&wgpu::PresentMode::Fifo) { wgpu::PresentMode::Fifo } else { caps.present_modes[0] };
        let config = wgpu::SurfaceConfiguration {
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            format,
            width: size.width.max(1),
            height: size.height.max(1),
            present_mode,
            desired_maximum_frame_latency: 2,
            alpha_mode: caps.alpha_modes[0],
            view_formats: vec![],
        };
        surface.configure(&device, &config);
        let info = adapter.get_info();
        let msaa = Self::pick_msaa(&adapter);
        Ok(Self::build(device, queue, Output::Surface { surface, config }, format, size.width.max(1), size.height.max(1), info, msaa))
    }

    /// penceresiz çizim (otomatik testler ve ekran görüntüsü için)
    pub async fn new_headless(width: u32, height: u32) -> Result<Self, String> {
        let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor { backends: wgpu::Backends::all(), ..Default::default() });
        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions { power_preference: wgpu::PowerPreference::HighPerformance, compatible_surface: None, force_fallback_adapter: false })
            .await
            .ok_or("Uygun ekran kartı bulunamadı")?;
        let (device, queue) = Self::device(&adapter).await?;
        let format = wgpu::TextureFormat::Rgba8UnormSrgb;
        let tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("offscreen"),
            size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });
        let info = adapter.get_info();
        let msaa = Self::pick_msaa(&adapter);
        Ok(Self::build(device, queue, Output::Offscreen { tex }, format, width, height, info, msaa))
    }

    fn pick_msaa(adapter: &wgpu::Adapter) -> u32 {
        let ok = |f: wgpu::TextureFormat| adapter.get_texture_format_features(f).flags.sample_count_supported(4);
        if ok(HDR_FORMAT) && ok(DEPTH_FORMAT) { 4 } else { 1 }
    }

    async fn device(adapter: &wgpu::Adapter) -> Result<(wgpu::Device, wgpu::Queue), String> {
        let limits = wgpu::Limits::default().using_resolution(adapter.limits());
        adapter
            .request_device(
                &wgpu::DeviceDescriptor { label: Some("apex"), required_features: wgpu::Features::empty(), required_limits: limits, memory_hints: wgpu::MemoryHints::Performance },
                None,
            )
            .await
            .map_err(|e| format!("cihaz açılamadı: {e}"))
    }

    fn build(device: wgpu::Device, queue: wgpu::Queue, output: Output, out_format: wgpu::TextureFormat, w: u32, h: u32, info: wgpu::AdapterInfo, msaa: u32) -> Self {
        let uniform = |binding: u32, vis: wgpu::ShaderStages, dynamic: bool, size: u64| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: vis,
            ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: dynamic, min_binding_size: NonZeroU64::new(size) },
            count: None,
        };
        let tex_entry = |binding: u32| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::FRAGMENT,
            ty: wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false },
            count: None,
        };
        let smp_entry = |binding: u32| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::FRAGMENT,
            ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
            count: None,
        };
        let vf = wgpu::ShaderStages::VERTEX | wgpu::ShaderStages::FRAGMENT;
        let frame_size = std::mem::size_of::<FrameUniform>() as u64;
        let frame_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("frame"),
            entries: &[
                uniform(0, vf, false, frame_size),
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Depth, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry { binding: 2, visibility: wgpu::ShaderStages::FRAGMENT, ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Comparison), count: None },
            ],
        });
        let sky_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("sky"), entries: &[uniform(0, vf, false, frame_size)] });
        let mat_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("material"),
            entries: &[uniform(0, vf, false, std::mem::size_of::<MatUniform>() as u64), tex_entry(1), smp_entry(2)],
        });
        let obj_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("object"), entries: &[uniform(0, vf, true, std::mem::size_of::<ObjUniform>() as u64)] });
        let shadow_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("shadow"), entries: &[uniform(0, wgpu::ShaderStages::VERTEX, false, 64)] });
        let post_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("post"),
            entries: &[tex_entry(0), tex_entry(1), smp_entry(2), uniform(3, wgpu::ShaderStages::FRAGMENT, false, 16)],
        });

        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("repeat"),
            address_mode_u: wgpu::AddressMode::Repeat,
            address_mode_v: wgpu::AddressMode::Repeat,
            address_mode_w: wgpu::AddressMode::Repeat,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::FilterMode::Linear,
            anisotropy_clamp: 16,
            ..Default::default()
        });
        let clamp_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("clamp"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let shadow_smp = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("shadow"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            compare: Some(wgpu::CompareFunction::LessEqual),
            ..Default::default()
        });

        let shadow_tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("shadow map"),
            size: wgpu::Extent3d { width: SHADOW_SIZE, height: SHADOW_SIZE, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: DEPTH_FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let shadow_view = shadow_tex.create_view(&Default::default());

        let frame_buf = device.create_buffer(&wgpu::BufferDescriptor { label: Some("frame"), size: frame_size, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let frame_bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("frame"),
            layout: &frame_bgl,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: frame_buf.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&shadow_view) },
                wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&shadow_smp) },
            ],
        });
        let sky_bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("sky"),
            layout: &sky_bgl,
            entries: &[wgpu::BindGroupEntry { binding: 0, resource: frame_buf.as_entire_binding() }],
        });
        let shadow_buf = device.create_buffer(&wgpu::BufferDescriptor { label: Some("shadow u"), size: 64, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let shadow_bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("shadow"),
            layout: &shadow_bgl,
            entries: &[wgpu::BindGroupEntry { binding: 0, resource: shadow_buf.as_entire_binding() }],
        });
        let obj_cap = 1024;
        let (obj_buf, obj_bind) = Self::make_obj(&device, &obj_bgl, obj_cap);

        // ---- boru hatları
        let mesh_sh = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("mesh"), source: wgpu::ShaderSource::Wgsl(include_str!("mesh.wgsl").into()) });
        let shadow_sh = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("shadow"), source: wgpu::ShaderSource::Wgsl(include_str!("shadow.wgsl").into()) });
        let sky_sh = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("sky"), source: wgpu::ShaderSource::Wgsl(include_str!("sky.wgsl").into()) });
        let post_sh = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("post"), source: wgpu::ShaderSource::Wgsl(include_str!("post.wgsl").into()) });

        let mesh_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("mesh"), bind_group_layouts: &[&frame_bgl, &mat_bgl, &obj_bgl], push_constant_ranges: &[] });
        let vlayout = Vertex::layout();
        let depth_state = |write: bool| wgpu::DepthStencilState {
            format: DEPTH_FORMAT,
            depth_write_enabled: write,
            depth_compare: wgpu::CompareFunction::Less,
            stencil: Default::default(),
            bias: Default::default(),
        };
        let mk_mesh = |cull: Option<wgpu::Face>, blend: Option<wgpu::BlendState>, write: bool, label: &str| {
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(label),
                layout: Some(&mesh_layout),
                vertex: wgpu::VertexState { module: &mesh_sh, entry_point: Some("vs"), compilation_options: Default::default(), buffers: &[vlayout.clone()] },
                primitive: wgpu::PrimitiveState { cull_mode: cull, front_face: wgpu::FrontFace::Ccw, ..Default::default() },
                depth_stencil: Some(depth_state(write)),
                multisample: wgpu::MultisampleState { count: msaa, mask: !0, alpha_to_coverage_enabled: false },
                fragment: Some(wgpu::FragmentState {
                    module: &mesh_sh,
                    entry_point: Some("fs"),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState { format: HDR_FORMAT, blend, write_mask: wgpu::ColorWrites::ALL })],
                }),
                multiview: None,
                cache: None,
            })
        };
        let premul = wgpu::BlendState {
            color: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::One, dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha, operation: wgpu::BlendOperation::Add },
            alpha: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::One, dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha, operation: wgpu::BlendOperation::Add },
        };
        let pipe_opaque = mk_mesh(Some(wgpu::Face::Back), None, true, "opaque");
        let pipe_opaque_ds = mk_mesh(None, None, true, "opaque ds");
        let pipe_alpha = mk_mesh(None, Some(premul), false, "alpha");

        let shadow_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("shadow"), bind_group_layouts: &[&shadow_bgl, &obj_bgl], push_constant_ranges: &[] });
        let pipe_shadow = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("shadow"),
            layout: Some(&shadow_layout),
            vertex: wgpu::VertexState { module: &shadow_sh, entry_point: Some("vs"), compilation_options: Default::default(), buffers: &[vlayout.clone()] },
            primitive: wgpu::PrimitiveState { cull_mode: None, ..Default::default() },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT,
                depth_write_enabled: true,
                depth_compare: wgpu::CompareFunction::Less,
                stencil: Default::default(),
                bias: wgpu::DepthBiasState { constant: 2, slope_scale: 2.0, clamp: 0.0 },
            }),
            multisample: Default::default(),
            fragment: None,
            multiview: None,
            cache: None,
        });
        let sky_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("sky"), bind_group_layouts: &[&sky_bgl], push_constant_ranges: &[] });
        let pipe_sky = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("sky"),
            layout: Some(&sky_layout),
            vertex: wgpu::VertexState { module: &sky_sh, entry_point: Some("vs"), compilation_options: Default::default(), buffers: &[] },
            primitive: Default::default(),
            depth_stencil: Some(wgpu::DepthStencilState { format: DEPTH_FORMAT, depth_write_enabled: false, depth_compare: wgpu::CompareFunction::Always, stencil: Default::default(), bias: Default::default() }),
            multisample: wgpu::MultisampleState { count: msaa, mask: !0, alpha_to_coverage_enabled: false },
            fragment: Some(wgpu::FragmentState {
                module: &sky_sh,
                entry_point: Some("fs"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState { format: HDR_FORMAT, blend: None, write_mask: wgpu::ColorWrites::ALL })],
            }),
            multiview: None,
            cache: None,
        });
        let post_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("post"), bind_group_layouts: &[&post_bgl], push_constant_ranges: &[] });
        let mk_post = |entry: &str, fmt: wgpu::TextureFormat| {
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(entry),
                layout: Some(&post_layout),
                vertex: wgpu::VertexState { module: &post_sh, entry_point: Some("vs"), compilation_options: Default::default(), buffers: &[] },
                primitive: Default::default(),
                depth_stencil: None,
                multisample: Default::default(),
                fragment: Some(wgpu::FragmentState {
                    module: &post_sh,
                    entry_point: Some(entry),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState { format: fmt, blend: None, write_mask: wgpu::ColorWrites::ALL })],
                }),
                multiview: None,
                cache: None,
            })
        };
        let pipe_post = mk_post("fs", out_format);
        let pipe_bright = mk_post("fs_bright", HDR_FORMAT);
        let pipe_blur = mk_post("fs_blur", HDR_FORMAT);

        let ui = crate::ui::UiRenderer::new(&device, &queue, out_format);
        let targets = Self::make_targets(&device, &post_bgl, &clamp_sampler, w, h, msaa);
        let mut r = Self {
            device,
            queue,
            output,
            out_format,
            adapter_info: info,
            msaa,
            meshes: Vec::new(),
            materials: Vec::new(),
            textures: Vec::new(),
            white: TextureId(0),
            frame_buf,
            frame_bind,
            shadow_buf,
            shadow_bind,
            shadow_view,
            obj_buf,
            obj_cap,
            obj_bind,
            obj_bgl,
            mat_bgl,
            post_bgl,
            sampler,
            clamp_sampler,
            pipe_opaque,
            pipe_opaque_ds,
            pipe_alpha,
            pipe_shadow,
            pipe_sky,
            pipe_post,
            pipe_bright,
            pipe_blur,
            sky_bind: None,
            ui,
            targets,
            stats: Stats::default(),
            scale: 1.0,
        };
        r.sky_bind = Some(sky_bind);
        r.white = r.create_texture(&TextureData::solid([255, 255, 255, 255]), true);
        r
    }

    fn make_obj(device: &wgpu::Device, bgl: &wgpu::BindGroupLayout, cap: u64) -> (wgpu::Buffer, wgpu::BindGroup) {
        let buf = device.create_buffer(&wgpu::BufferDescriptor { label: Some("objects"), size: cap * OBJ_STRIDE, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("objects"),
            layout: bgl,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: wgpu::BindingResource::Buffer(wgpu::BufferBinding { buffer: &buf, offset: 0, size: NonZeroU64::new(std::mem::size_of::<ObjUniform>() as u64) }),
            }],
        });
        (buf, bind)
    }

    fn make_targets(device: &wgpu::Device, post_bgl: &wgpu::BindGroupLayout, smp: &wgpu::Sampler, w: u32, h: u32, msaa: u32) -> Targets {
        let tex = |label: &str, w: u32, h: u32, fmt: wgpu::TextureFormat, samples: u32, sampled: bool| {
            let mut usage = wgpu::TextureUsages::RENDER_ATTACHMENT;
            if sampled {
                usage |= wgpu::TextureUsages::TEXTURE_BINDING;
            }
            device
                .create_texture(&wgpu::TextureDescriptor {
                    label: Some(label),
                    size: wgpu::Extent3d { width: w.max(1), height: h.max(1), depth_or_array_layers: 1 },
                    mip_level_count: 1,
                    sample_count: samples,
                    dimension: wgpu::TextureDimension::D2,
                    format: fmt,
                    usage,
                    view_formats: &[],
                })
                .create_view(&Default::default())
        };
        let msaa_color = tex("msaa", w, h, HDR_FORMAT, msaa, false);
        let depth = tex("depth", w, h, DEPTH_FORMAT, msaa, false);
        let hdr = tex("hdr", w, h, HDR_FORMAT, 1, true);
        let (bw, bh) = ((w / 4).max(1), (h / 4).max(1));
        let bloom_a = tex("bloom a", bw, bh, HDR_FORMAT, 1, true);
        let bloom_b = tex("bloom b", bw, bh, HDR_FORMAT, 1, true);
        let mkbuf = || device.create_buffer(&wgpu::BufferDescriptor { label: Some("post u"), size: 16, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let bufs = [mkbuf(), mkbuf(), mkbuf(), mkbuf()];
        let bg = |a: &wgpu::TextureView, b: &wgpu::TextureView, buf: &wgpu::Buffer| {
            device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("post"),
                layout: post_bgl,
                entries: &[
                    wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(a) },
                    wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(b) },
                    wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(smp) },
                    wgpu::BindGroupEntry { binding: 3, resource: buf.as_entire_binding() },
                ],
            })
        };
        let post_final = bg(&hdr, &bloom_a, &bufs[0]);
        let post_bright = bg(&hdr, &bloom_b, &bufs[1]);
        let post_blur_h = bg(&bloom_a, &hdr, &bufs[2]);
        let post_blur_v = bg(&bloom_b, &hdr, &bufs[3]);
        Targets { width: w, height: h, msaa_color, depth, hdr, bloom_a, bloom_b, post_final, post_bright, post_blur_h, post_blur_v, post_bufs: bufs }
    }

    /// ekran (çıktı) boyutu
    pub fn size(&self) -> (u32, u32) {
        match &self.output {
            Output::Surface { config, .. } => (config.width, config.height),
            Output::Offscreen { tex, .. } => (tex.width(), tex.height()),
        }
    }

    pub fn resize(&mut self, w: u32, h: u32) {
        if w == 0 || h == 0 {
            return;
        }
        if let Output::Surface { surface, config } = &mut self.output {
            config.width = w;
            config.height = h;
            surface.configure(&self.device, config);
        }
    }

    fn ensure_targets(&mut self) {
        let (w, h) = self.size();
        let iw = ((w as f32 * self.scale).round() as u32).max(1);
        let ih = ((h as f32 * self.scale).round() as u32).max(1);
        if self.targets.width != iw || self.targets.height != ih {
            self.targets = Self::make_targets(&self.device, &self.post_bgl, &self.clamp_sampler, iw, ih, self.msaa);
        }
    }

    // ---------------- kaynaklar
    pub fn create_mesh(&mut self, data: &MeshData) -> MeshId {
        let vbuf = self.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("vb"), contents: bytemuck::cast_slice(&data.vertices), usage: wgpu::BufferUsages::VERTEX });
        let ibuf = self.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("ib"), contents: bytemuck::cast_slice(&data.indices), usage: wgpu::BufferUsages::INDEX });
        let (center, radius) = data.bounds();
        self.meshes.push(GpuMesh { vbuf, ibuf, count: data.indices.len() as u32, center, radius });
        MeshId(self.meshes.len() as u32 - 1)
    }

    pub fn create_texture(&mut self, data: &TextureData, srgb: bool) -> TextureId {
        let fmt = if srgb { wgpu::TextureFormat::Rgba8UnormSrgb } else { wgpu::TextureFormat::Rgba8Unorm };
        let mips = data.mip_chain();
        let tex = self.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("tex"),
            size: wgpu::Extent3d { width: data.width, height: data.height, depth_or_array_layers: 1 },
            mip_level_count: mips.len() as u32,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: fmt,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        for (level, m) in mips.iter().enumerate() {
            self.queue.write_texture(
                wgpu::TexelCopyTextureInfo { texture: &tex, mip_level: level as u32, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
                &m.pixels,
                wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(4 * m.width), rows_per_image: Some(m.height) },
                wgpu::Extent3d { width: m.width, height: m.height, depth_or_array_layers: 1 },
            );
        }
        let view = tex.create_view(&Default::default());
        self.textures.push(GpuTexture { view, _tex: tex });
        TextureId(self.textures.len() as u32 - 1)
    }

    pub fn create_material(&mut self, d: &MaterialDesc) -> MaterialId {
        let cutoff = if let Blend::Mask(c) = d.blend { c } else { 0.0 };
        let u = MatUniform {
            base: d.base,
            emissive: [d.emissive[0], d.emissive[1], d.emissive[2], 0.0],
            pbr: [d.rough, d.metal, d.clearcoat, cutoff],
            flags: [d.texture.is_some() as u32 as f32, d.unlit as u32 as f32, d.glass as u32 as f32, d.paint as u32 as f32],
        };
        let buf = self.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("mat"), contents: bytemuck::bytes_of(&u), usage: wgpu::BufferUsages::UNIFORM });
        let tex = d.texture.unwrap_or(self.white);
        let bind = self.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("mat"),
            layout: &self.mat_bgl,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: buf.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&self.textures[tex.0 as usize].view) },
                wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&self.sampler) },
            ],
        });
        self.materials.push(GpuMaterial { bind, blend: d.blend, double_sided: d.double_sided || d.glass, cast_shadow: d.cast_shadow && !d.glass && !d.unlit });
        MaterialId(self.materials.len() as u32 - 1)
    }

    // ---------------- çizim
    pub fn render(&mut self, frame: &Frame, ui: &UiBatch) -> Result<(), String> {
        self.ensure_targets();
        let (iw, ih) = (self.targets.width, self.targets.height);
        let aspect = iw as f32 / ih as f32;
        let cam = &frame.camera;
        let view = cam.view();
        let proj = cam.proj(aspect);
        let vp = proj * view;
        let env = &frame.env;

        // güneş gölge matrisi: odak noktasına ortalanmış ortografik, texel'e kilitli (kayarken titremez)
        let sd = env.sun_dir.normalize();
        let r = env.shadow_radius;
        let up = if sd.y.abs() > 0.95 { Vec3::Z } else { Vec3::Y };
        let lview0 = Mat4::look_at_rh(Vec3::ZERO, -sd, up);
        let texel = 2.0 * r / SHADOW_SIZE as f32;
        let mut c = lview0.transform_point3(env.shadow_center);
        c.x = (c.x / texel).floor() * texel;
        c.y = (c.y / texel).floor() * texel;
        let center = lview0.inverse().transform_point3(c);
        let lview = Mat4::look_at_rh(center + sd * 400.0, center, up);
        let lproj = Mat4::orthographic_rh(-r, r, -r, r, 1.0, 800.0);
        let light = lproj * lview;

        let fu = FrameUniform {
            view_proj: mat(vp),
            inv_view_proj: mat(vp.inverse()),
            cam_pos: [cam.pos.x, cam.pos.y, cam.pos.z, 1.0],
            sun_dir: [sd.x, sd.y, sd.z, 0.0],
            sun_color: [env.sun_color.x, env.sun_color.y, env.sun_color.z, env.clouds],
            sky_top: [env.sky_top.x, env.sky_top.y, env.sky_top.z, 0.0],
            sky_hor: [env.sky_horizon.x, env.sky_horizon.y, env.sky_horizon.z, 0.0],
            ground: [env.ground.x, env.ground.y, env.ground.z, 0.0],
            fog: [env.fog_color.x, env.fog_color.y, env.fog_color.z, env.fog_density],
            shadow_mat: mat(light),
            params: [frame.time, env.exposure, 1.0 / SHADOW_SIZE as f32, env.ambient],
        };
        self.queue.write_buffer(&self.frame_buf, 0, bytemuck::bytes_of(&fu));
        self.queue.write_buffer(&self.shadow_buf, 0, bytemuck::bytes_of(&mat(light)));

        // ---- görünürlük + nesne verileri
        let planes = frustum_planes(vp);
        let lplanes = frustum_planes(light);
        let n = frame.draws.len() as u64;
        if n > self.obj_cap {
            let mut cap = self.obj_cap;
            while cap < n {
                cap *= 2;
            }
            let (b, g) = Self::make_obj(&self.device, &self.obj_bgl, cap);
            self.obj_buf = b;
            self.obj_bind = g;
            self.obj_cap = cap;
        }
        let mut objdata = vec![0u8; (n * OBJ_STRIDE) as usize];
        let mut visible: Vec<(u32, bool, bool)> = Vec::with_capacity(frame.draws.len()); // (indeks, kamerada, gölgede)
        let mut stats = Stats::default();
        for (i, d) in frame.draws.iter().enumerate() {
            let m = &self.meshes[d.mesh.0 as usize];
            let wc = d.model.transform_point3(m.center);
            let sc = d.model.x_axis.truncate().length().max(d.model.y_axis.truncate().length()).max(d.model.z_axis.truncate().length());
            let rad = m.radius * sc;
            let in_cam = sphere_visible(&planes, wc, rad);
            let gm = &self.materials[d.material.0 as usize];
            let in_shadow = gm.cast_shadow && sphere_visible(&lplanes, wc, rad);
            if !in_cam {
                stats.culled += 1;
            }
            if in_cam || in_shadow {
                let ou = ObjUniform { model: mat(d.model), tint: d.tint.to_array(), extra: [0.0; 4] };
                let o = i * OBJ_STRIDE as usize;
                objdata[o..o + std::mem::size_of::<ObjUniform>()].copy_from_slice(bytemuck::bytes_of(&ou));
                visible.push((i as u32, in_cam, in_shadow));
            }
        }
        if n > 0 {
            self.queue.write_buffer(&self.obj_buf, 0, &objdata);
        }

        let mut enc = self.device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("frame") });
        // ---- gölge
        {
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("shadow"),
                color_attachments: &[],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &self.shadow_view,
                    depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(1.0), store: wgpu::StoreOp::Store }),
                    stencil_ops: None,
                }),
                timestamp_writes: None,
                occlusion_query_set: None,
            });
            pass.set_pipeline(&self.pipe_shadow);
            pass.set_bind_group(0, &self.shadow_bind, &[]);
            for &(i, _, sh) in &visible {
                if !sh {
                    continue;
                }
                let d = &frame.draws[i as usize];
                let m = &self.meshes[d.mesh.0 as usize];
                pass.set_bind_group(1, &self.obj_bind, &[(i as u64 * OBJ_STRIDE) as u32]);
                pass.set_vertex_buffer(0, m.vbuf.slice(..));
                pass.set_index_buffer(m.ibuf.slice(..), wgpu::IndexFormat::Uint32);
                pass.draw_indexed(0..m.count, 0, 0..1);
            }
        }
        // ---- sahne (HDR, MSAA)
        {
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("scene"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &self.targets.msaa_color,
                    resolve_target: Some(&self.targets.hdr),
                    ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::BLACK), store: wgpu::StoreOp::Discard },
                })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &self.targets.depth,
                    depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(1.0), store: wgpu::StoreOp::Discard }),
                    stencil_ops: None,
                }),
                timestamp_writes: None,
                occlusion_query_set: None,
            });
            pass.set_pipeline(&self.pipe_sky);
            pass.set_bind_group(0, self.sky_bind.as_ref().unwrap(), &[]);
            pass.draw(0..3, 0..1);

            // opak: malzemeye göre sırala (bağlama değişimi az olsun)
            let mut opaque: Vec<u32> = Vec::new();
            let mut alpha: Vec<(f32, u32)> = Vec::new();
            for &(i, cam_vis, _) in &visible {
                if !cam_vis {
                    continue;
                }
                let d = &frame.draws[i as usize];
                let mt = &self.materials[d.material.0 as usize];
                if mt.blend == Blend::Alpha {
                    let m = &self.meshes[d.mesh.0 as usize];
                    let wc = d.model.transform_point3(m.center);
                    alpha.push((wc.distance_squared(cam.pos), i));
                } else {
                    opaque.push(i);
                }
            }
            opaque.sort_by_key(|&i| {
                let d = &frame.draws[i as usize];
                let mt = &self.materials[d.material.0 as usize];
                ((mt.double_sided as u64) << 40) | ((d.material.0 as u64) << 20) | d.mesh.0 as u64
            });
            alpha.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
            pass.set_bind_group(0, &self.frame_bind, &[]);
            let mut cur_pipe = 0u8;
            let mut cur_mat = u32::MAX;
            let mut cur_mesh = u32::MAX;
            for (k, i) in opaque.iter().copied().chain(alpha.iter().map(|a| a.1)).enumerate() {
                let d = &frame.draws[i as usize];
                let mt = &self.materials[d.material.0 as usize];
                let want = if k >= opaque.len() { 3 } else if mt.double_sided { 2 } else { 1 };
                if want != cur_pipe {
                    pass.set_pipeline(match want {
                        1 => &self.pipe_opaque,
                        2 => &self.pipe_opaque_ds,
                        _ => &self.pipe_alpha,
                    });
                    cur_pipe = want;
                }
                if d.material.0 != cur_mat {
                    pass.set_bind_group(1, &mt.bind, &[]);
                    cur_mat = d.material.0;
                }
                let m = &self.meshes[d.mesh.0 as usize];
                if d.mesh.0 != cur_mesh {
                    pass.set_vertex_buffer(0, m.vbuf.slice(..));
                    pass.set_index_buffer(m.ibuf.slice(..), wgpu::IndexFormat::Uint32);
                    cur_mesh = d.mesh.0;
                }
                pass.set_bind_group(2, &self.obj_bind, &[(i as u64 * OBJ_STRIDE) as u32]);
                pass.draw_indexed(0..m.count, 0, 0..1);
                stats.draws += 1;
                stats.triangles += m.count as u64 / 3;
            }
        }
        // ---- parlama (bloom): parlak kısımları ¼ çözünürlükte ayıkla, iki yönde bulanıklaştır
        let t = &self.targets;
        let (bw, bh) = ((iw / 4).max(1) as f32, (ih / 4).max(1) as f32);
        self.queue.write_buffer(&t.post_bufs[0], 0, bytemuck::cast_slice(&[env.exposure, env.bloom, env.vignette * 0.9, env.saturation]));
        self.queue.write_buffer(&t.post_bufs[1], 0, bytemuck::cast_slice(&[env.exposure, 0.0, 0.0, 0.0]));
        self.queue.write_buffer(&t.post_bufs[2], 0, bytemuck::cast_slice(&[0.0f32, 0.0, 1.0 / bw, 0.0]));
        self.queue.write_buffer(&t.post_bufs[3], 0, bytemuck::cast_slice(&[0.0f32, 0.0, 0.0, 1.0 / bh]));
        let post_pass = |enc: &mut wgpu::CommandEncoder, target: &wgpu::TextureView, pipe: &wgpu::RenderPipeline, bind: &wgpu::BindGroup| {
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("post"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment { view: target, resolve_target: None, ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::BLACK), store: wgpu::StoreOp::Store } })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
            });
            pass.set_pipeline(pipe);
            pass.set_bind_group(0, bind, &[]);
            pass.draw(0..3, 0..1);
        };
        post_pass(&mut enc, &t.bloom_a, &self.pipe_bright, &t.post_bright);
        post_pass(&mut enc, &t.bloom_b, &self.pipe_blur, &t.post_blur_h);
        post_pass(&mut enc, &t.bloom_a, &self.pipe_blur, &t.post_blur_v);

        // ---- çıktı
        let surface_tex = match &self.output {
            Output::Surface { surface, .. } => match surface.get_current_texture() {
                Ok(t) => Some(t),
                Err(wgpu::SurfaceError::Outdated | wgpu::SurfaceError::Lost) => {
                    if let Output::Surface { surface, config } = &self.output {
                        surface.configure(&self.device, config);
                    }
                    return Ok(());
                }
                Err(wgpu::SurfaceError::Timeout) => return Ok(()),
                Err(e) => return Err(format!("yüzey hatası: {e}")),
            },
            Output::Offscreen { .. } => None,
        };
        let out_view = match (&surface_tex, &self.output) {
            (Some(st), _) => st.texture.create_view(&Default::default()),
            (None, Output::Offscreen { tex, .. }) => tex.create_view(&Default::default()),
            _ => unreachable!(),
        };
        post_pass(&mut enc, &out_view, &self.pipe_post, &t.post_final);
        let (ow, oh) = self.size();
        self.ui.render(&self.device, &self.queue, &mut enc, &out_view, ui, ow, oh);
        self.queue.submit(Some(enc.finish()));
        if let Some(st) = surface_tex {
            st.present();
        }
        self.stats = stats;
        Ok(())
    }

    /// Ekran görüntüsü (yalnızca pencere dışı çizimde): son kareyi PNG olarak kaydeder
    pub fn save_png(&self, path: &std::path::Path) -> Result<(), String> {
        let Output::Offscreen { tex, .. } = &self.output else { return Err("ekran görüntüsü yalnızca pencere dışı çizimde".into()) };
        let (w, h) = (tex.width(), tex.height());
        let bpr = (w * 4 + 255) / 256 * 256;
        let buf = self.device.create_buffer(&wgpu::BufferDescriptor { label: Some("readback"), size: (bpr * h) as u64, usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ, mapped_at_creation: false });
        let mut enc = self.device.create_command_encoder(&Default::default());
        enc.copy_texture_to_buffer(
            wgpu::TexelCopyTextureInfo { texture: tex, mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
            wgpu::TexelCopyBufferInfo { buffer: &buf, layout: wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(bpr), rows_per_image: Some(h) } },
            wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
        );
        self.queue.submit(Some(enc.finish()));
        let slice = buf.slice(..);
        slice.map_async(wgpu::MapMode::Read, |_| {});
        self.device.poll(wgpu::Maintain::Wait);
        let data = slice.get_mapped_range();
        let mut px = Vec::with_capacity((w * h * 4) as usize);
        for y in 0..h {
            let row = &data[(y * bpr) as usize..(y * bpr + w * 4) as usize];
            px.extend_from_slice(row);
        }
        drop(data);
        buf.unmap();
        let file = std::fs::File::create(path).map_err(|e| e.to_string())?;
        let mut enc = png::Encoder::new(std::io::BufWriter::new(file), w, h);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        enc.write_header().and_then(|mut wr| wr.write_image_data(&px)).map_err(|e| e.to_string())
    }
}

fn frustum_planes(m: Mat4) -> [Vec4; 6] {
    let r0 = m.row(0);
    let r1 = m.row(1);
    let r2 = m.row(2);
    let r3 = m.row(3);
    let mut p = [r3 + r0, r3 - r0, r3 + r1, r3 - r1, r2, r3 - r2];
    for q in p.iter_mut() {
        let l = q.truncate().length();
        *q /= l.max(1e-6);
    }
    p
}

fn sphere_visible(planes: &[Vec4; 6], c: Vec3, r: f32) -> bool {
    planes.iter().all(|p| p.truncate().dot(c) + p.w >= -r)
}
