import type { BinaryCommandEncoder, NativeGpuDevice } from '@casimir-gpu/gpu';
import type {
	DirectionalLight,
	NativeRenderer,
	PassRecordContext,
	RenderGraphContext,
	Texture,
} from '@casimir-gpu/three';

/**
 * Evaluates physical Earth atmospheric transmittance along the sun direction at an observer altitude.
 */
export declare function evaluateAtmosphericSunTransmittance(
	sunDir: readonly [number, number, number],
	turbidity?: number,
	ozoneScale?: number,
	altitudeKm?: number,
): [number, number, number];

/**
 * Insertion target options for attaching SkyAtmospherePass to a RenderGraph.
 */
export interface SkyAtmosphereAttachOptions {
	/** Target pass identifier before which SkyAtmospherePass is inserted. */
	before?: string;
}

/**
 * Construction parameters for SkyAtmospherePass.
 */
export interface SkyAtmospherePassOptions {
	/** Unique pass identifier in the RenderGraph. */
	id?: string;
	/** Human-readable pass label. */
	name?: string;
	/** Initial active state of the pass. */
	enabled?: boolean;
	/** Upstream pass identifiers executed prior to sky composition. */
	dependencies?: string[];
	/** Solar elevation angle above the horizon in degrees. */
	sunElevation?: number;
	/** Solar azimuth angle around the horizon in degrees. */
	sunAzimuth?: number;
	/** Aerosol turbidity factor in `[1, 10]`. */
	turbidity?: number;
	/** Stratospheric ozone absorption scale factor. */
	ozoneScale?: number;
	/** Observer altitude above planet sea level in kilometers. */
	cameraAltitudeKm?: number;
	/** Extraterrestrial solar radiance scale for atmospheric scattering. */
	sunIlluminance?: number;
	/** Peak DirectionalLight intensity prior to atmospheric attenuation. */
	sunLightIntensity?: number;
	/** Apparent angular radius of the solar disc in radians. */
	sunAngularRadius?: number;
	/** Solar disc luminance multiplier relative to scattered sky radiance. */
	solarDiscScale?: number;
	/** Distance from origin placed on the linked DirectionalLight position. */
	sunDistance?: number;
	/** Planetary surface diffuse reflectance `[r, g, b]`. */
	groundAlbedo?: readonly [number, number, number];
	/** Optional DirectionalLight synchronized with physical sun color and transmittance. */
	sunLight?: DirectionalLight | null;
	/** Automatically assign the prefiltered sky TextureCube to `scene.environment`. */
	bindEnvironment?: boolean;
}

/**
 * Physical Earth sky and atmosphere pass based on Sebastien Hillaire (EGSR 2020)
 * with zero-cost static-sun LUT caching and automatic `scene.environment` synchronization.
 */
export declare class SkyAtmospherePass {
	/** Pass family identifier (`'SkyAtmospherePass'`). */
	type: 'SkyAtmospherePass';
	/** Unique RenderGraph pass identifier. */
	id: string;
	/** Human-readable pass name. */
	name: string;
	/** Active execution toggle. */
	enabled: boolean;
	/** Marks this instance as a RenderGraph pass. */
	readonly isRenderPass: true;
	/** Requests depth G-Buffer availability for far-plane sky masking. */
	readonly needsGBuffer: true;
	/** Upstream pass dependencies. */
	dependencies: string[];
	/** Solar elevation angle in degrees. */
	sunElevation: number;
	/** Solar azimuth angle in degrees. */
	sunAzimuth: number;
	/** Aerosol turbidity multiplier. */
	turbidity: number;
	/** Ozone absorption multiplier. */
	ozoneScale: number;
	/** Camera altitude in kilometers. */
	cameraAltitudeKm: number;
	/** Extraterrestrial solar illuminance scale. */
	sunIlluminance: number;
	/** Peak DirectionalLight intensity scale. */
	sunLightIntensity: number;
	/** Solar disc angular radius in radians. */
	sunAngularRadius: number;
	/** Solar disc radiance multiplier. */
	solarDiscScale: number;
	/** Distance used when positioning the linked DirectionalLight. */
	sunDistance: number;
	/** Planetary ground albedo RGB triplet. */
	groundAlbedo: [number, number, number];
	/** Optional DirectionalLight driven by physical atmospheric transmittance. */
	sunLight: DirectionalLight | null;
	/** Whether `beforeRender` assigns `environmentTexture` to `scene.environment`. */
	bindEnvironment: boolean;
	/** Dynamic Three.js Texture backed by the GPU prefiltered sky TextureCube. */
	readonly environmentTexture: Texture;
	/** Number of LUT and environment cubemap rebuilds executed so far. */
	lutUpdateCount: number;

	/** Creates a SkyAtmospherePass instance. */
	constructor(options?: SkyAtmospherePassOptions);
	/** Computes the normalized world-space direction toward the solar disc. */
	getSunDirection(): [number, number, number];
	/** Updates sun elevation and azimuth in degrees and synchronizes the linked DirectionalLight. */
	setSunAngles(elevationDeg: number, azimuthDeg?: number): this;
	/** Synchronizes the linked DirectionalLight position, color temperature, and attenuated intensity. */
	syncSunLight(): [number, number, number];
	/** Registers this pass into a NativeRenderer RenderGraph. */
	attach(renderer: NativeRenderer, options?: SkyAtmosphereAttachOptions): this;
	/** Compiles all five atmosphere compute shaders and allocates persistent LUT textures. */
	compile(device: NativeGpuDevice, renderer?: NativeRenderer | null): Promise<this>;
	/** Updates sun transmittance and assigns `scene.environment` prior to uniform packing. */
	beforeRender(context: RenderGraphContext): void;
	/** Conditionally refreshes dirty LUTs and composites the physical sky background. */
	record(encoder: BinaryCommandEncoder, context?: PassRecordContext): this;
	/** Releases persistent GPU LUTs, prefiltered cubemap, and compute pipelines. */
	dispose(): void;
}
