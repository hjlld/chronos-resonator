import {
  BoxGeometry, Camera, Color, ComputePass, DataTexture, Group, HardwareVideoTexture, HLSLMaterial, InstancedMesh,
  Matrix4, Mesh, MeshStandardMaterial, NativeRenderer, PerspectiveCamera, PlaneGeometry,
  AxesHelper, BoxHelper, CatmullRomCurve3, ExtrudeGeometry, GridHelper, LineSegments, MeshNormalMaterial,
  MeshPhysicalMaterial, Points, Quaternion, RenderGraph, Scene, Shape, Sprite, StorageBuffer, TubeGeometry, Vector3,
  MeshStandardNodeMaterial as RootStandardNodeMaterial, MeshPhysicalNodeMaterial as RootPhysicalNodeMaterial,
} from '@casimir-gpu/three';
import {
  Fn, MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, hlslFn, texture as tslTexture, uniform, uv,
} from '@casimir-gpu/three/tsl';
import { TransformControls } from '@casimir-gpu/three/addons/controls/TransformControls';
import { OBJLoader } from '@casimir-gpu/three/addons/loaders/OBJLoader';
import { STLLoader } from '@casimir-gpu/three/addons/loaders/STLLoader';
import { PLYLoader } from '@casimir-gpu/three/addons/loaders/PLYLoader';
import { HDRLoader } from '@casimir-gpu/three/addons/loaders/HDRLoader';
import DirectAssetLoader from '@casimir-gpu/three/addons/loaders/DirectAssetLoader';
import GLTFLoader from '@casimir-gpu/three/addons/loaders/GLTFLoader';
import KTX2Loader from '@casimir-gpu/three/addons/loaders/KTX2Loader';
import { DXRShadowPass } from '@casimir-gpu/three/addons/passes/DXRShadowPass';
import { DXRReflectionPass } from '@casimir-gpu/three/addons/passes/DXRReflectionPass';
import { RTAOPass } from '@casimir-gpu/three/addons/passes/RTAOPass';
import { ReSTIRDIPass } from '@casimir-gpu/three/addons/passes/ReSTIRDIPass';
import { ReSTIRGIPass } from '@casimir-gpu/three/addons/passes/ReSTIRGIPass';
import { ATrousDenoisePass } from '@casimir-gpu/three/addons/passes/ATrousDenoisePass';
import { PathTracingPass } from '@casimir-gpu/three/addons/passes/PathTracingPass';
import PhysicsWorld from '@casimir-gpu/three/addons/physics/PhysicsWorld';
import OrbitControls from '@casimir-gpu/three/addons/controls/OrbitControls';
import DLSS from '@casimir-gpu/three/addons/vendor/DLSS';
import FSR3 from '@casimir-gpu/three/addons/vendor/FSR3';
import MetalFX from '@casimir-gpu/three/addons/vendor/MetalFX';
import Reflex from '@casimir-gpu/three/addons/vendor/Reflex';
import TransientTexturePool from '@casimir-gpu/three/addons/passes/TransientTexturePool';
import TAAPass from '@casimir-gpu/three/addons/passes/TAAPass';
import AutoExposurePass from '@casimir-gpu/three/addons/passes/AutoExposurePass';
import BloomPass from '@casimir-gpu/three/addons/passes/BloomPass';
import DepthOfFieldPass from '@casimir-gpu/three/addons/passes/DepthOfFieldPass';
import MotionBlurPass from '@casimir-gpu/three/addons/passes/MotionBlurPass';
import ToneMappingPass from '@casimir-gpu/three/addons/passes/ToneMappingPass';
import FXAAPass from '@casimir-gpu/three/addons/passes/FXAAPass';
import HLSLPostPass from '@casimir-gpu/three/addons/passes/HLSLPostPass';
import { DirectorStage } from '@casimir-gpu/three/addons/director/DirectorStage';
import { OfflineExporter } from '@casimir-gpu/three/addons/exporters/OfflineExporter';
import { buildVisemeEnvelopeFromWav, sampleVisemeWeights } from '@casimir-gpu/three/addons/exporters/AudioLipsync';
import { GLSLCompat, expandGLSLChunks, normalizeShaderSecurityOptions } from '@casimir-gpu/three/addons/compat/GLSLCompat';

