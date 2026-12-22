import { BlendMode, CullMode, DepthFunc, GpuTextureFormat } from './constants.mjs';
import { textureFormatEnum, unwrap } from './helpers.mjs';

function enumValue( value, names, fallback ) {

	if ( typeof value === 'number' && Number.isFinite( value ) ) return value;
	if ( typeof value === 'string' && names[ value.toLowerCase() ] !== undefined ) return names[ value.toLowerCase() ];
	return fallback;

}

function textureFormat( value, fallback ) {

	return value === undefined || value === null ? fallback : textureFormatEnum( value );

}

function enabled( value, fallback = false ) {

	if ( value === true || value === 1 ) return true;
	if ( value === false || value === 0 ) return false;
	return fallback;

}

export function normalizeGraphicsPipeline( desc ) {

	const cullNames = { none: CullMode.NONE, front: CullMode.FRONT, back: CullMode.BACK };
	const blendNames = { opaque: BlendMode.OPAQUE, alpha: BlendMode.ALPHA, additive: BlendMode.ADDITIVE };
	const topologyNames = {
		'triangle-list': 0, 'triangle-strip': 1, 'line-list': 2, 'line-strip': 3, 'point-list': 4,
	};
	const depthTest = enabled( desc.depthTest ?? desc.depthStencil?.depthEnable, false );
	const depthWrite = enabled( desc.depthWrite ?? desc.depthStencil?.depthWriteEnable, false );
	const colorCandidates = Array.isArray( desc.colorFormats )
		? desc.colorFormats.slice( 0, 4 ) : [];
	const colorFormatValue = desc.colorFormat ?? colorCandidates[ 0 ];
	const colorFormats = colorCandidates.length > 0
		? colorCandidates.map( ( value ) => textureFormat(
			value, GpuTextureFormat.RGBA8_UNORM ) )
		: [ textureFormat( colorFormatValue, GpuTextureFormat.RGBA8_UNORM ) ];
	const depthFormatValue = desc.depthFormat;
	const fragmentShader = desc.fragmentShader ?? desc.pixelShader;
	const rawTopology = typeof desc.topology === 'string'
		? topologyNames[ desc.topology ] ?? 0 : Number( desc.topology ) || 0;
	const topology = desc.bindless === true
		? ( ( rawTopology | 0x80000000 ) >>> 0 ) : rawTopology;
	return {
		...desc,
		fragmentShader: unwrap( fragmentShader ),
		colorFormat: colorFormats[ 0 ],
		colorFormats,
		depthFormat: textureFormat( depthFormatValue,
			depthTest ? GpuTextureFormat.D32_FLOAT : GpuTextureFormat.INVALID ),
		cullMode: enumValue( desc.cullMode,
			cullNames, CullMode.NONE ),
		blendMode: enumValue( desc.blendMode,
			blendNames, BlendMode.OPAQUE ),
		topology,
		depthFunc: enumValue( desc.depthFunc ?? desc.depthCompare ?? desc.depthStencil?.depthFunc,
			{ never: DepthFunc.NEVER, less: DepthFunc.LESS, equal: DepthFunc.EQUAL,
				'less-equal': DepthFunc.LESS_EQUAL, greater: DepthFunc.GREATER,
				'not-equal': DepthFunc.NOT_EQUAL, 'greater-equal': DepthFunc.GREATER_EQUAL,
				always: DepthFunc.ALWAYS }, DepthFunc.LESS ),
		depthTest,
		depthWrite,
	};

}
