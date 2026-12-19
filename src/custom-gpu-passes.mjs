/**
 * Custom Direct3D 12 Shader Model 6.6 GPU effects & Post-Processing built directly with
 * `@casimir-gpu/gpu` and `@casimir-gpu/three` low-level bindless primitives (`StorageBuffer`,
 * `ComputePass`, `TransientTexturePool`, `HLSLMaterial`, and `HLSLPostPass`):
 *
 *   1. `createChronosLightningArcSystem`: 100% GPU-computed (`cs_6_6`) 40 branching 3D jagged
 *      electrical lightning filaments (24 core-to-gimbal-ring bolts + 10 forked sub-branches +
 *      6 vertical sunken-pit discharge bolts) rendered via additive SM 6.6 `HLSLMaterial`.
 *   2. `createLorentzPlasmaSystem`: Refined 1,536 pinprick ionized micro-sparks (`cs_6_6`
 *      Lorentz curl-noise integrator) adding subtle atmospheric energy without obscuring the
 *      4 nested brass & titanium gyroscope rings.
 *   3. `createQuantumCoreShell`: Bindless `.Load()` thin-film interference containment shell
 *      around the compact 0.34m Quantum Core (zero unbound static sampler usage).
 *   4. `ChronosHDRBloomPass`: Self-contained SM 6.6 multi-mip Karis anti-firefly HDR Bloom pass
 *      using `GetDimensions()` normalized texel mapping (immune to upscaler/downsample boundary
 *      clamping at any FSR 3.1 / DLSS / native resolution).
 *   5. `createOpticalVolumetricPostPass`: Scalar-uniform `HLSLPostPass` with 20 per-pixel
 *      IGN-jittered, luminance-clamped dusty daylight & core Tyndall shafts.
 */

import { BlendMode, BufferUsage, TextureUsage, VertexFormat } from '@casimir-gpu/gpu';
import { TransientTexturePool } from '@casimir-gpu/three/addons/passes/TransientTexturePool.mjs';
import { CORE_CENTER } from './scene-spec.mjs';

function floatToUintBits( value ) {

	const f32 = new Float32Array( [ Number( value ) || 0 ] );
	return new Uint32Array( f32.buffer )[ 0 ];

}

export function computeD3D12ViewProjection( THREE, camera, targetMatrix ) {

	const proj = targetMatrix.copy( camera.projectionMatrix );
	const clip = proj.elements;
	for ( let col = 0; col < 4; col ++ ) {

		const zIdx = col * 4 + 2;
		const wIdx = col * 4 + 3;
		clip[ zIdx ] = 0.5 * ( clip[ zIdx ] + clip[ wIdx ] );

	}

	return proj.multiply( camera.matrixWorldInverse );

}

/**
 * 1. SM 6.6 GPU-Driven 3D Branching Electrical Plasma Lightning Filaments (40 bolts x 14 segments).
 * Matches the razor-thin jagged white-cyan electrical arcs inside the 4 nested astrolabe rings
 * and beneath the bottom plumb-bob spike in the Nano Banana 3 concept art, with zero CPU
 * BufferGeometry vertex reallocations.
 */
