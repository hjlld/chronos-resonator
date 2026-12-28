/** Maximum number of material shading bins supported by the 32-bit tile bitmask. */
export const VG_MAX_MATERIAL_BINS: number;

/** Compute shader resetting per-bin tile counters and indirect dispatch arguments. */
export const VG_RESET_BIN_ARGS_HLSL: string;

/** Compute shader syncing per-bin UAV tile counters into INDIRECT_ARGUMENT dispatchArgs. */
export const VG_SYNC_BIN_ARGS_HLSL: string;

/** 8x8 Tile Material Classifier compute shader using WaveActiveBitOr. */
export const VG_CLASSIFY_TILES_HLSL: string;

/** Builds the ExecuteIndirect tiled variant of Bin 0 Uber-PBR Resolve (PbrResolveTiledCS). */
export function buildTiledBin0ResolveHlsl(): string;
