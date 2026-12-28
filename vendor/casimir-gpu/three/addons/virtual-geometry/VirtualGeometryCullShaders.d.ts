/** Shared SM 6.6 HLSL structs, root constants, and bit-exact cluster decode helpers. */
export const VG_COMMON_HLSL: string;

/** Single-thread compute shader syncing UAV counters into indirect dispatch arguments. */
export const VG_SYNC_ARGS_HLSL: string;

/** Compute shader clearing PageSeenBitset, resident touch bits, and PageRequestRing counter. */
export const VG_CLEAR_PAGE_SEEN_HLSL: string;

/** Compute shader clearing the 8x8-tiled 64-bit Visibility Buffer to zero. */
export const VG_CLEAR_VISBUF_HLSL: string;

/** Compute shader executing frustum and Two-Pass HZB instance culling. */
export const VG_CULL_INSTANCES_HLSL: string;

/** Compute shader executing O(1) DAG Cut, frustum/cone/HZB culling, and SW/HW routing. */
export const VG_CULL_CLUSTERS_HLSL: string;

/** Post-pass compute shader re-testing Main-Pass-occluded clusters against current HZB. */
export const VG_POST_CULL_CLUSTERS_HLSL: string;