export function createChronosLightningArcSystem( THREE, device, options = {} ) {

	const arcCount = options.arcCount ?? 40;
	const segments = 14;
	const trisPerArc = segments * 2;
	const vertsPerArc = trisPerArc * 3;
	const vertexCount = arcCount * vertsPerArc;

	const initialVerts = new Float32Array( vertexCount * 4 );
	const staticUvs = new Float32Array( vertexCount * 2 );

	for ( let a = 0; a < arcCount; a ++ ) {

		for ( let s = 0; s < segments; s ++ ) {

			const u0 = s / segments;
			const u1 = ( s + 1 ) / segments;
			const baseUv = ( a * segments + s ) * 12;
			// Triangle 1: (s, left), (s, right), (s+1, left)
			staticUvs[ baseUv + 0 ] = u0; staticUvs[ baseUv + 1 ] = 0.0;
			staticUvs[ baseUv + 2 ] = u0; staticUvs[ baseUv + 3 ] = 1.0;
			staticUvs[ baseUv + 4 ] = u1; staticUvs[ baseUv + 5 ] = 0.0;
			// Triangle 2: (s, right), (s+1, right), (s+1, left)
			staticUvs[ baseUv + 6 ] = u0; staticUvs[ baseUv + 7 ] = 1.0;
			staticUvs[ baseUv + 8 ] = u1; staticUvs[ baseUv + 9 ] = 1.0;
			staticUvs[ baseUv + 10 ] = u1; staticUvs[ baseUv + 11 ] = 0.0;

		}

	}

	const arcVertexBuffer = new THREE.StorageBuffer( initialVerts, {
		device,
		stride: 16,
		itemSize: 4,
		usage: BufferUsage.STORAGE | BufferUsage.VERTEX | BufferUsage.COPY_DST,
		bindless: true,
		label: 'ChronosLightningVertices',
	} );

	const computeHlsl = `
		cbuffer ArcParams : register( b0 ) {
			float time;
			float pulseBoost;
			float regimeMix;
			uint vertUavIndex;
			float4 cameraPos;
			uint arcCount;
			uint pad0;
			uint pad1;
			uint pad2;
		};

		float hash11( float p ) {
			p = frac( p * 0.1031 );
			p *= p + 33.33;
			p *= p + p;
			return frac( p );
		}

		float3 hash31( float p ) {
			float3 p3 = frac( float3( p, p, p ) * float3( 0.1031, 0.1030, 0.0973 ) );
			p3 += dot( p3, p3.yzx + 33.33 );
			return frac( ( p3.xxy + p3.yzz ) * p3.zyx );
		}

		float3 unitDirFromSeed( float seed ) {
			float3 h = hash31( seed );
			float theta = h.x * 6.2831853;
			float cz = h.y * 2.0 - 1.0;
			float rxy = sqrt( max( 0.0, 1.0 - cz * cz ) );
			return float3( cos( theta ) * rxy, cz, sin( theta ) * rxy );
		}

		[numthreads( 64, 1, 1 )]
		void CSMain( uint3 id : SV_DispatchThreadID ) {
			if ( id.x >= arcCount ) return;

			RWStructuredBuffer<float4> outVerts = ResourceDescriptorHeap[ NonUniformResourceIndex( vertUavIndex ) ];
			uint a = id.x;
			float fa = float( a );
			float3 coreCenter = float3( 0.0, 3.32, 0.0 );

			// High-frequency stepped restrike clock (14..24 Hz) so arcs snap like real electrical discharge
			float rate = 13.0 + ( a % 7u ) * 1.65;
			float tick = floor( time * rate + fa * 0.73 );
			float subPhase = frac( time * rate + fa * 0.73 );
			float seed = tick * 19.37 + fa * 31.17;

			// Duty-cycle flicker: brief intense strike + natural decay, plus occasional rest gap
			float alive = hash11( seed + 4.1 ) > 0.12 ? 1.0 : 0.18;
			float flicker = alive * ( 0.48 + 0.78 * exp( - subPhase * 2.4 ) ) * ( 1.0 + pulseBoost * 0.85 );

			float3 pStart;
			float3 pEnd;
			float baseWidth;
			float jagScale;

			if ( a < 24u ) {
				// 24 Primary radial lightning filaments: compact Quantum Core surface -> 4 nested gimbal rings
				float3 dir0 = unitDirFromSeed( seed );
				float3 jitterEnd = ( hash31( seed + 7.9 ) - 0.5 ) * 0.34;
				float3 dir1 = normalize( dir0 + jitterEnd );
				uint ringSlot = a % 4u;
				float targetR = ( ringSlot == 0u ) ? 1.04 : ( ( ringSlot == 1u ) ? 1.48 : ( ( ringSlot == 2u ) ? 1.88 : 2.24 ) );
				pStart = coreCenter + dir0 * 0.33;
				pEnd = coreCenter + dir1 * targetR;
				baseWidth = 0.015 + pulseBoost * 0.008;
				jagScale = 0.19 + float( ringSlot ) * 0.035 + pulseBoost * 0.08;
			} else if ( a < 34u ) {
				// 10 Secondary forked branches splitting off mid-air toward inner/middle rings
				uint parentIdx = ( a - 24u ) * 2u + 1u;
				float pRate = 13.0 + ( parentIdx % 7u ) * 1.65;
				float pTick = floor( time * pRate + float( parentIdx ) * 0.73 );
				float pSeed = pTick * 19.37 + float( parentIdx ) * 31.17;
				float3 pDir = unitDirFromSeed( pSeed );
				float3 forkSpread = ( hash31( seed + 13.7 ) - 0.5 ) * 0.95;
				float3 forkDir = normalize( pDir + forkSpread );
				pStart = coreCenter + pDir * ( 0.78 + 0.32 * hash11( seed + 2.3 ) );
				pEnd = coreCenter + forkDir * ( 1.42 + 0.65 * hash11( seed + 9.1 ) );
				baseWidth = 0.0095 + pulseBoost * 0.005;
				jagScale = 0.14 + pulseBoost * 0.06;
				flicker *= 0.82;
			} else {
				// 6 Delicate vertical pit-discharge filaments from bottom plumb-bob spike (y=0.28) into sunken pit (y=-2.65)
				float pitIdx = float( a - 34u );
				float angle = hash11( seed + 5.3 ) * 6.2831853;
				float endR = 0.06 + 0.42 * hash11( seed + 11.9 );
				pStart = float3( cos( angle ) * 0.025, 0.30, sin( angle ) * 0.025 );
				pEnd = float3( cos( angle + 1.1 ) * endR, -2.58, sin( angle + 1.1 ) * endR );
				baseWidth = 0.013 + pulseBoost * 0.007;
				jagScale = 0.13 + pulseBoost * 0.06;
				flicker *= ( pitIdx < 3.0 ) ? 0.95 : 0.65;
			}

			float3 chord = pEnd - pStart;
			float chordLen = max( length( chord ), 1e-3 );
			float3 axis = chord / chordLen;
			float3 refUp = abs( axis.y ) > 0.92 ? float3( 1.0, 0.0, 0.0 ) : float3( 0.0, 1.0, 0.0 );
			float3 orthoA = normalize( cross( axis, refUp ) );
			float3 orthoB = normalize( cross( axis, orthoA ) );

			float3 pts[ 15 ];
			float widths[ 15 ];
			[unroll]
			for ( uint s = 0u; s <= 14u; s ++ ) {
				float t = float( s ) / 14.0;
				float env = sin( t * 3.14159265 );
				// Two-octave jagged electrical displacement (coarse kink + fine high-voltagezig-zag)
				float coarseIdx = floor( t * 4.0 );
				float2 cNoise = hash31( seed + coarseIdx * 17.13 ).xy - 0.5;
				float2 fNoise = hash31( seed + float( s ) * 41.7 + subPhase * 0.35 ).xy - 0.5;
				// Smooth micro-drift within a strike tick
				float2 drift = float2(
					sin( time * 26.0 + float( s ) * 1.9 + fa ),
					cos( time * 23.0 - float( s ) * 2.1 + fa * 1.3 )
				) * 0.08;
				float2 disp = ( cNoise * 1.15 + fNoise * 0.75 + drift ) * ( jagScale * env );
				pts[ s ] = lerp( pStart, pEnd, t ) + orthoA * disp.x + orthoB * disp.y;
				widths[ s ] = baseWidth * ( 1.0 - t * 0.42 ) * ( 0.85 + 0.3 * env );
			}

			uint arcVertBase = a * ${vertsPerArc}u;
			[unroll]
			for ( uint seg = 0u; seg < 14u; seg ++ ) {
				float3 p0 = pts[ seg ];
				float3 p1 = pts[ seg + 1u ];
				float3 segDir0 = normalize( pts[ min( seg + 1u, 14u ) ] - pts[ seg > 0u ? seg - 1u : 0u ] + 1e-5 );
				float3 segDir1 = normalize( pts[ min( seg + 2u, 14u ) ] - pts[ seg ] + 1e-5 );

				float3 toCam0 = normalize( cameraPos.xyz - p0 + 1e-5 );
				float3 toCam1 = normalize( cameraPos.xyz - p1 + 1e-5 );
				float3 side0 = normalize( cross( segDir0, toCam0 ) + 1e-5 ) * widths[ seg ];
				float3 side1 = normalize( cross( segDir1, toCam1 ) + 1e-5 ) * widths[ seg + 1u ];

				float4 v0L = float4( p0 - side0, flicker );
				float4 v0R = float4( p0 + side0, flicker );
				float4 v1L = float4( p1 - side1, flicker );
				float4 v1R = float4( p1 + side1, flicker );

				uint o = arcVertBase + seg * 6u;
				outVerts[ o + 0u ] = v0L;
				outVerts[ o + 1u ] = v0R;
				outVerts[ o + 2u ] = v1L;
				outVerts[ o + 3u ] = v0R;
				outVerts[ o + 4u ] = v1R;
				outVerts[ o + 5u ] = v1L;
			}
		}
	`;

	const computePass = new THREE.ComputePass( {
		name: 'ChronosLightningCompute',
		hlslSource: computeHlsl,
		workgroups: [ Math.ceil( arcCount / 64 ), 1, 1 ],
		uniforms: {
			time: 0,
			pulseBoost: 0,
			regimeMix: 0,
			vertUavIndex: arcVertexBuffer.uavIndex,
			cameraPos: [ 0, 2.45, 14.85, 1 ],
			arcCount,
			pad0: 0,
			pad1: 0,
			pad2: 0,
		},
	} );

	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute( 'position', arcVertexBuffer.asBufferAttribute( 4, 0, 16 ) );
	geometry.setAttribute( 'uv', new THREE.BufferAttribute( staticUvs, 2 ) );

	const arcVs = `
		cbuffer ArcDrawUniforms : register( b0 ) {
			float4x4 viewProj;
			float4 coreColor;
			float4 coronaColor;
			float intensity;
		};
		struct VIn {
			float4 posAndFlicker : POSITION;
			float2 uv : TEXCOORD0;
		};
		struct VOut {
			float4 position : SV_POSITION;
			float2 uv : TEXCOORD0;
			float flicker : TEXCOORD1;
		};
		VOut VSMain( VIn input ) {
			VOut o;
			o.position = mul( viewProj, float4( input.posAndFlicker.xyz, 1.0 ) );
			o.uv = input.uv;
			o.flicker = input.posAndFlicker.w;
			return o;
		}
	`;

	const arcPs = `
		cbuffer ArcDrawUniforms : register( b0 ) {
			float4x4 viewProj;
			float4 coreColor;
			float4 coronaColor;
			float intensity;
		};
		struct PIn {
			float4 position : SV_POSITION;
			float2 uv : TEXCOORD0;
			float flicker : TEXCOORD1;
		};
		float4 PSMain( PIn input ) : SV_TARGET {
			float across = saturate( 1.0 - abs( input.uv.y * 2.0 - 1.0 ) );
			float a2 = across * across;
			// Razor-sharp white-hot inner filament spine + soft cyan plasma sheath
			float spine = a2 * a2 * across;
			float sheath = a2 * 0.55;
			float endTaper = smoothstep( 0.0, 0.06, input.uv.x ) * smoothstep( 1.0, 0.90, input.uv.x );
			float3 rgb = ( coreColor.rgb * ( spine * 2.35 ) + coronaColor.rgb * sheath ) * ( input.flicker * intensity * endTaper );
			return float4( max( rgb, 0.0 ), saturate( spine + sheath ) );
		}
	`;

	const material = new THREE.HLSLMaterial( {
		name: 'ChronosLightningArcHLSL',
		vertexSource: arcVs,
		pixelSource: arcPs,
		transparent: true,
		depthTest: true,
		depthWrite: false,
		side: 2,
		blending: BlendMode.ADDITIVE,
		inputStreams: [
			{ semanticName: 'POSITION', semanticIndex: 0, format: VertexFormat.FLOAT4, inputSlot: 0, alignedByteOffset: 0, stride: 16, stepRate: 0 },
			{ semanticName: 'TEXCOORD', semanticIndex: 0, format: VertexFormat.FLOAT2, inputSlot: 1, alignedByteOffset: 0, stride: 8, stepRate: 0 },
		],
		uniforms: {
			viewProj: new THREE.Matrix4(),
			coreColor: [ 0.94, 0.99, 1.0, 1.0 ],
			coronaColor: [ 0.20, 0.86, 1.0, 1.0 ],
			intensity: 1.55,
		},
	} );

	const mesh = new THREE.Mesh( geometry, material );
	mesh.name = 'ChronosBranchingLightningArcs';
	mesh.frustumCulled = false;
	mesh.castShadow = false;
	mesh.receiveShadow = false;
	mesh.userData = { instanceMask: 0x04, opaque: false, rayTracingShadow: false };

	const scratchVp = new THREE.Matrix4();

	return {
		arcCount,
		computePass,
		mesh,
		update( { elapsed, camera, pulseBoost = 0, regime = 'twilight' } ) {

			computePass.setUniform( 'time', elapsed );
			computePass.setUniform( 'pulseBoost', pulseBoost );
			computePass.setUniform( 'cameraPos', [ camera.position.x, camera.position.y, camera.position.z, 1 ] );

			computeD3D12ViewProjection( THREE, camera, scratchVp );
			material.setUniform( 'viewProj', scratchVp.elements );
			material.setUniform( 'intensity', 1.48 + pulseBoost * 0.95 );

			if ( regime === 'forge' ) {

				material.setUniform( 'coreColor', [ 1.0, 0.96, 0.86, 1.0 ] );
				material.setUniform( 'coronaColor', [ 1.0, 0.58, 0.18, 1.0 ] );

			} else if ( regime === 'cherenkov' ) {

				material.setUniform( 'coreColor', [ 0.92, 1.0, 1.0, 1.0 ] );
				material.setUniform( 'coronaColor', [ 0.08, 0.92, 1.0, 1.0 ] );

			} else {

				material.setUniform( 'coreColor', [ 0.94, 0.99, 1.0, 1.0 ] );
				material.setUniform( 'coronaColor', [ 0.22, 0.86, 1.0, 1.0 ] );

			}

		},
		dispose() {

			computePass.dispose();
			material.dispose();
			arcVertexBuffer.dispose();

		},
	};

}

