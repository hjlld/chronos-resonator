function floatBits( value ) {

	return new Float32Array( new Uint32Array( [ Number( value ) >>> 0 ] ).buffer )[ 0 ];

}

/**
 * Quantizes a signed normal-scale component into a packed 16-bit word.
 * @param {number} value - Normal-scale component.
 * @returns {number} Unsigned fixed-point bits.
 */
export function packNormalScaleWord( value ) {

	return Math.min( 65535, Math.max( 0, Math.round( Math.min( 7.999755859375, Math.max( - 8, Number( value ) || 0 ) ) * 4096 ) + 32768 ) );

}

/**
 * Converts legacy named DrawUniforms values to the compact 256-byte encoding.
 * @param {Record<string, unknown>} values - Legacy named constants.
 * @returns {Record<string, unknown>} Constants using the shader bit conventions.
 */
export function packLegacyBuiltinUniforms( values ) {

	const material = values.materialParams || [ values.roughness ?? 1, values.metalness ?? 0, 0, 0 ];
	const normalAndEnv = values.normalAndEnv || [ 1, 1, values.envMapIntensity ?? 1, 0 ];
	const emissive = values.emissive || [ 0, 0, 0, 0 ];
	const emissiveValues = Array.isArray( emissive ) || ArrayBuffer.isView( emissive )
		? [ emissive[ 0 ], emissive[ 1 ], emissive[ 2 ], emissive[ 3 ] ]
		: [ emissive.r, emissive.g, emissive.b, emissive.a ?? 0 ];
	const emissiveIntensity = Number( values.emissiveIntensity ?? 1 );
	const packedNormal = packNormalScaleWord( normalAndEnv[ 0 ] ?? 1 ) | ( packNormalScaleWord( normalAndEnv[ 1 ] ?? 1 ) << 16 );
	const ambient = values.ambient || [ 0, 0, 0, 1 ], cameraPos = values.cameraPos || [ 0, 0, 0, 1 ];
	const envIntensity = Math.min( 255.99609375, Math.max( 0, Number( normalAndEnv[ 2 ] ?? 1 ) || 0 ) );
	const envIndex = values.envMapIndex ?? 0xffffffff;
	return { ...values,
		materialParams: [ material[ 0 ] ?? 1, material[ 1 ] ?? 0, floatBits( packedNormal ), floatBits( material[ 3 ] ?? 0 ) ],
		emissive: [ ( emissiveValues[ 0 ] ?? 0 ) * emissiveIntensity,
			( emissiveValues[ 1 ] ?? 0 ) * emissiveIntensity,
			( emissiveValues[ 2 ] ?? 0 ) * emissiveIntensity, emissiveValues[ 3 ] ?? 0 ],
		ambient: [ ambient[ 0 ] ?? 0, ambient[ 1 ] ?? 0, ambient[ 2 ] ?? 0, floatBits( material[ 2 ] ?? 0 ) ],
		cameraPos: [ cameraPos[ 0 ] ?? 0, cameraPos[ 1 ] ?? 0, cameraPos[ 2 ] ?? 0, floatBits( values.instanceColorIndex ?? 0 ) ],
		lightCount: ( ( Number( values.lightCount ) || 0 ) & 0xffff ) | Math.round( envIntensity * 256 ) << 16,
		flags: ( ( Number( values.flags ) || 0 ) & 0xffff ) | ( ( envIndex === 0xffffffff || envIndex > 0xffff ? 0xffff : envIndex ) << 16 ) };

}

/**
 * Packs one standard draw into a caller-owned uniform ring.
 * @param {Float32Array} floatView - Ring view addressed in 32-bit words.
 * @param {Uint32Array} uintView - Integer view over the same ring.
 * @param {number} offset - Destination word offset.
 * @param {import('@casimir-gpu/three').Object3D} mesh - Draw object.
 * @param {import('@casimir-gpu/three').Material} material - Built-in material.
 * @param {Record<string, unknown>} frame - NativeRenderer frame context.
 * @param {Record<string, unknown>} resources - Geometry and renderer resources.
 * @returns {number} Stride in bytes.
 */