const curve = new CatmullRomCurve3([new Vector3(), new Vector3(1, 0, 0)]);
const tube = new TubeGeometry(curve);
const extrusion = new ExtrudeGeometry(new Shape().moveTo(0, 0).lineTo(1, 0).closePath());
const grid: LineSegments = new GridHelper();
const axes: LineSegments = new AxesHelper();
const box: LineSegments = new BoxHelper(new Mesh(extrusion));
const points = new Points();
const sprite = new Sprite();
const physical = new MeshPhysicalMaterial({ clearcoat: 1, ior: 1.5 });
const normal = new MeshNormalMaterial();
const transform = new TransformControls(new PerspectiveCamera(), document.createElement('canvas'));
const loaders = [new OBJLoader(), new STLLoader(), new PLYLoader(), new HDRLoader()];
void [tube, grid, axes, box, points, sprite, physical, normal, transform, loaders];

const scene = new Scene();
const group = new Group();
const geometry = new PlaneGeometry(2, 2);
const material = new MeshStandardMaterial({ color: 0x336699, roughness: 0.4 });
const mesh = new Mesh(geometry, material);
const instances = new InstancedMesh(new BoxGeometry(), material, 4);
instances.setMatrixAt(0, new Matrix4());
group.add(mesh, instances); scene.add(group);
const camera: PerspectiveCamera = new PerspectiveCamera(60, 4 / 3, 0.1, 100);
const bytes = new StorageBuffer(256, { stride: 16, itemSize: 4 });
const attribute = bytes.asBufferAttribute();
attribute.gpuBuffer = bytes;
const texture = new DataTexture(new Uint8Array(4), 1, 1);
const standardNode = new MeshStandardNodeMaterial();
const physicalNode = new MeshPhysicalNodeMaterial();
const liveValue = uniform(0.5);
const wave = hlslFn('float3 wave( float2 p ) { return float3( p, 0.0 ); }');
standardNode.colorNode = tslTexture(texture);
standardNode.roughnessNode = liveValue;
physicalNode.colorNode = wave({ p: uv() });
void [new RootStandardNodeMaterial(), new RootPhysicalNodeMaterial(), Fn(() => liveValue)(), standardNode, physicalNode];
const custom = new HLSLMaterial({
  vertexSource: 'float4 VSMain(float3 p : POSITION) : SV_POSITION { return float4(p, 1); }',
  fragmentSource: 'float4 PSMain() : SV_TARGET { return 1; }',
  uniforms: { color: new Color(1, 0, 0), model: new Matrix4(), tint: new Vector3(1, 1, 1), map: texture, positions: bytes },
});
const renderer = new NativeRenderer({ width: 640, height: 480, clearColor: 0x102030 });
void renderer.ready(scene).then(() => renderer.render(scene, camera));
const graph: RenderGraph = renderer.renderGraph;
const compute = new ComputePass({ hlslSource: '[numthreads(8,1,1)] void CSMain() {}', asyncCompute: true });
graph.insertPassBefore('OpaqueForwardPass', compute);
graph.setPassDependencies('OpaqueForwardPass', ['ComputePass']);
const summary: readonly string[] = graph.inspect().passes.map((pass) => pass.name);
void [summary, custom, material, mesh, Quaternion];
const graphSnapshot: string = renderer.inspectRenderGraph().schemaVersion;
const recordTarget = renderer.getRecordTarget();
const director = new DirectorStage({ renderer, scene, camera });
director.spawnEntity({ id: 'hero', asset: 'character' });
director.step(1 / 60);
director.dispose();
const exporter = new OfflineExporter(renderer, scene, camera, {
  width: 640, height: 360, fps: 24, codec: 'h264', outputUri: 'casimir://captures/type-test.mp4',
});
void exporter.renderRange({ frames: 1 });
const wavEnvelope = buildVisemeEnvelopeFromWav(new Uint8Array(44));
const viseme = sampleVisemeWeights(wavEnvelope, 0);
const compat = new GLSLCompat(renderer.device);
void compat.transpileShader({ source: 'void main() {}', stage: 'vertex' });
const expanded: string = expandGLSLChunks('#include <common>');
const security = normalizeShaderSecurityOptions({});
void [graphSnapshot, recordTarget, viseme, expanded, security];