/**
 * 2. Subtle Atmospheric Lorentz Ion Micro-Sparks (1,536 delicate sparks so the 4 metallic
 * gimbal rings remain 100% crisp and never get buried under an additive particle cloud).
 */
export function createLorentzPlasmaSystem( THREE, device, options = {} ) {

	const ribbonCount = options.ribbonCount ?? 1536;
	const vertexCount = ribbonCount * 3;

	const initialState = new Float32Array( ribbonCount * 4 );
	const initialVel = new Float32Array( ribbonCount * 4 );
	const initialTriVerts = new Float32Array( vertexCount * 4 );
	const staticUvs = new Float32Array( vertexCount * 2 );

	for ( let i = 0; i < ribbonCount; i ++ ) {

		const u = ( i + 0.5 ) / ribbonCount;
		const theta = i * 2.39996323;
		const phi = Math.acos( 1 - 2 * ( ( i * 0.6180339887 ) % 1 ) );
		const r = 0.72 + ( u * 1.95 );

		const px = CORE_CENTER[ 0 ] + Math.cos( theta ) * Math.sin( phi ) * r;
		const py = CORE_CENTER[ 1 ] + Math.cos( phi ) * r * 0.82;
		const pz = CORE_CENTER[ 2 ] + Math.sin( theta ) * Math.sin( phi ) * r;

		const o4 = i * 4;
		initialState[ o4 ] = px;
		initialState[ o4 + 1 ] = py;
		initialState[ o4 + 2 ] = pz;
		initialState[ o4 + 3 ] = ( i % 1024 ) / 1024;

		initialVel[ o4 ] = - Math.sin( theta ) * 1.1;
		initialVel[ o4 + 1 ] = Math.cos( theta * 2.0 ) * 0.28;
		initialVel[ o4 + 2 ] = Math.cos( theta ) * 1.1;
		initialVel[ o4 + 3 ] = ( i % 7 === 0 ) ? 0.95 : 0.12;

		for ( let v = 0; v < 3; v ++ ) {

			const vo = ( i * 3 + v ) * 4;
			initialTriVerts[ vo ] = px + ( v === 1 ? 0.012 : 0 );
			initialTriVerts[ vo + 1 ] = py + ( v === 2 ? 0.008 : 0 );
			initialTriVerts[ vo + 2 ] = pz;
			initialTriVerts[ vo + 3 ] = initialVel[ o4 + 3 ];

		}

		const uvo = i * 6;
		staticUvs[ uvo ] = 0.0; staticUvs[ uvo + 1 ] = 0.0;
		staticUvs[ uvo + 2 ] = 1.0; staticUvs[ uvo + 3 ] = 0.5;
		staticUvs[ uvo + 4 ] = 0.0; staticUvs[ uvo + 5 ] = 1.0;

	}

	const stateBuffer = new THREE.StorageBuffer( initialState, {
		device,
		stride: 16,
		itemSize: 4,
		usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
		bindless: true,
		label: 'LorentzPlasmaState',
	} );

	const velBuffer = new THREE.StorageBuffer( initialVel, {
		device,
		stride: 16,
		itemSize: 4,
		usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
		bindless: true,
		label: 'LorentzPlasmaVelocity',
	} );

	const triVertexBuffer = new THREE.StorageBuffer( initialTriVerts, {
		device,
		stride: 16,
		itemSize: 4,
		usage: BufferUsage.STORAGE | BufferUsage.VERTEX | BufferUsage.COPY_DST,
		bindless: true,
		label: 'LorentzPlasmaTriangleVertices',
	} );

	const computeHlsl = `
		cbuffer PlasmaParams : register( b0 ) {
			float time;
			float delta;
			float pulseStrength;
			float regimeMix;
			float4 attractorPos;
			float4 cameraPos;
			uint stateUavIndex;
			uint velUavIndex;
			uint triUavIndex;
			uint ribbonCount;
		};

		float3 curlField( float3 p, float t ) {
			float s1 = sin( p.y * 1.45 + t * 1.15 ) + cos( p.z * 1.35 - t * 0.85 );
			float s2 = sin( p.z * 1.55 + t * 0.95 ) + cos( p.x * 1.40 + t * 1.05 );
			float s3 = sin( p.x * 1.35 - t * 1.10 ) + cos( p.y * 1.60 + t * 0.75 );
			return float3( s1, s2 * 0.72, s3 ) * 0.85;
		}

		[numthreads( 256, 1, 1 )]
		void CSMain( uint3 id : SV_DispatchThreadID ) {
			if ( id.x >= ribbonCount ) return;

			RWStructuredBuffer<float4> states = ResourceDescriptorHeap[ NonUniformResourceIndex( stateUavIndex ) ];
			RWStructuredBuffer<float4> velocities = ResourceDescriptorHeap[ NonUniformResourceIndex( velUavIndex ) ];
			RWStructuredBuffer<float4> triVerts = ResourceDescriptorHeap[ NonUniformResourceIndex( triUavIndex ) ];

			float4 st = states[ id.x ];
			float4 vl = velocities[ id.x ];

			float3 core = float3( 0.0, 3.32, 0.0 );
			float3 rel = st.xyz - core;
			float dist = max( length( rel ), 0.12 );
			float3 radialDir = rel / dist;

			float targetOrbit = 0.75 + 1.85 * frac( st.w * 3.7 + float( id.x % 97u ) / 97.0 );
			float3 upAxis = normalize( float3( sin( time * 0.35 ) * 0.24, 1.0, cos( time * 0.29 ) * 0.24 ) );
			float3 swirlDir = normalize( cross( upAxis, radialDir ) + float3( 1e-4, 0.0, 0.0 ) );

			float3 confinement = radialDir * ( ( targetOrbit - dist ) * 3.4 ) - float3( 0.0, rel.y * 1.25, 0.0 );
			float3 lorentzSwirl = swirlDir * ( 2.4 + 1.35 / ( 0.45 + dist ) );
			float3 turbulence = curlField( st.xyz, time );

			float3 toAttractor = attractorPos.xyz - st.xyz;
			float attrDist = length( toAttractor );
			float3 pointerPull = ( attractorPos.w > 0.5 && attrDist < 4.5 )
				? normalize( toAttractor + 1e-4 ) * ( ( 4.5 - attrDist ) * 1.8 )
				: float3( 0.0, 0.0, 0.0 );

			float3 shockwave = radialDir * ( pulseStrength * 14.0 / ( 0.45 + dist ) ) + swirlDir * ( pulseStrength * 6.5 );

			float3 accel = confinement + lorentzSwirl + turbulence + pointerPull + shockwave;
			vl.xyz += accel * delta;
			vl.xyz *= exp( - 3.6 * delta );
			st.xyz += vl.xyz * delta;

			float floorY = ( length( st.xz ) < 2.8 ) ? -1.8 : 0.16;
			if ( st.y < floorY ) {
				st.y = floorY;
				vl.y = abs( vl.y ) * 0.65;
			}

			states[ id.x ] = st;
			velocities[ id.x ] = vl;

			float speed = length( vl.xyz );
			float3 fwd = speed > 1e-3 ? ( vl.xyz / speed ) : swirlDir;
			float3 toCam = normalize( cameraPos.xyz - st.xyz + float3( 0.0, 0.0, 1e-4 ) );
			float3 side = normalize( cross( fwd, toCam ) + float3( 0.0, 1e-4, 0.0 ) );

			// Fine micro-spark dimensions: crisp pinpricks & tiny streaks, never an opaque cloud
			float tailLen = clamp( 0.015 + speed * 0.006 + pulseStrength * 0.035, 0.014, 0.075 );
			float halfWidth = 0.0038 + 0.0028 * st.w + pulseStrength * 0.003;
			float heatTag = saturate( vl.w * 0.65 + saturate( speed * 0.10 ) * 0.35 + regimeMix * 0.35 );

			uint baseIdx = id.x * 3u;
			triVerts[ baseIdx + 0u ] = float4( st.xyz - fwd * tailLen + side * halfWidth, heatTag );
			triVerts[ baseIdx + 1u ] = float4( st.xyz + fwd * tailLen, heatTag );
			triVerts[ baseIdx + 2u ] = float4( st.xyz - fwd * tailLen - side * halfWidth, heatTag );
		}
	`;

	const workgroupsX = Math.ceil( ribbonCount / 256 );
	const computePass = new THREE.ComputePass( {
		name: 'LorentzPlasmaCompute',
		hlslSource: computeHlsl,
		workgroups: [ workgroupsX, 1, 1 ],
		uniforms: {
			time: 0,
			delta: 1 / 60,
			pulseStrength: 0,
			regimeMix: 0,
			attractorPos: [ 0, 3.32, 0, 0 ],
			cameraPos: [ 0, 2.45, 14.85, 1 ],
			stateUavIndex: stateBuffer.uavIndex,
			velUavIndex: velBuffer.uavIndex,
			triUavIndex: triVertexBuffer.uavIndex,
			ribbonCount,
		},
	} );

	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute( 'position', triVertexBuffer.asBufferAttribute( 4, 0, 16 ) );
	geometry.setAttribute( 'uv', new THREE.BufferAttribute( staticUvs, 2 ) );

	const ribbonVs = `
		cbuffer RibbonUniforms : register( b0 ) {
			float4x4 viewProj;
			float4 tintCold;
			float4 tintHot;
			float intensity;
			float time;
		};
		struct VIn {
			float4 posAndHeat : POSITION;
			float2 uv : TEXCOORD0;
		};
		struct VOut {
			float4 position : SV_POSITION;
			float2 uv : TEXCOORD0;
			float heat : TEXCOORD1;
		};
		VOut VSMain( VIn input ) {
			VOut o;
			o.position = mul( viewProj, float4( input.posAndHeat.xyz, 1.0 ) );
			o.uv = input.uv;
			o.heat = input.posAndHeat.w;
			return o;
		}
	`;

	const ribbonPs = `
		cbuffer RibbonUniforms : register( b0 ) {
			float4x4 viewProj;
			float4 tintCold;
			float4 tintHot;
			float intensity;
			float time;
		};
		struct PIn {
			float4 position : SV_POSITION;
			float2 uv : TEXCOORD0;
			float heat : TEXCOORD1;
		};
		float4 PSMain( PIn input ) : SV_TARGET {
			float across = saturate( 1.0 - abs( input.uv.y * 2.0 - 1.0 ) );
			float tipGlow = smoothstep( 0.0, 0.92, input.uv.x );
			// Pure polynomial falloff (avoids pow(0, x) NaN on D3D12)
			float coreProfile = ( across * across ) * ( 0.35 + 0.75 * tipGlow );
			float3 ionColor = lerp( tintCold.rgb, tintHot.rgb, saturate( input.heat ) );
			float3 hdrEmission = ionColor * ( coreProfile * intensity );
			return float4( max( hdrEmission, 0.0 ), saturate( coreProfile ) );
		}
	`;

	const ribbonMaterial = new THREE.HLSLMaterial( {
		name: 'LorentzPlasmaRibbonHLSL',
		vertexSource: ribbonVs,
		pixelSource: ribbonPs,
		transparent: true,
		depthTest: true,
		depthWrite: false,
		side: 2,
		blending: BlendMode.ADDITIVE,
		inputStreams: [
			{ semanticName: 'POSITION', semanticIndex: 0, format: VertexFormat.FLOAT4, inputSlot: 0, alignedByteOffset: 0, stride: 16, stepRate: 0 },
			{ semanticName: 'TEXCOORD', semanticIndex: 0, format: VertexFormat.FLOAT2, inputSlot: 1, alignedByteOffset: 0, stride: 8, stepRate: 0 },
		],
		uniforms: {
			viewProj: new THREE.Matrix4(),
			tintCold: [ 0.25, 0.90, 1.0, 1.0 ],
			tintHot: [ 1.0, 0.68, 0.25, 1.0 ],
			intensity: 1.15,
			time: 0,
		},
	} );

	const mesh = new THREE.Mesh( geometry, ribbonMaterial );
	mesh.name = 'LorentzPlasmaRibbonField';
	mesh.frustumCulled = false;
	mesh.castShadow = false;
	mesh.receiveShadow = false;
	mesh.userData = { instanceMask: 0x04, opaque: false, rayTracingShadow: false };

	const scratchVp = new THREE.Matrix4();

	return {
		ribbonCount,
		vertexCount,
		computePass,
		mesh,
		update( { elapsed, delta, camera, pulseStrength = 0, attractor = null, regime = 'twilight' } ) {

			const regimeMix = regime === 'forge' ? 0.72 : ( regime === 'cherenkov' ? - 0.35 : 0.0 );
			computePass.setUniform( 'time', elapsed );
			computePass.setUniform( 'delta', delta );
			computePass.setUniform( 'pulseStrength', pulseStrength );
			computePass.setUniform( 'regimeMix', regimeMix );
			computePass.setUniform( 'cameraPos', [ camera.position.x, camera.position.y, camera.position.z, 1 ] );
			if ( attractor ) {

				computePass.setUniform( 'attractorPos', [ attractor.x, attractor.y, attractor.z, 1 ] );

			} else {

				computePass.setUniform( 'attractorPos', [ 0, 3.32, 0, 0 ] );

			}

			computeD3D12ViewProjection( THREE, camera, scratchVp );
			ribbonMaterial.setUniform( 'viewProj', scratchVp.elements );
			ribbonMaterial.setUniform( 'time', elapsed );
			ribbonMaterial.setUniform( 'intensity', 1.10 + pulseStrength * 1.65 );

			if ( regime === 'forge' ) {

				ribbonMaterial.setUniform( 'tintCold', [ 1.0, 0.50, 0.14, 1.0 ] );
				ribbonMaterial.setUniform( 'tintHot', [ 1.0, 0.88, 0.45, 1.0 ] );

			} else if ( regime === 'cherenkov' ) {

				ribbonMaterial.setUniform( 'tintCold', [ 0.10, 0.82, 1.0, 1.0 ] );
				ribbonMaterial.setUniform( 'tintHot', [ 0.72, 0.99, 1.0, 1.0 ] );

			} else {

				ribbonMaterial.setUniform( 'tintCold', [ 0.25, 0.90, 1.0, 1.0 ] );
				ribbonMaterial.setUniform( 'tintHot', [ 1.0, 0.68, 0.25, 1.0 ] );

			}

		},
		dispose() {

			computePass.dispose();
			ribbonMaterial.dispose();
			triVertexBuffer.dispose();
			velBuffer.dispose();
			stateBuffer.dispose();

		},
	};

}

