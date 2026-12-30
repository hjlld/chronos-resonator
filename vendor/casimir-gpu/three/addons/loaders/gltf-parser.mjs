import {
	AnimationClip, Bone, BufferGeometry, ClampToEdgeWrapping, DoubleSide, Group,
	LinearFilter, LinearMipmapLinearFilter, LinearMipmapNearestFilter, Matrix4, Mesh,
	MeshBasicMaterial, MeshStandardMaterial, MirroredRepeatWrapping, NearestFilter,
	NearestMipmapLinearFilter, NearestMipmapNearestFilter, NumberKeyframeTrack, Quaternion,
	QuaternionKeyframeTrack, RepeatWrapping, Scene, Skeleton, SkinnedMesh, SRGBColorSpace,
	Texture, Vector3, Vector3KeyframeTrack,
} from '@casimir-gpu/three';

const SUPPORTED_REQUIRED_EXTENSIONS = new Set( [
	'KHR_materials_unlit',
	'KHR_texture_basisu',
	'EXT_texture_webp',
	'EXT_meshopt_compression',
	'KHR_mesh_quantization',
] );
const GLTF_WRAPPING = Object.freeze( {
	33071: ClampToEdgeWrapping,
	33648: MirroredRepeatWrapping,
	10497: RepeatWrapping,
} );
const GLTF_FILTERS = Object.freeze( {
	9728: NearestFilter,
	9729: LinearFilter,
	9984: NearestMipmapNearestFilter,
	9985: LinearMipmapNearestFilter,
	9986: NearestMipmapLinearFilter,
	9987: LinearMipmapLinearFilter,
} );
import { KTX2Loader } from './KTX2Loader.mjs';
import {
	readAccessor, readAttribute, readIndices, resolveResourceUri,
} from './gltf-utils.mjs';

const IDENTITY = () => new Matrix4();

function cloneTransform( target, source ) {

	target.position.copy( source.position );
	target.quaternion.copy( source.quaternion );
	target.scale.copy( source.scale );
	target.name = source.name;
	target.userData = { ...source.userData };
	target.visible = source.visible !== false;
	return target;

}

/** Builds Three-compatible scenes, materials, skins, and animations from glTF JSON. */
export class GltfParser {

	/**
		* Creates a parser.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/loaders/gltf-parser').GltfParser>[0]} json - glTF document.
		* @param {Uint8Array[]} buffers - Resolved binary buffers.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/loaders/gltf-parser').GltfParser>[2]} [options] - Scene, texture, device, and loader settings.
		*/
	constructor( json, buffers, options = {} ) {

		this.json = json;
		this.buffers = buffers;
		this.options = options;
		this._textures = new Map();
		this._ktx2 = options.ktx2Loader || null;
		if ( ! this._ktx2 && options.device?.isNative ) this._ktx2 = new KTX2Loader( options.device );

	}

