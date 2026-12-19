/**
 * Custom Direct3D 12 Shader Model 6.6 GPU effects built directly with `@casimir-gpu/gpu`
 * and `@casimir-gpu/three` low-level bindless primitives (`StorageBuffer`, `ComputePass`,
 * `HLSLMaterial`, and `HLSLPostPass`), anchored at the suspended Quantum Core (0, 3.45, 0).
 */

import { BlendMode, BufferUsage, VertexFormat } from '@casimir-gpu/gpu';
import { CORE_CENTER } from './scene-spec.mjs';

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

export function createLorentzPlasmaSystem( THREE, device, options = {} ) {

	const ribbonCount = options.ribbonCount ?? 16384;
	const vertexCount = ribbonCount * 3;

	const initialState = new Float32Array( ribbonCount * 4 );
	const initialVel = new Float32Array( ribbonCount * 4 );
	const initialTriVerts = new Float32Array( vertexCount * 4 );
	const staticUvs = new Float32Array( vertexCount * 2 );

	for ( let i = 0; i < ribbonCount; i ++ ) {

		const u = ( i + 0.5 ) / ribbonCount;
		const theta = i * 2.39996323;
		const phi = Math.acos( 1 - 2 * ( ( i * 0.6180339887 ) % 1 ) );
		const r = 0.95 + ( u * 2.35 );

		const px = CORE_CENTER[ 0 ] + Math.cos( theta ) * Math.sin( phi ) * r;
		const py = CORE_CENTER[ 1 ] + Math.cos( phi ) * r * 0.78;
		const pz = CORE_CENTER[ 2 ] + Math.sin( theta ) * Math.sin( phi ) * r;

		const o4 = i * 4;
		initialState[ o4 ] = px;
		initialState[ o4 + 1 ] = py;
		initialState[ o4 + 2 ] = pz;
		initialState[ o4 + 3 ] = ( i % 1024 ) / 1024;

		initialVel[ o4 ] = - Math.sin( theta ) * 1.4;
		initialVel[ o4 + 1 ] = Math.cos( theta * 2.0 ) * 0.35;
		initialVel[ o4 + 2 ] = Math.cos( theta ) * 1.4;
		initialVel[ o4 + 3 ] = ( i % 5 === 0 ) ? 1.0 : 0.15;

		for ( let v = 0; v < 3; v ++ ) {

			const vo = ( i * 3 + v ) * 4;
			initialTriVerts[ vo ] = px + ( v === 1 ? 0.03 : 0 );
			initialTriVerts[ vo + 1 ] = py + ( v === 2 ? 0.02 : 0 );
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
		usage: BufferUsage.STORAGE | BufferUsage.VERTEX | BufferUsage.RT_BUILD | BufferUsage.COPY_DST,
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
			return float3( s1, s2 * 0.72, s3 ) * 0.95;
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
			float dist = max( length( rel ), 0.08 );
			float3 radialDir = rel / dist;

			// Confine plasma ribbons inside & around the 2.48m suspended gyroscope rings + pit vortex!
			float targetOrbit = 0.88 + 1.95 * frac( st.w * 3.7 + float( id.x % 97u ) / 97.0 );
			float3 upAxis = normalize( float3( sin( time * 0.35 ) * 0.28, 1.0, cos( time * 0.29 ) * 0.28 ) );
			float3 swirlDir = normalize( cross( upAxis, radialDir ) + float3( 1e-4, 0.0, 0.0 ) );

			float3 confinement = radialDir * ( ( targetOrbit - dist ) * 3.6 ) - float3( 0.0, rel.y * 1.45, 0.0 );
			float3 lorentzSwirl = swirlDir * ( 2.95 + 1.75 / ( 0.35 + dist ) );
			float3 turbulence = curlField( st.xyz, time );

			float3 toAttractor = attractorPos.xyz - st.xyz;
			float attrDist = length( toAttractor );
			float3 pointerPull = ( attractorPos.w > 0.5 && attrDist < 4.8 )
				? normalize( toAttractor + 1e-4 ) * ( ( 4.8 - attrDist ) * 2.0 )
				: float3( 0.0, 0.0, 0.0 );

			float3 shockwave = radialDir * ( pulseStrength * 16.0 / ( 0.45 + dist ) ) + swirlDir * ( pulseStrength * 7.5 );

			float3 accel = confinement + lorentzSwirl + turbulence + pointerPull + shockwave;
			vl.xyz += accel * delta;
			vl.xyz *= pow( 0.94, delta * 60.0 );
			st.xyz += vl.xyz * delta;

			// Allow central pit vortex dip while guarding outer basalt floor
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

			float tailLen = clamp( 0.048 + speed * 0.024 + pulseStrength * 0.09, 0.042, 0.29 );
			float halfWidth = 0.013 + 0.008 * st.w + pulseStrength * 0.008;
			float heatTag = saturate( vl.w * 0.7 + saturate( speed * 0.11 ) * 0.45 + regimeMix * 0.35 );

			uint baseIdx = id.x * 3u;
			triVerts[ baseIdx + 0u ] = float4( st.xyz - fwd * tailLen + side * halfWidth, heatTag );
			triVerts[ baseIdx + 1u ] = float4( st.xyz + fwd * ( tailLen * 0.95 ), heatTag );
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
			cameraPos: [ 0, 3, 14, 1 ],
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
			float across = 1.0 - abs( input.uv.y * 2.0 - 1.0 );
			float tipGlow = smoothstep( 0.0, 0.92, input.uv.x );
			float coreProfile = pow( saturate( across ), 1.75 ) * ( 0.45 + 0.85 * tipGlow );
			float3 ionColor = lerp( tintCold.rgb, tintHot.rgb, saturate( input.heat ) );
			float3 hdrEmission = ionColor * coreProfile * intensity;
			return float4( hdrEmission, saturate( coreProfile ) );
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
			tintCold: [ 0.22, 0.92, 1.0, 1.0 ],
			tintHot: [ 1.0, 0.65, 0.20, 1.0 ],
			intensity: 4.4,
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
			ribbonMaterial.setUniform( 'intensity', 4.1 + pulseStrength * 4.8 );

			if ( regime === 'forge' ) {

				ribbonMaterial.setUniform( 'tintCold', [ 1.0, 0.44, 0.12, 1.0 ] );
				ribbonMaterial.setUniform( 'tintHot', [ 1.0, 0.86, 0.42, 1.0 ] );

			} else if ( regime === 'cherenkov' ) {

				ribbonMaterial.setUniform( 'tintCold', [ 0.08, 0.78, 1.0, 1.0 ] );
				ribbonMaterial.setUniform( 'tintHot', [ 0.65, 0.98, 1.0, 1.0 ] );

			} else {

				ribbonMaterial.setUniform( 'tintCold', [ 0.22, 0.92, 1.0, 1.0 ] );
				ribbonMaterial.setUniform( 'tintHot', [ 1.0, 0.65, 0.20, 1.0 ] );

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
			float harmonic = sin( input.position.x * 5.2 + time * 2.4 ) *
				cos( input.position.y * 5.8 - time * 1.9 ) *
				sin( input.position.z * 5.0 + time * 2.1 );
			float disp = harmonic * ( 0.036 + pulseBoost * 0.055 );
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
		SamplerState WrapSampler : register( s0 );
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
			float3 V = normalize( cameraPos.xyz - input.worldPosition );
			float cosTheta = abs( dot( N, V ) );
			float fresnel = pow( 1.0 - saturate( cosTheta ), 2.65 );

			float opd = filmThickness * 0.0125 / max( 0.24, cosTheta );
			float3 interference = 0.5 + 0.5 * cos( opd * float3( 1.0, 1.18, 1.44 ) - time * 1.35 );

			Texture2D<float4> circuitTex = ResourceDescriptorHeap[ NonUniformResourceIndex( waveguideIndex ) ];
			float2 scrolledUv = input.uv * float2( 2.0, 2.0 ) + float2( time * 0.045, - time * 0.03 );
			float3 circuit = circuitTex.SampleLevel( WrapSampler, scrolledUv, 0.0 ).rgb;

			float lattice = smoothstep( 0.55, 0.96, abs( sin( input.worldPosition.y * 18.0 - time * 4.2 ) ) );
			float3 rimGlow = interference * ( 0.65 + 2.4 * fresnel ) + circuit * ( 0.85 + 1.4 * lattice );
			rimGlow *= ( 1.4 + pulseBoost * 2.2 );
			float alpha = saturate( 0.16 + fresnel * 0.78 );
			return float4( rimGlow * alpha, alpha );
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
		blending: BlendMode.ADDITIVE,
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

	const mesh = new THREE.Mesh( new THREE.SphereGeometry( 0.78, 72, 54 ), material );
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

export function createOpticalVolumetricPostPass( HLSLPostPass ) {

	const pass = new HLSLPostPass( {
		id: 'OpticalVolumetricGrade',
		uniforms: {
			coreScreen: [ 0.5, 0.5, 1.0, 0.85 ],
			skylightScreen: [ 0.5, 0.08, 1.0 ],
			flareTint: [ 0.36, 0.90, 1.0 ],
			dispersionStrength: 0.40,
			vignetteStrength: 0.34,
			sharpenAmount: 0.28,
		},
		hlslSource: `
			Texture2D<float4> src = ResourceDescriptorHeap[ inputIndex ];
			int2 dims = int2( width, height );
			int2 hi = dims - int2( 1, 1 );
			int2 px = int2( pixel );
			float2 centered = uv - 0.5;
			float r2 = dot( centered, centered );

			// 1. Cauchy optical edge chromatic dispersion
			int2 dispOffset = int2( centered * ( r2 * dispersionStrength * float2( width, height ) * 0.016 ) );
			float rChan = src.Load( int3( clamp( px + dispOffset, int2( 0, 0 ), hi ), 0 ) ).r;
			float gChan = inputColor.g;
			float bChan = src.Load( int3( clamp( px - dispOffset, int2( 0, 0 ), hi ), 0 ) ).b;
			float3 color = float3( rChan, gChan, bChan );

			// 2. Micro-contrast unsharp detail recovery
			float3 neighbors = (
				src.Load( int3( clamp( px + int2( 1, 0 ), int2( 0, 0 ), hi ), 0 ) ).rgb +
				src.Load( int3( clamp( px - int2( 1, 0 ), int2( 0, 0 ), hi ), 0 ) ).rgb +
				src.Load( int3( clamp( px + int2( 0, 1 ), int2( 0, 0 ), hi ), 0 ) ).rgb +
				src.Load( int3( clamp( px - int2( 0, 1 ), int2( 0, 0 ), hi ), 0 ) ).rgb
			) * 0.25;
			color += ( color - neighbors ) * sharpenAmount;

			// 3. Dual Tyndall Volumetric Shafts (Quantum Core + Overhead Skylight Oculus God-Rays!)
			if ( coreScreen.w > 0.001 ) {
				if ( coreScreen.z > 0.01 ) {
					float2 deltaUv = ( coreScreen.xy - uv ) * 0.055;
					float2 sampleUv = uv;
					float3 accumShafts = float3( 0.0, 0.0, 0.0 );
					float decay = 1.0;

					[unroll]
					for ( int tap = 0; tap < 14; tap ++ ) {
						sampleUv += deltaUv;
						int2 sp = clamp( int2( sampleUv * float2( width, height ) ), int2( 0, 0 ), hi );
						float3 tapRgb = src.Load( int3( sp, 0 ) ).rgb;
						float luma = dot( tapRgb, float3( 0.2126, 0.7152, 0.0722 ) );
						accumShafts += tapRgb * smoothstep( 0.58, 1.15, luma ) * decay;
						decay *= 0.915;
					}

					float radialMask = exp( - length( uv - coreScreen.xy ) * 2.1 );
					color += accumShafts * ( 0.040 * coreScreen.w * coreScreen.z * ( 0.45 + 0.85 * radialMask ) ) * ( 0.55 + 0.65 * flareTint );

					float dy = abs( uv.y - coreScreen.y );
					float dx = abs( uv.x - coreScreen.x );
					float streak = exp( - dy * 135.0 ) * exp( - dx * 3.8 ) * coreScreen.z * coreScreen.w;
					color += flareTint * ( streak * 0.22 );
				}

				// Overhead Skylight Oculus Dusty Daylight Shafts pouring downward (matching top of concept art!)
				if ( skylightScreen.z > 0.01 ) {
					float2 skyDelta = ( skylightScreen.xy - uv ) * 0.048;
					float2 skyUv = uv;
					float3 skyAccum = float3( 0.0, 0.0, 0.0 );
					float skyDecay = 1.0;

					[unroll]
					for ( int stap = 0; stap < 10; stap ++ ) {
						skyUv += skyDelta;
						int2 ssp = clamp( int2( skyUv * float2( width, height ) ), int2( 0, 0 ), hi );
						float3 sRgb = src.Load( int3( ssp, 0 ) ).rgb;
						float sLuma = dot( sRgb, float3( 0.2126, 0.7152, 0.0722 ) );
						skyAccum += sRgb * smoothstep( 0.55, 1.05, sLuma ) * skyDecay;
						skyDecay *= 0.91;
					}
					float coneMask = exp( - abs( uv.x - skylightScreen.x ) * 2.8 ) * smoothstep( 0.95, 0.05, uv.y );
					color += skyAccum * ( 0.028 * coreScreen.w * skylightScreen.z * coneMask ) * float3( 0.84, 0.92, 1.0 );
				}
			}

			float vignette = 1.0 - vignetteStrength * smoothstep( 0.14, 0.80, r2 );
			return float4( saturate( max( color * vignette, 0.0 ) ), 1.0 );
		`,
	} );

	return pass;

}