/**
 * 3. Bindless Thin-Film Interference Containment Halo around the compact 0.34m Quantum Core.
 * Uses pure bindless `Texture2D.Load()` (no unbound static sampler slot in `HLSLMaterial`)
 * and `BlendMode.ALPHA` so it forms a translucent iridescent magnetic bubble rather than a whiteout.
 */
export function createQuantumCoreShell( THREE, waveguideTexture ) {

	const vsSource = `
		cbuffer CoreShellFrame : register( b0 ) {
			float4x4 mvp;
			float4x4 model;
			float4 cameraPos;
			float time;
			float filmThickness;
			float pulseBoost;
			uint waveguideIndex;
		};
		struct VIn {
			float3 position : POSITION;
			float3 normal : NORMAL;
			float2 uv : TEXCOORD0;
		};
		struct VOut {
			float4 position : SV_POSITION;
			float3 worldPosition : TEXCOORD0;
			float3 worldNormal : TEXCOORD1;
			float2 uv : TEXCOORD2;
		};
		VOut VSMain( VIn input ) {
			float harmonic = sin( input.position.x * 6.0 + time * 2.2 ) *
				cos( input.position.y * 6.4 - time * 1.8 ) *
				sin( input.position.z * 5.8 + time * 2.0 );
			float disp = harmonic * ( 0.016 + pulseBoost * 0.032 );
			float3 displaced = input.position + input.normal * disp;
			VOut o;
			o.position = mul( mvp, float4( displaced, 1.0 ) );
			o.worldPosition = mul( model, float4( displaced, 1.0 ) ).xyz;
			o.worldNormal = normalize( mul( ( float3x3 )model, input.normal ) );
			o.uv = input.uv;
			return o;
		}
	`;

	const psSource = `
		cbuffer CoreShellFrame : register( b0 ) {
			float4x4 mvp;
			float4x4 model;
			float4 cameraPos;
			float time;
			float filmThickness;
			float pulseBoost;
			uint waveguideIndex;
		};
		struct PIn {
			float4 position : SV_POSITION;
			float3 worldPosition : TEXCOORD0;
			float3 worldNormal : TEXCOORD1;
			float2 uv : TEXCOORD2;
		};
		float4 PSMain( PIn input ) : SV_TARGET {
			float3 N = normalize( input.worldNormal );
			float3 V = normalize( cameraPos.xyz - input.worldPosition + 1e-5 );
			float cosTheta = saturate( abs( dot( N, V ) ) );
			float oneMinus = 1.0 - cosTheta;
			float fresnel = oneMinus * oneMinus * oneMinus;

			float opd = filmThickness * 0.0125 / max( 0.26, cosTheta );
			float3 interference = 0.5 + 0.5 * cos( opd * float3( 1.0, 1.18, 1.44 ) - time * 1.35 );

			float3 circuit = float3( 0.25, 0.88, 1.0 );
			if ( waveguideIndex != 0u ) {
				Texture2D<float4> circuitTex = ResourceDescriptorHeap[ NonUniformResourceIndex( waveguideIndex ) ];
				uint texW = 0u, texH = 0u;
				circuitTex.GetDimensions( texW, texH );
				if ( texW > 0u && texH > 0u ) {
					float2 wrappedUv = frac( input.uv * 2.0 + float2( time * 0.04, - time * 0.025 ) );
					int2 texel = clamp(
						int2( wrappedUv * float2( texW, texH ) ),
						int2( 0, 0 ),
						int2( int( texW ) - 1, int( texH ) - 1 )
					);
					circuit = circuitTex.Load( int3( texel, 0 ) ).rgb;
				}
			}

			float3 cyanCore = float3( 0.48, 0.94, 1.0 );
			float3 rimGlow = lerp( cyanCore, interference, 0.45 ) * ( 0.55 + 1.55 * fresnel ) + circuit * 0.35;
			rimGlow *= ( 1.0 + pulseBoost * 1.25 );
			float alpha = saturate( 0.06 + fresnel * 0.46 );
			return float4( max( rimGlow, 0.0 ), alpha );
		}
	`;

	const material = new THREE.HLSLMaterial( {
		name: 'QuantumCoreThinFilmHLSL',
		vertexSource: vsSource,
		pixelSource: psSource,
		transparent: true,
		depthTest: true,
		depthWrite: false,
		side: 2,
		blending: BlendMode.ALPHA,
		uniforms: {
			mvp: new THREE.Matrix4(),
			model: new THREE.Matrix4(),
			cameraPos: new THREE.Vector3(),
			time: 0,
			filmThickness: 520,
			pulseBoost: 0,
			waveguideIndex: waveguideTexture,
		},
	} );

	const mesh = new THREE.Mesh( new THREE.SphereGeometry( 0.50, 64, 48 ), material );
	mesh.name = 'QuantumCoreInterferenceShell';
	mesh.position.set( ...CORE_CENTER );
	mesh.castShadow = false;
	mesh.receiveShadow = false;
	mesh.userData = { instanceMask: 0x04, opaque: false, rayTracingShadow: false };

	const scratchVp = new THREE.Matrix4();
	const scratchMvp = new THREE.Matrix4();

	return {
		mesh,
		material,
		setFilmThickness( nm ) {

			material.setUniform( 'filmThickness', Number( nm ) || 520 );

		},
		update( { elapsed, camera, pulseBoost = 0 } ) {

			mesh.rotation.y = elapsed * 0.35;
			mesh.rotation.z = Math.sin( elapsed * 0.7 ) * 0.16;
			mesh.updateMatrixWorld();

			computeD3D12ViewProjection( THREE, camera, scratchVp );
			scratchMvp.multiplyMatrices( scratchVp, mesh.matrixWorld );

			material.setUniform( 'time', elapsed );
			material.setUniform( 'pulseBoost', pulseBoost );
			material.setUniform( 'mvp', scratchMvp.elements );
			material.setUniform( 'model', mesh.matrixWorld );
			material.setUniform( 'cameraPos', camera.position );

		},
		dispose() {

			material.dispose();

		},
	};

}

