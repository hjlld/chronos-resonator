/**
		* Bit flags describing permitted GPU buffer uses.
		* @type {typeof import('@casimir-gpu/gpu').BufferUsage}
		*/
export const BufferUsage = Object.freeze( {
	STORAGE: 1 << 0,
	INDEX: 1 << 1,
	VERTEX: 1 << 2,
	RT_BUILD: 1 << 3,
	COPY_DST: 1 << 4,
	COPY_SRC: 1 << 5,
	INDIRECT_ARGUMENT: 1 << 6,
} );

/**
		* Bit flags describing permitted GPU texture uses.
		* @type {typeof import('@casimir-gpu/gpu').TextureUsage}
		*/
export const TextureUsage = Object.freeze( {
	SAMPLED: 1 << 0,
	STORAGE: 1 << 1,
	RENDER_ATTACHMENT: 1 << 2,
	DEPTH_STENCIL: 1 << 3,
	SHADING_RATE: 1 << 4,
	COPY_DST: 1 << 5,
} );

/**
		* Optional rasterization capabilities selected for a pipeline.
		* @type {typeof import('@casimir-gpu/gpu').RasterFlags}
		*/
export const RasterFlags = Object.freeze( {
	CONSERVATIVE: 1 << 0,
	ROV: 1 << 1,
	WIREFRAME: 1 << 2,
} );

/**
		* Build and update hints for bottom-level acceleration structures.
		* @type {typeof import('@casimir-gpu/gpu').BlasFlags}
		*/
export const BlasFlags = Object.freeze( {
	PREFER_FAST_BUILD: 1 << 0,
	ALLOW_UPDATE: 1 << 1,
} );

/**
		* Blend modes and flags for compositing a rendered texture.
		* @type {typeof import('@casimir-gpu/gpu').CompositeMode}
		*/
export const CompositeMode = Object.freeze( {
	REPLACE: 0,
	ALPHA: 1,
	ADDITIVE: 2,
	MULTIPLY: 3,
	PRESERVE_SOURCE_ALPHA: 1 << 8,
	LINEAR_TO_SRGB: 1 << 9,
	TONEMAP_ACES: 1 << 10,
} );
/**
		* Available temporal and vendor-specific denoiser backends.
		* @type {typeof import('@casimir-gpu/gpu').DenoiserBackend}
		*/
export const DenoiserBackend = Object.freeze( {
	TEMPORAL: 0, FSR3: 1, DLSS_RR: 2, DLSS_SR: 3,
} );
/**
		* Variable-rate shading pixel block sizes.
		* @type {typeof import('@casimir-gpu/gpu').ShadingRate}
		*/
export const ShadingRate = Object.freeze( {
	RATE_1X1: 0, RATE_1X2: 1, RATE_2X1: 4, RATE_2X2: 5,
	RATE_2X4: 6, RATE_4X2: 9, RATE_4X4: 10,
} );
/**
		* Operations combining base and image-based shading rates.
		* @type {typeof import('@casimir-gpu/gpu').ShadingRateCombiner}
		*/
export const ShadingRateCombiner = Object.freeze( {
	PASSTHROUGH: 0, OVERRIDE: 1, MIN: 2, MAX: 3, SUM: 4,
} );
/**
		* Vertex-buffer component encodings.
		* @type {typeof import('@casimir-gpu/gpu').VertexFormat}
		*/
export const VertexFormat = Object.freeze( {
	FLOAT: 0, FLOAT2: 1, FLOAT3: 2, FLOAT4: 3,
	UINT: 4, UINT2: 5, UINT3: 6, UINT4: 7, UCHAR4_NORMALIZED: 8,
	SINT: 9, SINT2: 10, SINT3: 11, SINT4: 12,
	SHORT2_SNORM: 13, SHORT4_SNORM: 14, USHORT2_UNORM: 15, USHORT4_UNORM: 16,
	SHORT2: 17, SHORT4: 18, USHORT2: 19, USHORT4: 20,
	HALF2: 21, HALF4: 22, BYTE4_SNORM: 23, UCHAR4: 24, BYTE4: 25,
} );
/**
		* Depth and stencil comparison operations.
		* @type {typeof import('@casimir-gpu/gpu').DepthFunc}
		*/
export const DepthFunc = Object.freeze( {
	NEVER: 0, LESS: 1, EQUAL: 2, LESS_EQUAL: 3,
	GREATER: 4, NOT_EQUAL: 5, GREATER_EQUAL: 6, ALWAYS: 7,
} );
/**
		* Triangle face-culling modes.
		* @type {typeof import('@casimir-gpu/gpu').CullMode}
		*/
export const CullMode = Object.freeze( { NONE: 0, FRONT: 1, BACK: 2 } );
/**
		* Color blending modes.
		* @type {typeof import('@casimir-gpu/gpu').BlendMode}
		*/