	/**
		* Resolves materials, textures, meshes, skins, scenes, and animations.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/loaders/gltf-parser').GltfParser["parse"]>} Parsed scene, nodes, clips, asset data, and parser reference.
		*/
	async parse() {

		const json = this.json;
		for ( const ext of json.extensionsRequired || [] ) {

			if ( ! SUPPORTED_REQUIRED_EXTENSIONS.has( ext ) ) {

				throw new Error( `GLTFLoader: Unsupported required glTF extension "${ext}"` );

			}

		}

		const materials = [];
		for ( let index = 0; index < ( json.materials?.length || 0 ); index ++ ) {

			materials.push( await this._material( index ) );

		}

		const joints = new Set();
		for ( const skin of json.skins || [] ) for ( const joint of skin.joints || [] ) joints.add( joint );
		const nodes = [];
		for ( let index = 0; index < ( json.nodes?.length || 0 ); index ++ ) {

			const node = json.nodes[ index ];
			if ( joints.has( index ) ) nodes[ index ] = this._nodeBase( new Bone(), node, index );
			else if ( node.mesh !== undefined ) nodes[ index ] = this._nodeBase( this._mesh( node.mesh, node.skin, materials ), node, index );
			else nodes[ index ] = this._nodeBase( new Group(), node, index );

		}

		for ( let index = 0; index < ( json.nodes?.length || 0 ); index ++ ) {

			const weights = json.nodes[ index ].weights;
			if ( ! Array.isArray( weights ) ) continue;
			const object = nodes[ index ];
			const apply = ( mesh ) => {

				if ( ! mesh.isMesh || ! mesh.morphTargetInfluences ) return;
				for ( let target = 0; target < mesh.morphTargetInfluences.length; target ++ ) {

					mesh.morphTargetInfluences[ target ] = Number( weights[ target ] ) || 0;

				}

			};

			if ( object?.isMesh ) apply( object );
			object?.traverse?.( ( child ) => {

				if ( child !== object ) apply( child );

			} );

		}

		for ( let index = 0; index < nodes.length; index ++ ) {

			for ( const child of json.nodes[ index ].children || [] ) nodes[ index ].add( nodes[ child ] );

		}

		for ( let index = 0; index < ( json.nodes?.length || 0 ); index ++ ) {

			const node = json.nodes[ index ], object = nodes[ index ];
			if ( node.skin === undefined || ! object.isSkinnedMesh ) continue;
			const skin = json.skins?.[ node.skin ];
			const bones = ( skin?.joints || [] ).map( ( joint ) => nodes[ joint ] );
			let inverses = bones.map( IDENTITY );
			if ( skin?.inverseBindMatrices !== undefined ) {

				const data = readAccessor( json, this.buffers, skin.inverseBindMatrices ).array;
				inverses = bones.map( ( _, boneIndex ) => new Matrix4().fromArray( data, boneIndex * 16 ) );

			}

			const skeleton = new Skeleton( bones, inverses );
			object.skeleton = skeleton;
			object.bind( skeleton, new Matrix4() );

		}

		const scenes = ( json.scenes || [] ).map( ( definition, index ) => {

			const scene = new Scene();
			scene.name = definition.name || `Scene ${index}`;
			for ( const child of definition.nodes || [] ) scene.add( nodes[ child ] );
			return scene;

		} );
		if ( ! scenes.length ) {

			const scene = new Scene();
			for ( const node of json.nodes || [] ) if ( ! ( node.children || [] ).length ) {

				const candidate = nodes[ ( json.nodes || [] ).indexOf( node ) ];
				if ( candidate && ! candidate.parent ) scene.add( candidate );

			}

			scenes.push( scene );

		}

		const animations = this._animations( nodes );
		const scene = scenes[ this.options.scene ?? json.scene ?? 0 ] || scenes[ 0 ];
		return {
			scene, scenes, animations, asset: json.asset || {}, parser: this, json,
			nodes,
		};

	}

	_nodeBase( object, node, index ) {

		object.name = node.name || `node_${index}`;
		object.userData = { ...( node.extras || {} ), gltfNodeIndex: index };
		if ( node.matrix ) {

			const matrix = new Matrix4().fromArray( node.matrix );
			matrix.decompose( object.position, object.quaternion, object.scale );

		} else {

			if ( node.translation ) object.position.fromArray( node.translation );
			if ( node.rotation ) object.quaternion.fromArray( node.rotation );
			if ( node.scale ) object.scale.fromArray( node.scale );

		}

		return object;

	}