export function packBuiltinDraw( floatView, uintView, offset, mesh, material, frame, resources ) {

	const model = mesh.matrixWorld.elements, viewProj = frame.viewProj;
	for ( let i = 0; i < 16; i ++ ) floatView[ offset + i ] = model[ i ];
	for ( let i = 0; i < 16; i ++ ) floatView[ offset + 16 + i ] = viewProj[ i ];
	const base = material.color ?? { r: 1, g: 1, b: 1 }, emissive = material.emissive ?? { r: 0, g: 0, b: 0 };
	floatView[ offset + 32 ] = base.r; floatView[ offset + 33 ] = base.g; floatView[ offset + 34 ] = base.b; floatView[ offset + 35 ] = material.opacity ?? 1;
	floatView[ offset + 36 ] = material.isMeshPhongMaterial
		? Math.min( 1, Math.max( 0.04, 2 / Math.sqrt( ( material.shininess ?? 30 ) + 1 ) ) ) : material.roughness ?? 1;
	floatView[ offset + 37 ] = material.isMeshStandardMaterial ? material.metalness ?? 0 : 0;
	const normalScale = material.normalScale;
	uintView[ offset + 38 ] = packNormalScaleWord( normalScale?.x ?? normalScale ?? 1 ) |
		( packNormalScaleWord( normalScale?.y ?? normalScale ?? 1 ) << 16 );
	const geometry = resources.geometryRecord || resources.cache.getGeometry( mesh );
	uintView[ offset + 39 ] = geometry?.instanceMatrix ? resources.cache.getDescriptorIndex( geometry.instanceMatrix, 'srv' ) : 0;
	const emissiveIntensity = Number( material.emissiveIntensity ?? 1 );
	floatView[ offset + 40 ] = emissive.r * emissiveIntensity;
	floatView[ offset + 41 ] = emissive.g * emissiveIntensity;
	floatView[ offset + 42 ] = emissive.b * emissiveIntensity;
	floatView[ offset + 43 ] = material.alphaTest ?? 0;
	floatView[ offset + 44 ] = frame.ambient[ 0 ]; floatView[ offset + 45 ] = frame.ambient[ 1 ]; floatView[ offset + 46 ] = frame.ambient[ 2 ];
	uintView[ offset + 47 ] = resources.skeletonIndex ?? 0;
	floatView[ offset + 48 ] = frame.cameraPos[ 0 ]; floatView[ offset + 49 ] = frame.cameraPos[ 1 ]; floatView[ offset + 50 ] = frame.cameraPos[ 2 ];
	uintView[ offset + 51 ] = geometry?.instanceColor ? resources.cache.getDescriptorIndex( geometry.instanceColor, 'srv' ) : 0;
	floatView[ offset + 52 ] = material.shininess ?? 0; floatView[ offset + 53 ] = material.clearcoat ?? 0;
	floatView[ offset + 54 ] = material.clearcoatRoughness ?? 0; floatView[ offset + 55 ] = material.ior ?? 1.5;
	const renderer = resources.renderer;
	uintView[ offset + 56 ] = renderer._textureIndex( material.map );
	uintView[ offset + 57 ] = renderer._textureIndex( material.normalMap );
	uintView[ offset + 58 ] = renderer._textureIndex( material.roughnessMap );
	uintView[ offset + 59 ] = renderer._textureIndex( material.metalnessMap );
	uintView[ offset + 60 ] = renderer._textureIndex( material.emissiveMap );
	uintView[ offset + 61 ] = frame.lights.srvIndex;
	const envIntensity = Math.min( 255.99609375, Math.max( 0, Number( material.envMapIntensity ?? frame.scene.environmentIntensity ?? 1 ) || 0 ) );
	uintView[ offset + 62 ] = ( frame.lights.count & 0xffff ) | ( Math.round( envIntensity * 256 ) << 16 );
	const envIndex = frame.environmentMapIndex ?? 0xffffffff;
	const cubeBit = frame.environmentMapIsCube === true ? 0x8000 : 0;
	const splitBit = frame.splitLightingActive === true ? 0x4000 : 0;
	const needsShaderFlipY = [ material.map, material.normalMap, material.roughnessMap, material.metalnessMap, material.emissiveMap ]
		.some( ( tex ) => tex?.isTexture === true && tex.flipY === true && tex._casimirUploadedFlipY !== true );
	const flipBit = needsShaderFlipY ? 0x2000 : 0;
	uintView[ offset + 63 ] = ( resources.variantFlags & 0x1fff ) | flipBit | splitBit | cubeBit |
		( ( envIndex === 0xffffffff || envIndex > 0xffff ? 0xffff : envIndex ) << 16 );
	return 256;

}
