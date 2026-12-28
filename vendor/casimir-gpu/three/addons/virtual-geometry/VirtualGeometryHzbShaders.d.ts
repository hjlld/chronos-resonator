/** Shared HLSL helper for conservative Reversed-Z sphere occlusion tests against an HZB pyramid. */
export const VG_HZB_SAMPLE_HLSL: string;
/** Compute shader extracting Mip 0 of the conservative Min-Z HZB pyramid. */
export const VG_HZB_BUILD_MIP0_HLSL: string;
/** Compute shader downsampling one HZB mip level to the next via conservative Reversed-Z Min-Z. */
export const VG_HZB_DOWNSAMPLE_HLSL: string;