	_geometry( primitive ) {

		const geometry = new BufferGeometry();
		const names = Object.freeze( {
			POSITION: 'position', NORMAL: 'normal', TEXCOORD_0: 'uv', TEXCOORD_1: 'uv1',
			TEXCOORD_2: 'uv2', TEXCOORD_3: 'uv3', COLOR_0: 'color', COLOR_1: 'color1',
			JOINTS_0: 'skinIndex', JOINTS_1: 'skinIndex1', WEIGHTS_0: 'skinWeight', WEIGHTS_1: 'skinWeight1',
			TANGENT: 'tangent',
		} );
		for ( const [ semantic, accessor ] of Object.entries( primitive.attributes || {} ) ) {

			const name = names[ semantic ] || semantic.toLowerCase();
			geometry.setAttribute( name, readAttribute( this.json, this.buffers, accessor ) );

		}

		if ( primitive.indices !== undefined ) geometry.setIndex( readIndices( this.json, this.buffers, primitive.indices ) );
		if ( Array.isArray( primitive.targets ) && primitive.targets.length ) {

			geometry.morphAttributes.position = [];
			geometry.morphAttributes.normal = [];
			for ( const target of primitive.targets ) {

				geometry.morphAttributes.position.push( target.POSITION !== undefined
					? readAttribute( this.json, this.buffers, target.POSITION ) : null );
				geometry.morphAttributes.normal.push( target.NORMAL !== undefined
					? readAttribute( this.json, this.buffers, target.NORMAL ) : null );

			}

			geometry.morphTargetsRelative = true;

		}

		if ( geometry.attributes.position && ! geometry.attributes.normal ) geometry.computeVertexNormals();
		geometry.computeBoundingBox();
		geometry.computeBoundingSphere();
		geometry.userData = { gltfPrimitive: primitive };
		return geometry;

	}

	_mesh( meshIndex, skinIndex, materials ) {

		const definition = this.json.meshes?.[ meshIndex ];
		if ( ! definition ) throw new Error( `glTF mesh ${meshIndex} is missing` );
		const primitives = ( definition.primitives || [] ).filter( ( primitive ) => ( primitive.mode ?? 4 ) === 4 );
		const objects = primitives.map( ( primitive, index ) => {

			const geometry = this._geometry( primitive );
			const material = materials[ primitive.material ] || new MeshStandardMaterial();
			const mesh = skinIndex !== undefined
				? new SkinnedMesh( geometry, material ) : new Mesh( geometry, material );
			mesh.name = definition.name || `mesh_${meshIndex}_${index}`;
			mesh.userData = { ...( primitive.extras || {} ), gltfMesh: meshIndex };
			const targetNames = definition.extras?.targetNames || [];
			const targetCount = Math.max( primitive.targets?.length || 0, targetNames.length,
				definition.weights?.length || 0 );
			if ( targetCount ) {

				mesh.morphTargetInfluences = Array.from( { length: targetCount },
					( _, target ) => Number( definition.weights?.[ target ] ) || 0 );
				mesh.morphTargetDictionary = Object.fromEntries( Array.from( { length: targetCount },
					( _, target ) => [ targetNames[ target ] || `target_${target}`, target ] ) );

			}

			return mesh;

		} );
		if ( objects.length <= 1 ) return objects[ 0 ] || new Group();
		const group = new Group();
		group.name = definition.name || `mesh_${meshIndex}`;
		group.add( ...objects );
		return group;

	}

	async _material( index ) {

		const definition = this.json.materials?.[ index ] || {};
		const unlit = definition.extensions?.KHR_materials_unlit !== undefined;
		const pbr = definition.pbrMetallicRoughness || {};
		const material = unlit ? new MeshBasicMaterial() : new MeshStandardMaterial();
		material.name = definition.name || `material_${index}`;
		const factor = pbr.baseColorFactor || [ 1, 1, 1, 1 ];
		material.color.setRGB( factor[ 0 ], factor[ 1 ], factor[ 2 ] );
		material.opacity = factor[ 3 ];
		if ( ! unlit ) {

			material.metalness = pbr.metallicFactor ?? 1;
			material.roughness = pbr.roughnessFactor ?? 1;
			const emissive = definition.emissiveFactor || [ 0, 0, 0 ];
			material.emissive.setRGB( emissive[ 0 ], emissive[ 1 ], emissive[ 2 ] );

		}

		material.transparent = definition.alphaMode === 'BLEND';
		material.alphaTest = definition.alphaMode === 'MASK' ? definition.alphaCutoff ?? 0.5 : 0;
		material.side = definition.doubleSided ? DoubleSide : 0;
		material.userData = { ...( definition.extras || {} ), gltfMaterial: index };
		material.map = await this._textureInfo( pbr.baseColorTexture, true );
		if ( ! unlit ) {

			const packed = await this._textureInfo( pbr.metallicRoughnessTexture, false );
			material.roughnessMap = packed;
			material.metalnessMap = packed;
			material.normalMap = await this._textureInfo( definition.normalTexture, false );
			if ( definition.normalTexture?.scale !== undefined && material.normalScale?.set ) {

				const scale = Number( definition.normalTexture.scale );
				if ( Number.isFinite( scale ) ) material.normalScale.set( scale, scale );

			}

			material.aoMap = await this._textureInfo( definition.occlusionTexture, false );
			if ( definition.occlusionTexture?.strength !== undefined ) {

				const strength = Number( definition.occlusionTexture.strength );
				if ( Number.isFinite( strength ) ) material.aoMapIntensity = strength;

			}

			material.emissiveMap = await this._textureInfo( definition.emissiveTexture, true );

		}

		return material;

	}