export const BlendMode = Object.freeze( { OPAQUE: 0, ALPHA: 1, ADDITIVE: 2 } );
/**
		* Native texture formats used by pipelines and render targets.
		* @type {typeof import('@casimir-gpu/gpu').GpuTextureFormat}
		*/
export const GpuTextureFormat = Object.freeze( {
	RGBA8_UNORM: 0, RGBA16_FLOAT: 1, R32_FLOAT: 2, RG16_FLOAT: 3,
	BGRA8_UNORM: 4, R32_UINT: 5, RG32_UINT: 6, R8_UINT: 7, D32_FLOAT: 8,
	BC6H_UF16: 9, BC7_UNORM: 10, BC1_UNORM: 11, BC1_UNORM_SRGB: 12, BC3_UNORM: 13,
	BC3_UNORM_SRGB: 14, BC4_UNORM: 15, BC5_UNORM: 16, BC7_UNORM_SRGB: 17,
	BC2_UNORM: 18, BC2_UNORM_SRGB: 19, BC6H_SF16: 20, RGBA8_UNORM_SRGB: 21,
	D32_FLOAT_S8X24_UINT: 22, RGBA32_FLOAT: 23, RG32_FLOAT: 24,
	INVALID: 0xffffffff,
} );

/**
		* Explicit D3D12 resource states accepted by resource barriers.
		* @type {typeof import('@casimir-gpu/gpu').ResourceState}
		*/
export const ResourceState = Object.freeze( {
	COMMON: 0,
	SHADER_READ_ALL: 1,
	SHADER_READ_NON_PIXEL: 2,
	SHADER_READ_PIXEL: 3,
	UNORDERED_ACCESS: 4,
	RENDER_TARGET: 5,
	DEPTH_WRITE: 6,
	DEPTH_READ: 7,
	INDIRECT_ARGUMENT: 8,
	COPY_SRC: 9,
	COPY_DST: 10,
	VERTEX_AND_CBV: 11,
	INDEX_BUFFER: 12,
} );

/**
		* Explicit barrier kinds accepted by BinaryCommandEncoder.barrier.
		* @type {typeof import('@casimir-gpu/gpu').BarrierKind}
		*/
export const BarrierKind = Object.freeze( {
	TRANSITION: 0,
	UAV: 1,
	ALIASING: 2,
} );

/**
		* Resource categories accepted by BinaryCommandEncoder.barrier.
		* @type {typeof import('@casimir-gpu/gpu').BarrierResourceKind}
		*/
export const BarrierResourceKind = Object.freeze( {
	TEXTURE: 0,
	BUFFER: 1,
	TLAS: 2,
} );

/**
		* Static sampler register slots bound on the bindless root signature.
		* @type {typeof import('@casimir-gpu/gpu').StaticSampler}
		*/
export const StaticSampler = Object.freeze( {
	LINEAR_WRAP: 0,
	LINEAR_CLAMP: 1,
	POINT_CLAMP: 2,
	ANISO16_WRAP: 3,
	SHADOW_CMP: 4,
} );

/**
		* Operation identifiers used by the native command stream.
		* @type {typeof import('@casimir-gpu/gpu').FrameOpcode}
		*/
export const FrameOpcode = Object.freeze( {
	CREATE_BLAS: 7,
	BEGIN_RENDER_PASS: 20,
	END_RENDER_PASS: 21,
	DISPATCH_MESH: 22,
	EXECUTE_INDIRECT: 23,
	QUEUE_SIGNAL: 25,
	QUEUE_WAIT: 26,
	DISPATCH_ASYNC_COMPUTE: 27,
	DISPATCH_RAYS: 30,
	ACQUIRE_TRANSIENT_TEXTURE: 37,
	RELEASE_TRANSIENT_TEXTURE: 38,
	DISPATCH_COMPUTE: 11,
	RUN_DENOISER: 12,
	COMPOSITE_CANVAS: 13,
	UPDATE_TLAS: 9,
	TIMESTAMP_MARKER: 39,
	UPDATE_BLAS: 40,
	READBACK_BUFFER: 41,
	SET_VIEWPORT_SCISSOR: 43,
	CREATE_GRAPHICS_PIPELINE: 44,
	DRAW_INDEXED: 45,
	RUN_RESTIR_DI: 15,
	RUN_RESTIR_GI: 16,
	SET_REFLEX_MODE: 46,
	STEP_VIDEO_TEXTURE: 47,
	SET_FRAME_GENERATION_INPUTS: 50,
	RESOURCE_BARRIER: 51,
	CLEAR_UAV_UINT: 52,
	EXECUTE_INDIRECT_DRAW_INDEXED: 53,
} );