const directLoader = new DirectAssetLoader(renderer.device);
const ktx2Loader = new KTX2Loader(renderer.device);
const gltfLoader = new GLTFLoader({ device: renderer.device, ktx2Loader, useMeshlets: true });
void [directLoader, gltfLoader, ktx2Loader];
const shadowPass = new DXRShadowPass({ mode: 'rtpso', lightRadius: 0.02 });
const passes = [
  shadowPass, new DXRReflectionPass(), new RTAOPass(),
  new ReSTIRDIPass(), new ReSTIRGIPass(),
  new ATrousDenoisePass({ shadowPass }), new PathTracingPass(),
];
for (const pass of passes) graph.addPass(pass);
void renderer.setJitter(0.25, -0.25).clearJitter();

const physicsWorld = new PhysicsWorld();
const body = physicsWorld.addBody(mesh, { motionType: 'dynamic', mass: 2 });
physicsWorld.addConstraint({ type: 'hinge', bodyA: body, bodyB: body, axis: [0, 1, 0] });
physicsWorld.onContact((contact) => void contact.objectA);
physicsWorld.step(1 / 60);
physicsWorld.raycast([0, 2, 0], [0, -1, 0], 10);
const character = physicsWorld.createCharacter(mesh, { radius: 0.3 });
physicsWorld.updateCharacter(character, 1 / 60, [0, 0, 1]);
physicsWorld.dispose();
const controls = new OrbitControls(camera);
controls.enableDamping = true;
controls.target.set(0, 1, 0);
controls.rotate(10, 0).dolly(1.1);
controls.update(1 / 60);
controls.dispose();

const dlss = new DLSS({ mode: 'quality' });
const fsr = new FSR3({ mode: 'balanced' });
const metal = new MetalFX();
const reflex = new Reflex({ mode: 'boost' });
void [DLSS.isSupported(renderer.device), FSR3.getSupportedVersions(renderer.device),
  MetalFX.isSupported(renderer.device), Reflex.isSupported(renderer.device), metal];
dlss.attach(renderer).setMode('dlaa').setRayReconstruction(true);
fsr.attach(renderer).setMode('native-aa');
reflex.attach(renderer).setMode(2);
renderer.setRenderScale(0.67).setRenderScale(1);
renderer.setShadingRate({ image: texture.gpuResource!, baseRate: '2x2', combiner: 'override' })
  .clearShadingRate();
const video = new HardwareVideoTexture(renderer.device, 'capture.mp4', { fps: 30, loop: true });
video.play().seek(1).stepFrame(2);
const videoUpdated: boolean = video.update(1 / 60, undefined);
forceBool(videoUpdated); video.pause();
const pool = new TransientTexturePool(renderer.device);
void pool.getStats().transientSavedBytes;
const autoExposure = new AutoExposurePass();
const postPasses = [new TAAPass(), autoExposure, new BloomPass(), new DepthOfFieldPass(),
  new MotionBlurPass(), new ToneMappingPass({ mode: 'aces', exposure: autoExposure }), new FXAAPass(),
  new HLSLPostPass({ uniforms: { strength: 1 }, hlslSource: 'return inputColor * strength;' })];
for (const pass of postPasses) pass.attach(renderer);
graph.setShadingRate('OpaqueForwardPass', { image: texture.gpuResource!, baseRate: '2x2' })
  .clearShadingRate('OpaqueForwardPass');
dlss.dispose(); fsr.dispose(); reflex.dispose(); video.dispose(); pool.dispose();
for (const pass of postPasses) pass.dispose();
function forceBool(_value: boolean): void {}