/**
 * 4. Self-contained SM 6.6 Multi-Mip Karis Anti-Firefly HDR Bloom Pass (`ChronosHDRBloomPass`).
 * Queries actual input texture bounds via `GetDimensions()` on every downsample & upsample stage,
 * eliminating the 50% X/Y clamp smear regardless of FSR 3.1 / DLSS renderScale or browser runtime version.
 */
const CHRONOS_BLOOM_DOWN_HLSL = `
cbuffer Params : register( b0 ) { uint4 gParams[ 8 ]; };

float Luma( float3 c ) {
	return dot( c, float3( 0.2126, 0.7152, 0.0722 ) );
}

float3 SanitizeHdr( float3 c ) {
	if ( any( isnan( c ) ) || any( isinf( c ) ) ) return float3( 0.0, 0.0, 0.0 );
	return clamp( c, 0.0, 22.0 );
}

[numthreads( 8, 8, 1 )]
void CSMain( uint3 id : SV_DispatchThreadID ) {
	uint2 outSize = uint2( gParams[ 0 ].z, gParams[ 0 ].w );
	if ( any( id.xy >= outSize ) ) return;

	Texture2D<float4> srcTex = ResourceDescriptorHeap[ gParams[ 0 ].x ];
	RWTexture2D<float4> dstTex = ResourceDescriptorHeap[ gParams[ 0 ].y ];

	uint inW = 0u, inH = 0u;
	srcTex.GetDimensions( inW, inH );
	if ( inW == 0u || inH == 0u ) {
		dstTex[ id.xy ] = float4( 0.0, 0.0, 0.0, 1.0 );
		return;
	}

	int2 inMax = int2( int( inW ) - 1, int( inH ) - 1 );
	float2 uv = ( float2( id.xy ) + 0.5 ) / float2( outSize );
	int2 center = int2( uv * float2( inW, inH ) );

	float threshold = asfloat( gParams[ 1 ].x );
	float knee = max( asfloat( gParams[ 1 ].y ), 1e-4 );
	uint isFirstMip = gParams[ 1 ].z;

	const int2 offsets[ 13 ] = {
		int2( 0, 0 ), int2( -2, 0 ), int2( 2, 0 ), int2( 0, -2 ), int2( 0, 2 ),
		int2( -1, -1 ), int2( 1, -1 ), int2( -1, 1 ), int2( 1, 1 ),
		int2( -2, -2 ), int2( 2, -2 ), int2( -2, 2 ), int2( 2, 2 )
	};

	float3 sum = float3( 0.0, 0.0, 0.0 );
	float weightSum = 0.0;

	[unroll]
	for ( int i = 0; i < 13; i ++ ) {
		int2 coord = clamp( center + offsets[ i ], int2( 0, 0 ), inMax );
		float3 c = SanitizeHdr( srcTex.Load( int3( coord, 0 ) ).rgb );
		float baseW = ( i == 0 ) ? 1.0 : 0.25;

		if ( isFirstMip != 0u ) {
			float lum = Luma( c );
			float soft = saturate( ( lum - threshold + knee ) / ( 2.0 * knee ) );
			float contrib = max( lum - threshold, 0.0 ) + soft * soft * knee * 0.5;
			c *= contrib / max( lum, 1e-4 );
			// Karis anti-firefly weight prevents isolated sub-pixel speculars from exploding
			baseW *= 1.0 / ( 1.0 + Luma( c ) * 0.14 );
		}

		sum += c * baseW;
		weightSum += baseW;
	}

	dstTex[ id.xy ] = float4( sum / max( weightSum, 1e-4 ), 1.0 );
}
`;

