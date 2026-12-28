/**
 * HLSL SM 6.6 shader for dual-channel Diffuse/Specular/Shadow temporal accumulation
 * with variance tracking and specular virtual hit-point reprojection.
 */
export declare const DUAL_CHANNEL_TEMPORAL_HLSL: string;

/**
 * HLSL SM 6.6 shader for variance-guided Diffuse, lobe-adaptive Specular,
 * and contact-hardening Shadow spatial ATrous filtering.
 */
export declare const DUAL_CHANNEL_SPATIAL_HLSL: string;
