/**
 * Computes SHA-256 without relying on platform cryptography.
 */

export declare function sha256HexPure(input: ArrayBuffer | ArrayBufferView | string): string;
/**
 * Computes SHA-256 with the best available platform implementation.
 */

export declare function sha256Hex(input: ArrayBuffer | ArrayBufferView | string): Promise<string>;