	async _textureInfo( info, isSrgb = false ) {

		if ( ! info || info.index === undefined ) return null;
		const base = await this._texture( info.index );
		if ( ! base ) return null;
		const desiredColorSpace = isSrgb ? SRGBColorSpace : base.colorSpace;
		const desiredChannel = info.texCoord !== undefined ? Number( info.texCoord ) : ( base.channel ?? 0 );
		if ( ( isSrgb && base.colorSpace !== SRGBColorSpace ) ||
			( info.texCoord !== undefined && base.channel !== desiredChannel ) ) {

			const tex = base.colorSpace && base.colorSpace !== desiredColorSpace ? base.clone() : base;
			if ( isSrgb ) tex.colorSpace = SRGBColorSpace;
			if ( info.texCoord !== undefined && Number.isFinite( desiredChannel ) ) tex.channel = desiredChannel;
			return tex;

		}

		return base;

	}

	_applySampler( texture, textureDef ) {

		const sampler = textureDef?.sampler !== undefined ? this.json.samplers?.[ textureDef.sampler ] : null;
		texture.wrapS = GLTF_WRAPPING[ sampler?.wrapS ] ?? RepeatWrapping;
		texture.wrapT = GLTF_WRAPPING[ sampler?.wrapT ] ?? RepeatWrapping;
		if ( sampler?.magFilter !== undefined && GLTF_FILTERS[ sampler.magFilter ] !== undefined ) {

			texture.magFilter = GLTF_FILTERS[ sampler.magFilter ];

		}

		if ( sampler?.minFilter !== undefined && GLTF_FILTERS[ sampler.minFilter ] !== undefined ) {

			texture.minFilter = GLTF_FILTERS[ sampler.minFilter ];

		}

		return texture;

	}

	_texture( index ) {

		if ( ! this._textures.has( index ) ) this._textures.set( index, this._loadTexture( index ) );
		return this._textures.get( index );

	}

	async _loadTexture( index ) {

		const textureDef = this.json.textures?.[ index ];
		if ( ! textureDef ) throw new Error( `glTF texture ${index} is missing` );
		const source = textureDef.extensions?.KHR_texture_basisu?.source ??
			textureDef.extensions?.EXT_texture_webp?.source ?? textureDef.source;
		const image = this.json.images?.[ source ];
		if ( ! image ) throw new Error( `glTF image for texture ${index} is missing` );
		let bytes;
		if ( image.uri !== undefined ) bytes = await resolveResourceUri( image.uri, this.options.baseUrl );
		else if ( image.bufferView !== undefined ) {

			const view = this.json.bufferViews[ image.bufferView ], buffer = this.buffers[ view.buffer ];
			bytes = buffer.subarray( view.byteOffset || 0, ( view.byteOffset || 0 ) + view.byteLength );

		} else throw new Error( `glTF image ${source} has no payload` );
		const ktx = image.mimeType === 'image/ktx2' ||
		textureDef.extensions?.KHR_texture_basisu || String( image.uri || '' ).toLowerCase().endsWith( '.ktx2' );
		if ( ktx ) {

			if ( ! this._ktx2 ) throw new Error( 'KTX2 image requires a ktx2Loader or native device' );
			const result = await this._ktx2.transcodeBufferAsync( bytes );
			result.name = textureDef.name || image.name || result.name;
			return this._applySampler( result, textureDef );

		}

		const mime = image.mimeType || ( textureDef.extensions?.EXT_texture_webp ? 'image/webp' : 'image/png' );
		if ( typeof createImageBitmap === 'function' && typeof Blob === 'function' ) {

			const bitmap = await createImageBitmap( new Blob( [ bytes ], { type: mime } ) );
			const decoded = new Texture( bitmap );
			decoded.flipY = false;
			decoded.name = textureDef.name || image.name || `texture_${index}`;
			decoded.userData = { ...( textureDef.extras || {} ), encodedImageBytes: bytes.byteLength };
			return this._applySampler( decoded, textureDef );

		}

		const fallback = new Texture( { data: bytes, width: 0, height: 0, mimeType: mime } );
		fallback.flipY = false;
		fallback.name = textureDef.name || image.name || `texture_${index}`;
		fallback.userData = { ...( textureDef.extras || {} ), encodedImageBytes: bytes.byteLength };
		return this._applySampler( fallback, textureDef );

	}

