import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig( {
	base: './',
	resolve: {
		alias: {
			'@casimir-gpu/three/addons/virtual-geometry': resolve( __dirname, 'vendor/casimir-gpu/three/addons/virtual-geometry/index.mjs' ),
			'@casimir-gpu/three/addons': resolve( __dirname, 'vendor/casimir-gpu/three/addons' ),
			'@casimir-gpu/three/renderer': resolve( __dirname, 'vendor/casimir-gpu/three/renderer.mjs' ),
			'@casimir-gpu/three/renderer.mjs': resolve( __dirname, 'vendor/casimir-gpu/three/renderer.mjs' ),
			'@casimir-gpu/three/tsl': resolve( __dirname, 'vendor/casimir-gpu/three/tsl.mjs' ),
			'@casimir-gpu/three/tsl.mjs': resolve( __dirname, 'vendor/casimir-gpu/three/tsl.mjs' ),
			'@casimir-gpu/three/upstream': resolve( __dirname, 'vendor/casimir-gpu/three/src/upstream/index.mjs' ),
			'@casimir-gpu/three': resolve( __dirname, 'vendor/casimir-gpu/three/index.mjs' ),
			'@casimir-gpu/gpu/binary-command-encoder': resolve( __dirname, 'vendor/casimir-gpu/gpu/binary-command-encoder.mjs' ),
			'@casimir-gpu/gpu/binary-command-encoder.mjs': resolve( __dirname, 'vendor/casimir-gpu/gpu/binary-command-encoder.mjs' ),
			'@casimir-gpu/gpu/cbuffer-packer': resolve( __dirname, 'vendor/casimir-gpu/gpu/cbuffer-packer.mjs' ),
			'@casimir-gpu/gpu/cbuffer-packer.mjs': resolve( __dirname, 'vendor/casimir-gpu/gpu/cbuffer-packer.mjs' ),
			'@casimir-gpu/gpu': resolve( __dirname, 'vendor/casimir-gpu/gpu/index.mjs' ),
			'@casimir-gpu/jolt-physics': resolve( __dirname, 'vendor/casimir-gpu/jolt-physics/index.mjs' ),
			'@casimir-gpu/sdk': resolve( __dirname, 'vendor/casimir-gpu/sdk/index.mjs' ),
			'three/addons': resolve( __dirname, 'vendor/three-webgl/addons' ),
			'three': resolve( __dirname, 'vendor/three-webgl/three.module.min.js' ),
		},
	},
	server: {
		port: 5173,
		open: false,
	},
} );