const CHRONOS_BLOOM_UP_HLSL = `
cbuffer Params : register( b0 ) { uint4 gParams[ 8 ]; };

float3 SanitizeHdr( float3 c ) {
	if ( any( isnan( c ) ) || any( isinf( c ) ) ) return float3( 0.0, 0.0, 0.0 );
	return clamp( c, 0.0, 22.0 );
}

[numthreads( 8, 8, 1 )]
void CSMain( uint3 id : SV_DispatchThreadID ) {
	uint2 outSize = uint2( gParams[ 0 ].z, gParams[ 0 ].w );
	if ( any( id.xy >= outSize ) ) return;

	Texture2D<float4> lowTex = ResourceDescriptorHeap[ gParams[ 0 ].x ];
	RWTexture2D<float4> dstTex = ResourceDescriptorHeap[ gParams[ 0 ].y ];
	Texture2D<float4> highAccum = ResourceDescriptorHeap[ gParams[ 1 ].x ];

	uint lowW = 0u, lowH = 0u;
	lowTex.GetDimensions( lowW, lowH );
	int2 lowMax = int2( max( int( lowW ), 1 ) - 1, max( int( lowH ), 1 ) - 1 );

	float2 uv = ( float2( id.xy ) + 0.5 ) / float2( outSize );
	int2 q = clamp( int2( uv * float2( max( lowW, 1u ), max( lowH, 1u ) ) ), int2( 0, 0 ), lowMax );
	int stepR = max( 1, int( round( asfloat( gParams[ 1 ].y ) ) ) );

	#define SampleLow( ox, oy ) SanitizeHdr( lowTex.Load( int3( clamp( q + int2( ox, oy ), int2( 0, 0 ), lowMax ), 0 ) ).rgb )
	float3 tent = SampleLow( 0, 0 ) * 4.0
		+ ( SampleLow( -stepR, 0 ) + SampleLow( stepR, 0 ) + SampleLow( 0, -stepR ) + SampleLow( 0, stepR ) ) * 2.0
		+ SampleLow( -stepR, -stepR ) + SampleLow( stepR, -stepR ) + SampleLow( -stepR, stepR ) + SampleLow( stepR, stepR );
	#undef SampleLow

	float3 highMip = SanitizeHdr( highAccum.Load( int3( id.xy, 0 ) ).rgb );
	float scatter = max( asfloat( gParams[ 1 ].z ), 0.0 );
	dstTex[ id.xy ] = float4( highMip + ( tent / 16.0 ) * scatter, 1.0 );
}
`;

const CHRONOS_BLOOM_COMBINE_HLSL = `
SamplerState CasimirLinearClampSampler : register( s0 );
cbuffer Params : register( b0 ) { uint4 gParams[ 8 ]; };

float3 SanitizeHdr( float3 c ) {
	if ( any( isnan( c ) ) || any( isinf( c ) ) ) return float3( 0.0, 0.0, 0.0 );
	return max( c, 0.0 );
}

[numthreads( 8, 8, 1 )]
void CSMain( uint3 id : SV_DispatchThreadID ) {
	uint2 outSize = uint2( gParams[ 0 ].z, gParams[ 0 ].w );
	if ( any( id.xy >= outSize ) ) return;

	Texture2D<float4> sceneTex = ResourceDescriptorHeap[ gParams[ 0 ].x ];
	RWTexture2D<float4> dstTex = ResourceDescriptorHeap[ gParams[ 0 ].y ];
	Texture2D<float4> glowTex = ResourceDescriptorHeap[ gParams[ 1 ].x ];

	float3 baseRgb = SanitizeHdr( sceneTex.Load( int3( id.xy, 0 ) ).rgb );
	float2 uv = ( float2( id.xy ) + 0.5 ) / float2( outSize );
	float3 glowRgb = SanitizeHdr( glowTex.SampleLevel( CasimirLinearClampSampler, uv, 0.0 ).rgb );
	float strength = max( asfloat( gParams[ 1 ].y ), 0.0 );

	dstTex[ id.xy ] = float4( baseRgb + glowRgb * strength, 1.0 );
}
`;