	_animations( nodes ) {

		return ( this.json.animations || [] ).map( ( definition, animationIndex ) => {

			const tracks = [];
			let duration = 0;
			for ( const [ channelIndex, channel ] of ( definition.channels || [] ).entries() ) {

				const sampler = definition.samplers?.[ channel.sampler ];
				if ( ! sampler || channel.target?.node === undefined ) continue;
				const inputAccessor = this.json.accessors?.[ sampler.input ];
				const outputAccessor = this.json.accessors?.[ sampler.output ];
				const location = `animation ${animationIndex} channel ${channelIndex}`;
				if ( inputAccessor?.type !== 'SCALAR' ) {

					throw new Error( `Invalid glTF sampler input in ${location}: accessor ${sampler.input} must be SCALAR, received ${inputAccessor?.type || 'missing'}` );

				}

				if ( ! outputAccessor || outputAccessor.count < inputAccessor.count ) {

					throw new Error( `Invalid glTF sampler output in ${location}: output count must be at least input count ${inputAccessor.count}` );

				}

				const times = readAccessor( this.json, this.buffers, sampler.input ).array;
				const values = readAccessor( this.json, this.buffers, sampler.output ).array;
				for ( let index = 0; index < times.length; index ++ ) {

					if ( ! Number.isFinite( times[ index ] ) ) throw new Error( `Invalid glTF sampler timestamps in ${location}: timestamp ${index} is not finite` );
					if ( index > 0 && times[ index ] < times[ index - 1 ] ) {

						throw new Error( `Invalid glTF sampler timestamps in ${location}: timestamps must be monotonically non-decreasing` );

					}

				}

				duration = Math.max( duration, Number( times[ times.length - 1 ] ) || 0 );
				const name = nodes[ channel.target.node ]?.name || `node_${channel.target.node}`;
				if ( channel.target.path === 'rotation' ) tracks.push( new QuaternionKeyframeTrack( `${name}.quaternion`, times, values ) );
				else if ( channel.target.path === 'translation' ) tracks.push( new Vector3KeyframeTrack( `${name}.position`, times, values ) );
				else if ( channel.target.path === 'scale' ) tracks.push( new Vector3KeyframeTrack( `${name}.scale`, times, values ) );
				else if ( channel.target.path === 'weights' ) {

					const targets = [];
					const root = nodes[ channel.target.node ];
					if ( root?.isMesh ) targets.push( root );
					root?.traverse?.( ( object ) => {

						if ( object !== root && object.isMesh && object.morphTargetInfluences?.length ) targets.push( object );

					} );
					const targetCount = targets[ 0 ]?.morphTargetInfluences?.length || 0;
					for ( const object of targets ) {

						for ( let target = 0; target < targetCount; target ++ ) {

							const targetValues = new Float32Array( times.length );
							for ( let key = 0; key < times.length; key ++ ) {

								targetValues[ key ] = Number( values[ key * targetCount + target ] ) || 0;

							}

							tracks.push( new NumberKeyframeTrack(
								`${object.name}.morphTargetInfluences[${target}]`, times, targetValues ) );

						}

					}

				}

			}

			return new AnimationClip( definition.name || `animation_${animationIndex}`, duration, tracks );

		} );

	}

}

export { cloneTransform };
