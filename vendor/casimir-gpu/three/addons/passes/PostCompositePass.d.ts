import type { BinaryCommandEncoder, NativeGpuDevice } from '@casimir-gpu/gpu';
import type { NativeRenderer, PassRecordContext } from '../../index.d.ts';

/** Configuration options for {@link PostCompositePass}. */
export interface PostCompositePassOptions {
	/** Optional pass identifier. */
	id?: string;
	/** Optional display name. */
	name?: string;
	/** Initial enabled flag. */
	enabled?: boolean;
	/** Tone-mapping curve selection. */
	mode?: 'aces' | 'agx' | 'neutral' | 'reinhard' | 'linear';
	/** Scalar exposure, exposure buffer, or AutoExposurePass source. */
	exposure?: number | { isAutoExposurePass?: boolean; exposure?: number; getExposureBuffer?: ( device: NativeGpuDevice ) => { handle?: number } | null; handle?: number };
	/** Post-tonemap saturation multiplier. */
	saturation?: number;
	/** Output gamma exponent. */
	gamma?: number;
	/** Radial vignette darkening strength. */
	vignette?: number;
	/** Interleaved gradient noise dither amplitude. */
	dither?: number;
	/** Optional BloomPass source whose half-res bloomTexture is fused. */
	bloomPass?: { enabled?: boolean; bloomTexture?: unknown; strength?: number } | null;
	/** Optional bloom strength override. */
	bloomStrength?: number | null;
	/** Optional DepthOfFieldPass source whose half-res dofTexture is fused. */
	dofPass?: { enabled?: boolean; dofTexture?: unknown } | null;
	/** Optional volumetric or GodRay pass source whose volumetricTexture is fused. */
	volumetricPass?: { enabled?: boolean; volumetricTexture?: unknown } | null;
	/** Multiplier applied to fused volumetric radiance. */
	volumetricStrength?: number;
	/** RenderGraph pass dependencies. */
	dependencies?: string[];
}

/** Single-pass fused post-processing pass combining DOF, Bloom, Volumetric overlay, Exposure, ToneMapping, and sRGB output. */
export declare class PostCompositePass {
	/** Pass type discriminator. */
	type: string;
	/** Unique graph identifier. */
	id: string;
	/** Human-readable pass name. */
	name: string;
	/** Whether the pass records commands. */
	enabled: boolean;
	/** Signals NativeRenderer that output is already tone-mapped. */
	isToneMappingPass: boolean;
	/** Whether the pass requires a G-Buffer. */
	needsGBuffer: boolean;
	/** Active tone-mapping curve name. */
	mode: string;
	/** Active exposure scalar or source. */
	exposure: PostCompositePassOptions['exposure'];
	/** Post-tonemap saturation multiplier. */
	saturation: number;
	/** Output gamma exponent. */
	gamma: number;
	/** Radial vignette darkening strength. */
	vignette: number;
	/** Output 8-bit dither amplitude. */
	dither: number;
	/** Declared render-graph dependencies. */
	dependencies: string[];
	/** Number of recorded frames. */
	frame: number;
	/** Creates a fused post-composite pass. */
	constructor( options?: PostCompositePassOptions );
	/** Registers the pass with a NativeRenderer render graph. */
	attach( renderer: NativeRenderer, options?: { before?: string } ): this;
	/** Compiles the fused post-composite compute pipeline. */
	compile( device: NativeGpuDevice, renderer?: NativeRenderer | null ): Promise<void>;
	/** Selects the active tone-mapping curve. */
	setMode( mode: 'aces' | 'agx' | 'neutral' | 'reinhard' | 'linear' ): this;
	/** Updates the exposure scalar or buffer source. */
	setExposure( value: PostCompositePassOptions['exposure'] ): this;
	/** Records the single-pass fused post-processing dispatch. */
	record( encoder: BinaryCommandEncoder, context: PassRecordContext ): void;
	/** Enables or disables the pass. */
	setEnabled( enabled: boolean ): this;
	/** Releases GPU pipelines, output texture, and graph registration. */
	dispose(): void;
}