export function createChronosHDRBloomPass( THREE, options = {} ) {

	const dispatchGroups = ( w, h ) => [ Math.ceil( w / 8 ), Math.ceil( h / 8 ), 1 ];

	const pass = {
		type: 'BloomPass',
		id: options.id || 'BloomPass',
		name: options.name || options.id || 'BloomPass',
		threshold: Number( options.threshold ?? 1.32 ),
		knee: Number( options.knee ?? 0.55 ),
		strength: Number( options.strength ?? 0.26 ),
		radius: Number( options.radius ?? 1.0 ),
		enabled: options.enabled !== false,
		needsGBuffer: false,
		dependencies: [ 'TransparentForwardPass' ],
		device: null,
		renderer: null,
		pool: null,
		_pipelines: null,
		_resources: null,
		_output: null,
		_registered: false,
		_disposed: false,

		attach( renderer ) {

			this.renderer = renderer;
			this.device = renderer.device;
			if ( ! this._registered ) {

				const decl = { id: this.id, name: this.name, pass: this, dependencies: this.dependencies };
				renderer.renderGraph.insertPassBefore( 'CompositePass', decl );
				this._registered = true;

			}

			return this;

		},

		async compile( device, renderer = null ) {

			if ( this._pipelines && this.device === device ) return;
			this.device = device;
			this.renderer = renderer || this.renderer;
			this.pool = new TransientTexturePool( device );

			const makeStage = async ( hlslSource, label ) => {

				const cp = new THREE.ComputePass( {
					name: `ChronosBloom_${label}`,
					hlslSource,
					entryPoint: 'CSMain',
					bindless: true,
				} );
				await cp.compile( device );
				return cp;

			};

			this._pipelines = {
				down: await makeStage( CHRONOS_BLOOM_DOWN_HLSL, 'Down' ),
				up: await makeStage( CHRONOS_BLOOM_UP_HLSL, 'Up' ),
				combine: await makeStage( CHRONOS_BLOOM_COMBINE_HLSL, 'Combine' ),
			};

		},

		_ensureResources( width, height ) {

			if ( this._resources && this._resources.width === width && this._resources.height === height ) return;
			this.pool?.dispose();
			this.pool = new TransientTexturePool( this.device );

			const mipDim = ( div ) => [ Math.max( 1, Math.ceil( width / div ) ), Math.max( 1, Math.ceil( height / div ) ) ];
			const d0 = mipDim( 2 );
			const d1 = mipDim( 4 );
			const d2 = mipDim( 8 );
			const d3 = mipDim( 16 );
			const usage = TextureUsage.STORAGE | TextureUsage.SAMPLED;
			const alloc = ( name, size, aliasGroup, start, end ) => this.pool.create( name, {
				width: size[ 0 ],
				height: size[ 1 ],
				format: 'rgba16float',
				usage,
				aliasGroup,
				lifetimeStartPass: start,
				lifetimeEndPass: end,
				bindless: true,
			} );

			this._resources = {
				width,
				height,
				d0: alloc( 'cbloom.d0', d0, 1, 0, 6 ),
				d1: alloc( 'cbloom.d1', d1, 2, 1, 5 ),
				d2: alloc( 'cbloom.d2', d2, 3, 2, 4 ),
				d3: alloc( 'cbloom.d3', d3, 4, 3, 4 ),
				u2: alloc( 'cbloom.u2', d2, 5, 4, 5 ),
				u1: alloc( 'cbloom.u1', d1, 6, 5, 6 ),
				u0: alloc( 'cbloom.u0', d0, 7, 6, 7 ),
				sizes: { d0, d1, d2, d3 },
			};

			if ( this._output?.handle ) this.device.destroy( this._output );
			this._output = this.device.createTexture( {
				width,
				height,
				format: 'rgba16float',
				usage,
				bindless: true,
				label: 'ChronosHDRBloomOutput',
			} );

		},

		record( encoder, context ) {

			if ( ! this.enabled || ! this._pipelines ) return;
			const state = context.renderState;
			if ( ! state?.colorTarget ) return;

			const input = state.colorTarget;
			const viewport = context.viewport || this.renderer?.viewport || {};
			const width = input.width || viewport.width;
			const height = input.height || viewport.height;
			if ( ! width || ! height ) return;

			this._ensureResources( width, height );
			const r = this._resources;
			const p = this._pipelines;
			const acquire = ( name ) => this.pool.acquire( encoder, name );
			const release = ( name ) => this.pool.release( encoder, name );

			const downWords = ( src, dst, size, thresh, knee, isFirst ) => {

				const c = new Uint32Array( 32 );
				c[ 0 ] = this.device.getDescriptorIndex( src, 'srv' );
				c[ 1 ] = this.device.getDescriptorIndex( dst, 'uav' );
				c[ 2 ] = size[ 0 ];
				c[ 3 ] = size[ 1 ];
				c[ 4 ] = floatToUintBits( thresh );
				c[ 5 ] = floatToUintBits( knee );
				c[ 6 ] = isFirst ? 1 : 0;
				return c;

			};

			const upWords = ( low, high, dst, size, radius, scatter ) => {

				const c = new Uint32Array( 32 );
				c[ 0 ] = this.device.getDescriptorIndex( low, 'srv' );
				c[ 1 ] = this.device.getDescriptorIndex( dst, 'uav' );
				c[ 2 ] = size[ 0 ];
				c[ 3 ] = size[ 1 ];
				c[ 4 ] = this.device.getDescriptorIndex( high, 'srv' );
				c[ 5 ] = floatToUintBits( radius );
				c[ 6 ] = floatToUintBits( scatter );
				return c;

			};

			acquire( 'cbloom.d0' );
			p.down.record( encoder, {
				workgroups: dispatchGroups( ...r.sizes.d0 ),
				constants: downWords( input, r.d0, r.sizes.d0, this.threshold, this.knee, true ),
			} );

			acquire( 'cbloom.d1' );
			p.down.record( encoder, {
				workgroups: dispatchGroups( ...r.sizes.d1 ),
				constants: downWords( r.d0, r.d1, r.sizes.d1, 0, 1e-4, false ),
			} );

			acquire( 'cbloom.d2' );
			p.down.record( encoder, {
				workgroups: dispatchGroups( ...r.sizes.d2 ),
				constants: downWords( r.d1, r.d2, r.sizes.d2, 0, 1e-4, false ),
			} );

			acquire( 'cbloom.d3' );
			p.down.record( encoder, {
				workgroups: dispatchGroups( ...r.sizes.d3 ),
				constants: downWords( r.d2, r.d3, r.sizes.d3, 0, 1e-4, false ),
			} );

			acquire( 'cbloom.u2' );
			p.up.record( encoder, {
				workgroups: dispatchGroups( ...r.sizes.d2 ),
				constants: upWords( r.d3, r.d2, r.u2, r.sizes.d2, this.radius, 0.85 ),
			} );
			release( 'cbloom.d3' );
			release( 'cbloom.d2' );

			acquire( 'cbloom.u1' );
			p.up.record( encoder, {
				workgroups: dispatchGroups( ...r.sizes.d1 ),
				constants: upWords( r.u2, r.d1, r.u1, r.sizes.d1, this.radius, 0.85 ),
			} );
			release( 'cbloom.u2' );
			release( 'cbloom.d1' );

			acquire( 'cbloom.u0' );
			p.up.record( encoder, {
				workgroups: dispatchGroups( ...r.sizes.d0 ),
				constants: upWords( r.u1, r.d0, r.u0, r.sizes.d0, this.radius, 0.85 ),
			} );
			release( 'cbloom.u1' );
			release( 'cbloom.d0' );

			const combineC = new Uint32Array( 32 );
			combineC[ 0 ] = this.device.getDescriptorIndex( input, 'srv' );
			combineC[ 1 ] = this.device.getDescriptorIndex( this._output, 'uav' );
			combineC[ 2 ] = width;
			combineC[ 3 ] = height;
			combineC[ 4 ] = this.device.getDescriptorIndex( r.u0, 'srv' );
			combineC[ 5 ] = floatToUintBits( this.strength );
			p.combine.record( encoder, {
				workgroups: dispatchGroups( width, height ),
				constants: combineC,
			} );

			release( 'cbloom.u0' );
			state.colorTarget = this._output;

		},

		setEnabled( flag ) {

			this.enabled = flag !== false;
			return this;

		},

		dispose() {

			if ( this._disposed ) return;
			this._disposed = true;
			for ( const cp of Object.values( this._pipelines || {} ) ) cp.dispose?.();
			if ( this._output?.handle ) this.device?.destroy( this._output );
			this.pool?.dispose();
			this._output = null;
			this._pipelines = null;
			this.pool = null;
			if ( this._registered ) {

				try {

					this.renderer?.renderGraph?.removePass( this.id );

				} catch {}

			}

		},
	};

	return pass;

}

