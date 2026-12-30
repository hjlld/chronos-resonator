import { REVISION } from './constants.mjs';
import { warn } from './utils.mjs';

export { WebGLArrayRenderTarget } from './renderers/WebGLArrayRenderTarget.mjs';
export { WebGL3DRenderTarget } from './renderers/WebGL3DRenderTarget.mjs';
export { WebGLRenderTarget } from './renderers/WebGLRenderTarget.mjs';
export { WebGLCubeRenderTarget } from './renderers/WebGLCubeRenderTarget.mjs';
export { default as CubeRenderTarget } from './renderers/common/CubeRenderTarget.mjs';
export { default as StorageTexture } from './renderers/common/StorageTexture.mjs';
export { default as StorageBufferAttribute } from './renderers/common/StorageBufferAttribute.mjs';
export { default as StorageInstancedBufferAttribute } from './renderers/common/StorageInstancedBufferAttribute.mjs';
export { default as IndirectStorageBufferAttribute } from './renderers/common/IndirectStorageBufferAttribute.mjs';
export { default as QuadMesh } from './renderers/common/QuadMesh.mjs';
export { FogExp2 } from './scenes/FogExp2.mjs';
export { Fog } from './scenes/Fog.mjs';
export { Scene } from './scenes/Scene.mjs';
export { Sprite } from './objects/Sprite.mjs';
export { LOD } from './objects/LOD.mjs';
export { SkinnedMesh } from './objects/SkinnedMesh.mjs';
export { Skeleton } from './objects/Skeleton.mjs';
export { Bone } from './objects/Bone.mjs';
export { Mesh } from './objects/Mesh.mjs';
export { InstancedMesh } from './objects/InstancedMesh.mjs';
export { BatchedMesh } from './objects/BatchedMesh.mjs';
export { LineSegments } from './objects/LineSegments.mjs';
export { LineLoop } from './objects/LineLoop.mjs';
export { Line } from './objects/Line.mjs';
export { Points } from './objects/Points.mjs';
export { Group } from './objects/Group.mjs';
export { VideoTexture } from './textures/VideoTexture.mjs';
export { VideoFrameTexture } from './textures/VideoFrameTexture.mjs';
export { FramebufferTexture } from './textures/FramebufferTexture.mjs';
export { DataTexture } from './textures/DataTexture.mjs';
export { DataArrayTexture } from './textures/DataArrayTexture.mjs';
export { Data3DTexture } from './textures/Data3DTexture.mjs';
export { CompressedTexture } from './textures/CompressedTexture.mjs';
export { CompressedArrayTexture } from './textures/CompressedArrayTexture.mjs';
export { CompressedCubeTexture } from './textures/CompressedCubeTexture.mjs';
export { CubeTexture } from './textures/CubeTexture.mjs';
export { CanvasTexture } from './textures/CanvasTexture.mjs';
export { HTMLTexture } from './textures/HTMLTexture.mjs';
export { DepthTexture } from './textures/DepthTexture.mjs';
export { CubeDepthTexture } from './textures/CubeDepthTexture.mjs';
export { ExternalTexture } from './textures/ExternalTexture.mjs';
export { Texture } from './textures/Texture.mjs';
export { TextureSource, Source } from './textures/TextureSource.mjs';
export * from './geometries/Geometries.mjs';
export * from './materials/Materials.mjs';
export { AnimationLoader } from './loaders/AnimationLoader.mjs';
export { CompressedTextureLoader } from './loaders/CompressedTextureLoader.mjs';
export { CubeTextureLoader } from './loaders/CubeTextureLoader.mjs';
export { DataTextureLoader } from './loaders/DataTextureLoader.mjs';
export { TextureLoader } from './loaders/TextureLoader.mjs';
export { ObjectLoader } from './loaders/ObjectLoader.mjs';
export { MaterialLoader } from './loaders/MaterialLoader.mjs';
export { BufferGeometryLoader } from './loaders/BufferGeometryLoader.mjs';
export { DefaultLoadingManager, LoadingManager } from './loaders/LoadingManager.mjs';
export { ImageLoader } from './loaders/ImageLoader.mjs';
export { ImageBitmapLoader } from './loaders/ImageBitmapLoader.mjs';
export { FileLoader } from './loaders/FileLoader.mjs';
export { Loader } from './loaders/Loader.mjs';
export { LoaderUtils } from './loaders/LoaderUtils.mjs';
export { Cache } from './loaders/Cache.mjs';
export { AudioLoader } from './loaders/AudioLoader.mjs';
export { SpotLight } from './lights/SpotLight.mjs';
export { PointLight } from './lights/PointLight.mjs';
export { RectAreaLight } from './lights/RectAreaLight.mjs';
export { HemisphereLight } from './lights/HemisphereLight.mjs';
export { DirectionalLight } from './lights/DirectionalLight.mjs';
export { AmbientLight } from './lights/AmbientLight.mjs';
export { Light } from './lights/Light.mjs';
export { LightShadow } from './lights/LightShadow.mjs';
export { LightProbe } from './lights/LightProbe.mjs';
export { StereoCamera } from './cameras/StereoCamera.mjs';
export { PerspectiveCamera } from './cameras/PerspectiveCamera.mjs';
export { OrthographicCamera } from './cameras/OrthographicCamera.mjs';
export { CubeCamera } from './cameras/CubeCamera.mjs';
export { ArrayCamera } from './cameras/ArrayCamera.mjs';
export { Camera } from './cameras/Camera.mjs';
export { AudioListener } from './audio/AudioListener.mjs';
export { PositionalAudio } from './audio/PositionalAudio.mjs';
export { AudioContext } from './audio/AudioContext.mjs';
export { AudioAnalyser } from './audio/AudioAnalyser.mjs';
export { Audio } from './audio/Audio.mjs';
export { VectorKeyframeTrack } from './animation/tracks/VectorKeyframeTrack.mjs';
export { StringKeyframeTrack } from './animation/tracks/StringKeyframeTrack.mjs';
export { QuaternionKeyframeTrack } from './animation/tracks/QuaternionKeyframeTrack.mjs';
export { NumberKeyframeTrack } from './animation/tracks/NumberKeyframeTrack.mjs';
export { ColorKeyframeTrack } from './animation/tracks/ColorKeyframeTrack.mjs';
export { BooleanKeyframeTrack } from './animation/tracks/BooleanKeyframeTrack.mjs';
export { PropertyMixer } from './animation/PropertyMixer.mjs';
export { PropertyBinding } from './animation/PropertyBinding.mjs';
export { KeyframeTrack } from './animation/KeyframeTrack.mjs';
export { AnimationUtils } from './animation/AnimationUtils.mjs';
export { AnimationObjectGroup } from './animation/AnimationObjectGroup.mjs';
export { AnimationMixer } from './animation/AnimationMixer.mjs';
export { AnimationClip } from './animation/AnimationClip.mjs';
export { AnimationAction } from './animation/AnimationAction.mjs';
export { RenderTarget } from './core/RenderTarget.mjs';
export { RenderTarget3D } from './core/RenderTarget3D.mjs';
export { Uniform } from './core/Uniform.mjs';
export { UniformsGroup } from './core/UniformsGroup.mjs';
export { InstancedBufferGeometry } from './core/InstancedBufferGeometry.mjs';
export { BufferGeometry } from './core/BufferGeometry.mjs';
export { InterleavedBufferAttribute } from './core/InterleavedBufferAttribute.mjs';
export { InstancedInterleavedBuffer } from './core/InstancedInterleavedBuffer.mjs';
export { InterleavedBuffer } from './core/InterleavedBuffer.mjs';
export { InstancedBufferAttribute } from './core/InstancedBufferAttribute.mjs';
export { GLBufferAttribute } from './core/GLBufferAttribute.mjs';
export * from './core/BufferAttribute.mjs';
export { Object3D } from './core/Object3D.mjs';
export { Raycaster } from './core/Raycaster.mjs';
export { Layers } from './core/Layers.mjs';
export { EventDispatcher } from './core/EventDispatcher.mjs';
export { Clock } from './core/Clock.mjs';
export { Timer } from './core/Timer.mjs';
export { QuaternionLinearInterpolant } from './math/interpolants/QuaternionLinearInterpolant.mjs';
export { LinearInterpolant } from './math/interpolants/LinearInterpolant.mjs';
export { DiscreteInterpolant } from './math/interpolants/DiscreteInterpolant.mjs';
export { CubicInterpolant } from './math/interpolants/CubicInterpolant.mjs';
export { BezierInterpolant } from './math/interpolants/BezierInterpolant.mjs';
export { Interpolant } from './math/Interpolant.mjs';
export { Triangle } from './math/Triangle.mjs';
export { MathUtils } from './math/MathUtils.mjs';
export { Spherical } from './math/Spherical.mjs';
export { Cylindrical } from './math/Cylindrical.mjs';
export { Plane } from './math/Plane.mjs';
export { Frustum } from './math/Frustum.mjs';
export { FrustumArray } from './math/FrustumArray.mjs';
export { Sphere } from './math/Sphere.mjs';
export { Ray } from './math/Ray.mjs';
export { Matrix4 } from './math/Matrix4.mjs';
export { Matrix3 } from './math/Matrix3.mjs';
export { Matrix2 } from './math/Matrix2.mjs';
export { Box3 } from './math/Box3.mjs';
export { Box2 } from './math/Box2.mjs';
export { Line3 } from './math/Line3.mjs';
export { Euler } from './math/Euler.mjs';
export { Vector4 } from './math/Vector4.mjs';
export { Vector3 } from './math/Vector3.mjs';
export { Vector2 } from './math/Vector2.mjs';
export { Quaternion } from './math/Quaternion.mjs';
export { Color } from './math/Color.mjs';
export { ColorManagement } from './math/ColorManagement.mjs';
export { SphericalHarmonics3 } from './math/SphericalHarmonics3.mjs';
export { SpotLightHelper } from './helpers/SpotLightHelper.mjs';
export { SkeletonHelper } from './helpers/SkeletonHelper.mjs';
export { PointLightHelper } from './helpers/PointLightHelper.mjs';
export { HemisphereLightHelper } from './helpers/HemisphereLightHelper.mjs';
export { GridHelper } from './helpers/GridHelper.mjs';
export { PolarGridHelper } from './helpers/PolarGridHelper.mjs';
export { DirectionalLightHelper } from './helpers/DirectionalLightHelper.mjs';
export { CameraHelper } from './helpers/CameraHelper.mjs';
export { BoxHelper } from './helpers/BoxHelper.mjs';
export { Box3Helper } from './helpers/Box3Helper.mjs';
export { PlaneHelper } from './helpers/PlaneHelper.mjs';
export { ArrowHelper } from './helpers/ArrowHelper.mjs';
export { AxesHelper } from './helpers/AxesHelper.mjs';
export * from './extras/curves/Curves.mjs';
export { Shape } from './extras/core/Shape.mjs';
export { Path } from './extras/core/Path.mjs';
export { ShapePath } from './extras/core/ShapePath.mjs';
export { CurvePath } from './extras/core/CurvePath.mjs';
export { Curve } from './extras/core/Curve.mjs';
export { Controls } from './extras/Controls.mjs';
export { DataUtils } from './extras/DataUtils.mjs';
export { ImageUtils } from './extras/ImageUtils.mjs';
export { ShapeUtils } from './extras/ShapeUtils.mjs';
export { TextureUtils } from './extras/TextureUtils.mjs';
export { createCanvasElement, setConsoleFunction, getConsoleFunction, log, warn, error, warnOnce } from './utils.mjs';
export * from './constants.mjs';
export * from './Three.Legacy.mjs';

if ( typeof __THREE_DEVTOOLS__ !== 'undefined' ) {

	__THREE_DEVTOOLS__.dispatchEvent( new CustomEvent( 'register', { detail: {
		revision: REVISION,
	} } ) );

}

if ( typeof window !== 'undefined' ) {

	if ( window.__THREE__ ) {

		warn( 'WARNING: Multiple instances of Three.js being imported.' );

	} else {

		window.__THREE__ = REVISION;

	}

}
