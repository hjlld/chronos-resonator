/** Shared SM 6.6 HLSL structs, root constants, and bit-exact cluster decode helpers. */
export const VG_COMMON_HLSL: string;
/** Single-thread compute shader syncing UAV counters into indirect dispatch arguments. */
export const VG_SYNC_ARGS_HLSL: string;
/** Compute shader clearing PageSeenBitset, resident touch bits, and PageRequestRing counter. */
export const VG_CLEAR_PAGE_SEEN_HLSL: string;
/** Compute shader clearing the 8x8-tiled 64-bit Visibility Buffer to zero. */
export const VG_CLEAR_VISBUF_HLSL: string;