/**
 * 5. Scalar-Uniform `HLSLPostPass` (`OpticalVolumetricGrade`).
 * Uses exclusively scalar `float` uniforms so DXC reflection packing works identically across
 * all Casimir versions, and jitters 20 luminance-clamped taps with interleaved gradient noise
 * so zero dotted radial circles or horizontal smear bars can ever appear.
 */
export function createOpticalVolumetricPostPass( HLSLPostPass ) {

	const pass = new HLSLPostPass( {
		id: 'OpticalVolumetricGrade',
		uniforms: {
			coreU: 0.5,
			coreV: 0.46,
			coreVis: 1.0,
			shaftDensity: 0.85,
			skyU: 0.5,
			skyV: 0.08,
			skyVis: 1.0,
			tintR: 0.36,
			tintG: 0.90,
			tintB: 1.0,
			dispersionStrength: 0.24,
			vignetteStrength: 0.28,
			sharpenAmount: 0.20,
		},
		hlslSource: `
			Texture2D<float4> src = ResourceDescriptorHeap[ inputIndex ];
			int2 dims = int2( width, height );
			int2 hi = max( dims - int2( 1, 1 ), int2( 0, 0 ) );
			int2 px = clamp( int2( pixel ), int2( 0, 0 ), hi );
			float2 centered = uv - 0.5;
			float r2 = dot( centered, centered );

			// 1. Subtle Cauchy optical edge dispersion (clamped & NaN-safe)
			int2 dispOffset = int2( centered * ( r2 * dispersionStrength * float2( width, height ) * 0.010 ) );
			float3 baseRgb = inputColor.rgb;
			if ( any( isnan( baseRgb ) ) || any( isinf( baseRgb ) ) ) baseRgb = float3( 0.0, 0.0, 0.0 );
			float rChan = src.Load( int3( clamp( px + dispOffset, int2( 0, 0 ), hi ), 0 ) ).r;
			float bChan = src.Load( int3( clamp( px - dispOffset, int2( 0, 0 ), hi ), 0 ) ).b;
			if ( isnan( rChan ) || isinf( rChan ) ) rChan = baseRgb.r;
			if ( isnan( bChan ) || isinf( bChan ) ) bChan = baseRgb.b;
			float3 color = float3( rChan, baseRgb.g, bChan );

			// 2. Crisp micro-contrast unsharp detail recovery
			float3 n0 = src.Load( int3( clamp( px + int2( 1, 0 ), int2( 0, 0 ), hi ), 0 ) ).rgb;
			float3 n1 = src.Load( int3( clamp( px - int2( 1, 0 ), int2( 0, 0 ), hi ), 0 ) ).rgb;
			float3 n2 = src.Load( int3( clamp( px + int2( 0, 1 ), int2( 0, 0 ), hi ), 0 ) ).rgb;
			float3 n3 = src.Load( int3( clamp( px - int2( 0, 1 ), int2( 0, 0 ), hi ), 0 ) ).rgb;
			float3 neighbors = clamp( ( n0 + n1 + n2 + n3 ) * 0.25, 0.0, 1.5 );
			color += clamp( color - neighbors, -0.25, 0.25 ) * sharpenAmount;

			// Per-pixel Interleaved Gradient Noise jitter eliminates discrete stepping dots
			float jitter = frac( 52.9829189 * frac( dot( float2( px ), float2( 0.06711056, 0.00583715 ) ) ) );
			float3 flareTint = float3( tintR, tintG, tintB );

			// 3. Clamped, Jittered Dual Tyndall Volumetric Dust Shafts (Core + Overhead Skylight Oculus)
			if ( shaftDensity > 0.001 ) {
				float2 coreUv = float2( coreU, coreV );
				if ( coreVis > 0.01 ) {
					float2 toCore = coreUv - uv;
					float distCore = length( toCore );
					if ( distCore < 0.65 ) {
						float2 stepUv = toCore * 0.019;
						float2 sampleUv = uv + stepUv * jitter;
						float3 accumShafts = float3( 0.0, 0.0, 0.0 );
						float decay = 1.0;

						[unroll]
						for ( int tap = 0; tap < 18; tap ++ ) {
							sampleUv += stepUv;
							int2 sp = clamp( int2( sampleUv * float2( width, height ) ), int2( 0, 0 ), hi );
							float3 tapRgb = src.Load( int3( sp, 0 ) ).rgb;
							tapRgb = ( any( isnan( tapRgb ) ) || any( isinf( tapRgb ) ) ) ? float3( 0.0, 0.0, 0.0 ) : clamp( tapRgb, 0.0, 1.05 );
							float luma = dot( tapRgb, float3( 0.2126, 0.7152, 0.0722 ) );
							accumShafts += tapRgb * smoothstep( 0.70, 1.02, luma ) * decay;
							decay *= 0.92;
						}

						float radialMask = exp( - distCore * 3.6 );
						color += accumShafts * ( 0.011 * shaftDensity * coreVis * radialMask ) * ( 0.55 + 0.55 * flareTint );
					}
				}

				// Dusty daylight rays pouring downward from the circular top Skylight Oculus
				float2 skyUvTarget = float2( skyU, skyV );
				if ( skyVis > 0.01 ) {
					float2 skyDelta = ( skyUvTarget - uv ) * 0.024;
					float2 skyUv = uv + skyDelta * jitter;
					float3 skyAccum = float3( 0.0, 0.0, 0.0 );
					float skyDecay = 1.0;

					[unroll]
					for ( int stap = 0; stap < 16; stap ++ ) {
						skyUv += skyDelta;
						int2 ssp = clamp( int2( skyUv * float2( width, height ) ), int2( 0, 0 ), hi );
						float3 sRgb = src.Load( int3( ssp, 0 ) ).rgb;
						sRgb = ( any( isnan( sRgb ) ) || any( isinf( sRgb ) ) ) ? float3( 0.0, 0.0, 0.0 ) : clamp( sRgb, 0.0, 1.05 );
						float sLuma = dot( sRgb, float3( 0.2126, 0.7152, 0.0722 ) );
						skyAccum += sRgb * smoothstep( 0.65, 1.0, sLuma ) * skyDecay;
						skyDecay *= 0.92;
					}
					float coneMask = exp( - abs( uv.x - skyUvTarget.x ) * 3.2 ) * smoothstep( 0.78, 0.02, uv.y );
					color += skyAccum * ( 0.016 * shaftDensity * skyVis * coneMask ) * float3( 0.86, 0.93, 1.0 );
				}
			}

			float vignette = 1.0 - vignetteStrength * smoothstep( 0.16, 0.84, r2 );
			return float4( saturate( max( color * vignette, 0.0 ) ), 1.0 );
		`,
	} );

	return pass;

}
