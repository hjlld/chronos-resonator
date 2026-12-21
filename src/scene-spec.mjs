/**
 * Shared v3.0 Concept-Matched Scene Specification:
 * Camera presets (starting with [1] Concept Key-Art View), balanced HDR lighting regimes,
 * 30-texture PBR material palette, 294-mesh glTF binder, gyroscope kinematics,
 * 40 branching 3D jagged electrical lightning filaments, and 84-cell sunken-pit physics layout.
 */

export const CORE_CENTER = Object.freeze( [ 0, 3.32, 0 ] );

export const CAMERA_PRESETS = Object.freeze( {
	overview: {
		label: 'Main Hall Overview',
		position: [ 0.0, 2.45, 14.85 ],
		target: [ 0.0, 3.88, 0.0 ],
		fov: 56,
		dofFocus: 14.9,
	},
	core: {
		label: 'Quantum Core & Pylons',
		position: [ 2.65, 3.72, 4.35 ],
		target: [ 0.0, 3.45, 0.0 ],
		fov: 46,
		dofFocus: 5.1,
	},
	floor: {
		label: 'Reactor Pit & Wet Basalt',
		position: [ - 4.45, 1.25, 8.15 ],
		target: [ 0.15, 2.05, - 0.1 ],
		fov: 48,
		dofFocus: 9.2,
	},
	louvers: {
		label: 'Molten Forge & Louvers',
		position: [ 4.4, 2.55, 5.4 ],
		target: [ - 6.8, 2.15, - 1.2 ],
		fov: 48,
		dofFocus: 12.0,
	},
	monoliths: {
		label: 'Consoles & Calibration',
		position: [ 3.25, 2.25, 1.45 ],
		target: [ 6.15, 1.15, - 4.3 ],
		fov: 46,
		dofFocus: 6.4,
	},
} );

export const LIGHTING_REGIMES = Object.freeze( {
	twilight: {
		label: 'Concept Key-Art Balance',
		sunColor: 0xdbeaff,
		sunIntensity: 4.3,
		sunPosition: [ - 1.8, 13.2, 2.4 ],
		ambientColor: 0x6a86aa,
		ambientIntensity: 0.075,
		coreColor: 0x52ecff,
		coreIntensity: 115,
		pitColor: 0x26d8ff,
		pitIntensity: 58,
		westBounceColor: 0xff7624,
		westBounceIntensity: 92,
		westEmissive: 0xff7820,
		westEmissiveIntensity: 5.4,
		eastBounceColor: 0x24e0ff,
		eastBounceIntensity: 52,
		eastEmissive: 0x16c2ff,
		eastEmissiveIntensity: 2.8,
		envIntensity: 0.62,
	},
	forge: {
		label: 'Molten Forge Surge',
		sunColor: 0xffcc92,
		sunIntensity: 4.8,
		sunPosition: [ - 5.8, 11.4, 2.8 ],
		ambientColor: 0x826350,
		ambientIntensity: 0.065,
		coreColor: 0xffa648,
		coreIntensity: 105,
		pitColor: 0xff8028,
		pitIntensity: 58,
		westBounceColor: 0xff5a10,
		westBounceIntensity: 155,
		westEmissive: 0xff7820,
		westEmissiveIntensity: 5.4,
		eastBounceColor: 0xffa84c,
		eastBounceIntensity: 52,
		eastEmissive: 0x804210,
		eastEmissiveIntensity: 1.4,
		envIntensity: 0.62,
	},
	cherenkov: {
		label: 'Cherenkov Overdrive',
		sunColor: 0xc8eeff,
		sunIntensity: 3.9,
		sunPosition: [ 3.6, 12.6, 3.2 ],
		ambientColor: 0x4876a3,
		ambientIntensity: 0.075,
		coreColor: 0x2ef4ff,
		coreIntensity: 145,
		pitColor: 0x08f0ff,
		pitIntensity: 82,
		westBounceColor: 0x2f88ff,
		westBounceIntensity: 92,
		westEmissive: 0xff7820,
		westEmissiveIntensity: 5.4,
		eastBounceColor: 0x00f0ff,
		eastBounceIntensity: 105,
		eastEmissive: 0x00e5ff,
		eastEmissiveIntensity: 4.8,
		envIntensity: 0.62,
	},
} );

export function createChronosMaterialPalette( THREE, textures, options = {} ) {

	const ns = 1.0;
	const v2 = ( x, y ) => new THREE.Vector2( x * ns, y * ns );

	// Wet polished dark-slate basalt stone (dielectric wet stone, roughness 0.15 for crisp DXR 1.1 floor reflections)
	const basaltFloor = new THREE.MeshPhysicalMaterial( {
		name: 'BasaltFloorPBR',
		color: 0xd8e2ec,
		map: textures.basaltAlbedo,
		normalMap: textures.basaltNormal,
		normalScale: v2( 0.72, 0.72 ),
		roughnessMap: textures.basaltRoughness,
		metalnessMap: textures.basaltMetalness,
		roughness: 0.13,
		metalness: 0.18,
		clearcoat: 0.62,
		clearcoatRoughness: 0.08,
	} );

	const concreteVault = new THREE.MeshStandardMaterial( {
		name: 'ConcreteVaultPBR',
		color: 0xc4ccd4,
		map: textures.concreteAlbedo,
		normalMap: textures.concreteNormal,
		normalScale: v2( 1.02, 1.02 ),
		roughnessMap: textures.concreteRoughness,
		roughness: 0.85,
		metalness: 0.05,
	} );

	const brushedTitanium = new THREE.MeshStandardMaterial( {
		name: 'BrushedTitaniumPBR',
		color: 0xcfd9e4,
		map: textures.titaniumAlbedo,
		normalMap: textures.titaniumNormal,
		normalScale: v2( 0.78, 0.78 ),
		roughnessMap: textures.titaniumRoughness,
		metalnessMap: textures.titaniumMetalness,
		roughness: 0.28,
		metalness: 0.86,
	} );

	const pylonFrameTitanium = new THREE.MeshStandardMaterial( {
		name: 'PylonFrameTitaniumPBR',
		color: 0xd8dee6,
		map: textures.titaniumAlbedo,
		normalMap: textures.titaniumNormal,
		normalScale: v2( 0.78, 0.78 ),
		roughnessMap: textures.titaniumRoughness,
		metalnessMap: textures.titaniumMetalness,
		roughness: 0.25,
		metalness: 0.86,
		emissive: 0x3a1606,
		emissiveMap: textures.titaniumAlbedo,
		emissiveIntensity: 0.16,
	} );

	const forgedBrass = new THREE.MeshStandardMaterial( {
		name: 'ForgedBrassPBR',
		color: 0xf4cf8e,
		map: textures.brassAlbedo,
		normalMap: textures.brassNormal,
		normalScale: v2( 0.80, 0.80 ),
		roughnessMap: textures.brassRoughness,
		metalnessMap: textures.brassMetalness,
		roughness: 0.19,
		metalness: 0.92,
	} );

	const copperCoil = new THREE.MeshStandardMaterial( {
		name: 'WoundCopperCoilPBR',
		color: 0xffb37a,
		map: textures.copperCoilAlbedo,
		normalMap: textures.copperCoilNormal,
		normalScale: v2( 1.12, 1.12 ),
		roughnessMap: textures.copperCoilRoughness,
		metalnessMap: textures.copperCoilMetalness,
		roughness: 0.24,
		metalness: 0.94,
		emissive: 0xd84e0e,
		emissiveMap: textures.copperCoilAlbedo,
		emissiveIntensity: 0.92,
	} );

	const pylonEmitterNozzle = new THREE.MeshStandardMaterial( {
		name: 'PylonEmitterNozzlePBR',
		color: 0xffd29c,
		map: textures.brassAlbedo,
		normalMap: textures.brassNormal,
		normalScale: v2( 0.75, 0.75 ),
		roughnessMap: textures.brassRoughness,
		metalnessMap: textures.brassMetalness,
		roughness: 0.22,
		metalness: 0.88,
		emissive: 0xff6b18,
		emissiveMap: textures.brassAlbedo,
		emissiveIntensity: 0.46,
	} );

	const cryoSteel = new THREE.MeshStandardMaterial( {
		name: 'FrostedCryoSteelPBR',
		color: 0xdce6f0,
		map: textures.cryoSteelAlbedo,
		normalMap: textures.cryoSteelNormal,
		normalScale: v2( 0.90, 0.90 ),
		roughnessMap: textures.cryoSteelRoughness,
		metalnessMap: textures.cryoSteelMetalness,
		roughness: 0.34,
		metalness: 0.78,
	} );

	const yellowCrane = new THREE.MeshStandardMaterial( {
		name: 'YellowCraneSteelPBR',
		color: 0xf5c456,
		map: textures.yellowCraneAlbedo,
		normalMap: textures.yellowCraneNormal,
		normalScale: v2( 0.85, 0.85 ),
		roughnessMap: textures.yellowCraneRoughness,
		metalnessMap: textures.yellowCraneMetalness,
		roughness: 0.40,
		metalness: 0.30,
	} );

	const telemetryScreen = new THREE.MeshStandardMaterial( {
		name: 'ConsoleTelemetryScreenPBR',
		color: 0x102028,
		map: textures.telemetryScreens,
		emissive: 0xd6fbff,
		emissiveMap: textures.telemetryScreens,
		emissiveIntensity: 2.35,
		roughness: 0.12,
		metalness: 0.16,
	} );

	const mirrorChrome = new THREE.MeshStandardMaterial( {
		name: 'CalibrationMirrorChrome',
		color: 0xf2f7fc,
		normalMap: textures.titaniumNormal,
		normalScale: v2( 0.10, 0.10 ),
		roughness: 0.05,
		metalness: 0.98,
	} );

	const glazedCeramic = new THREE.MeshStandardMaterial( {
		name: 'CalibrationGlazedCeramic',
		color: 0xf4ede0,
		roughnessMap: textures.concreteRoughness,
		roughness: 0.26,
		metalness: 0.04,
	} );

	const darkUpholstery = new THREE.MeshStandardMaterial( {
		name: 'OperatorChairUpholstery',
		color: 0x1d232b,
		normalMap: textures.concreteNormal,
		normalScale: v2( 0.35, 0.35 ),
		roughness: 0.68,
		metalness: 0.10,
	} );

	const cyanWaveguide = new THREE.MeshStandardMaterial( {
		name: 'CyanWaveguideEmitter',
		color: 0x102430,
		map: textures.waveguideEmissive,
		emissive: 0x29ecff,
		emissiveMap: textures.waveguideEmissive,
		emissiveIntensity: 4.2,
		roughness: 0.20,
		metalness: 0.45,
	} );

	const amberWaveguide = new THREE.MeshStandardMaterial( {
		name: 'AmberWaveguideEmitter',
		color: 0x2a1808,
		map: textures.waveguideEmissive,
		emissive: 0xff9d2e,
		emissiveMap: textures.waveguideEmissive,
		emissiveIntensity: 3.8,
		roughness: 0.22,
		metalness: 0.50,
	} );

	// Controlled surgical HDR emission for the 6 needle-thin pylon confinement lasers & central pit thread
	const laserBeamCyan = new THREE.MeshStandardMaterial( {
		name: 'CollimatedCyanPlasmaBeam',
		color: 0xc2fbff,
		emissive: 0x52f0ff,
		emissiveIntensity: 4.4,
		roughness: 0.08,
		metalness: 0.08,
	} );

	const warmLampBulb = new THREE.MeshStandardMaterial( {
		name: 'HighBayWarmLampBulb',
		color: 0xfff3dc,
		emissive: 0xffdfab,
		emissiveIntensity: 4.2,
		roughness: 0.22,
		metalness: 0.05,
	} );

	// Balanced overcast daylight diffuser so SkylightMullionSpiderGrid & Truss Bridge stay crisp
	const skylightDiffuser = new THREE.MeshStandardMaterial( {
		name: 'SkylightDaylightDiffuserMat',
		color: 0xdceeff,
		emissive: 0xb8dcff,
		emissiveIntensity: 1.55,
		roughness: 0.38,
		metalness: 0.05,
	} );

	const quantumCoreSolid = new THREE.MeshStandardMaterial( {
		name: 'CasimirQuantumCoreSolid',
		color: 0x164254,
		map: textures.waveguideEmissive,
		emissive: 0x36e6ff,
		emissiveMap: textures.waveguideEmissive,
		emissiveIntensity: 3.2,
		roughness: 0.06,
		metalness: 0.65,
	} );

	const westForgePanel = new THREE.MeshStandardMaterial( {
		name: 'WestMoltenSlagPourMat',
		color: 0xffffff,
		map: textures.moltenSlag,
		emissive: 0xff7820,
		emissiveMap: textures.moltenSlag,
		emissiveIntensity: 5.4,
		roughness: 0.42,
		metalness: 0.10,
	} );

	const eastCherenkovPanel = new THREE.MeshStandardMaterial( {
		name: 'EastCherenkovBouncePanel',
		color: 0x1cd4ff,
		roughnessMap: textures.concreteRoughness,
		emissive: 0x16c2ff,
		emissiveIntensity: 2.8,
		roughness: 0.42,
		metalness: 0.10,
	} );

	const kineticCell = new THREE.MeshStandardMaterial( {
		name: 'KineticContainmentCellPBR',
		color: 0xffffff,
		map: textures.titaniumAlbedo,
		normalMap: textures.titaniumNormal,
		normalScale: v2( 0.65, 0.65 ),
		roughnessMap: textures.titaniumRoughness,
		roughness: 0.24,
		metalness: 0.86,
		emissive: 0x113647,
		emissiveMap: textures.waveguideEmissive,
		emissiveIntensity: 1.15,
	} );

	const plasmaProjectile = new THREE.MeshStandardMaterial( {
		name: 'PlasmaProjectileMat',
		color: 0xffeedd,
		emissive: 0xff9b38,
		emissiveIntensity: 6.5,
		roughness: 0.08,
		metalness: 0.90,
	} );

	return {
		basaltFloor,
		concreteVault,
		brushedTitanium,
		pylonFrameTitanium,
		forgedBrass,
		copperCoil,
		pylonEmitterNozzle,
		cryoSteel,
		yellowCrane,
		telemetryScreen,
		mirrorChrome,
		glazedCeramic,
		darkUpholstery,
		cyanWaveguide,
		amberWaveguide,
		laserBeamCyan,
		warmLampBulb,
		skylightDiffuser,
		quantumCoreSolid,
		westForgePanel,
		eastCherenkovPanel,
		kineticCell,
		plasmaProjectile,
	};

}

export function bindChronosAssemblies( assemblies, palette ) {

	const nodes = {
		outerGimbal: null,
		middleGimbal: null,
		innerCage: null,
		quantumCoreNode: null,
		quantumCoreMesh: null,
		louverMesh: null,
	};
	let totalTriangles = 0;
	let meshCount = 0;

	const matchMaterial = ( name ) => {

		if ( name.includes( 'BasaltInspectionFloor' ) ) return palette.basaltFloor;
		if ( name.includes( 'PylonAnchorPedestal' ) ||
			name.includes( 'PylonArticulatedArm' ) ||
			name.includes( 'PylonShoulderKnuckle' ) ) {

			return palette.pylonFrameTitanium;

		}
		if ( name.includes( 'CopperCoilDrum' ) ) return palette.copperCoil;
		if ( name.includes( 'PylonLaserEmitterNozzle' ) ||
			name.includes( 'PylonBrassFlanges' ) ) return palette.pylonEmitterNozzle;
		if ( name.includes( 'CryoDewarTank' ) || name.includes( 'CryoRearAccumulator' ) ||
			name.includes( 'CryoWallHeaderMain' ) ||
			( name.includes( 'CryoBraidedFloorHose_' ) && Number( name.split( '_' ).pop() ) <= 8 ) ) {

			return palette.cryoSteel;

		}

		if ( name.includes( 'CraneYellow' ) || name.includes( 'CraneCenterSuspensionTrolley' ) ||
			name.includes( 'YellowCatwalkRailing' ) || name.includes( 'ChainHoistPulley' ) ||
			name.includes( 'ChainHoistYellowHook' ) ) {

			return palette.yellowCrane;

		}

		if ( name.includes( 'TelemetryScreen' ) || name.includes( 'TelemetryWallScreen' ) ) {

			return palette.telemetryScreen;

		}

		if ( name.includes( 'Brass' ) || name.includes( 'StatorInductionRing' ) ||
			name.includes( 'GyroTopSuspensionTurret' ) || name.includes( 'GyroBottomPlumbSpike' ) ||
			name.includes( '_Collar' ) ) {

			return palette.forgedBrass;

		}

		if ( name.includes( 'Concrete' ) || name.includes( 'ReactorPitStep_' ) ||
			name.includes( 'VaultLongitudinalPurlin' ) ) {

			return palette.concreteVault;

		}

		if ( name.includes( 'WestForgeBouncePanels' ) ) return palette.westForgePanel;
		if ( name.includes( 'EastCherenkovBouncePanels' ) ) return palette.eastCherenkovPanel;
		if ( name.includes( 'PylonPlasmaConfinementBeam' ) || name.includes( 'StatorEmitterCyan' ) ) {

			return palette.laserBeamCyan;

		}

		if ( name.includes( 'HighBayPendantBulb' ) || name.includes( 'UnderCatwalkLinearLight' ) ) {

			return palette.warmLampBulb;

		}

		if ( name.includes( 'SkylightDaylightDiffuser' ) ) return palette.skylightDiffuser;
		if ( name.includes( 'OperatorChairSeat' ) ) return palette.darkUpholstery;
		if ( name.includes( 'CalibrationMirrorChrome' ) || name.includes( 'InnerAstrolabeChrome' ) ||
			name.includes( 'PylonHydraulicPiston' ) || name.includes( 'OperatorChairStarBase' ) ||
			name.includes( 'OpticalLouverArrays' ) ) {

			return palette.mirrorChrome;

		}

		if ( name.includes( 'CalibrationGlazedCeramic' ) ) return palette.glazedCeramic;
		if ( name.includes( 'ReactorPitCherenkovCoreRing' ) || name.includes( 'MiddleGimbalCyanGlow' ) ||
			name.includes( 'ConsoleKeyMatrix_Left_1' ) || name.includes( 'ConsoleKeyMatrix_Left_3' ) ||
			name.includes( 'ConsoleKeyMatrix_Right_1' ) || name.includes( 'ConsoleKeyMatrix_Right_3' ) ) {

			return palette.cyanWaveguide;

		}

		if ( name.includes( 'OuterGimbalAmberGlow' ) || name.includes( 'ConsoleAmberBeacon' ) ||
			name.includes( 'ConsoleKeyMatrix_' ) ) {

			return palette.amberWaveguide;

		}

		if ( name.includes( 'CasimirQuantumCore' ) ) return palette.quantumCoreSolid;
		return palette.brushedTitanium;

	};

	for ( const root of Object.values( assemblies ) ) {

		root.traverse( ( obj ) => {

			if ( obj.name === 'OuterGimbal' ) nodes.outerGimbal = obj;
			else if ( obj.name === 'MiddleGimbal' ) nodes.middleGimbal = obj;
			else if ( obj.name === 'InnerCage' ) nodes.innerCage = obj;
			else if ( obj.name === 'QuantumCoreNode' ) nodes.quantumCoreNode = obj;

			if ( obj.isMesh ) {

				meshCount ++;
				obj.material = matchMaterial( obj.name || '' );
				const isBeam = obj.name.includes( 'PlasmaConfinementBeam' ) ||
					obj.name.includes( 'StatorEmitterCyan' ) ||
					obj.name.includes( 'SkylightDaylightDiffuser' );
				obj.castShadow = ! isBeam && ! obj.name.includes( 'BasaltInspectionFloor' );
				obj.receiveShadow = ! isBeam;
				if ( isBeam ) {

					obj.userData = { ...obj.userData, rayTracingShadow: false };

				}

				if ( obj.name.includes( 'CasimirQuantumCore' ) ) {

					nodes.quantumCoreMesh = obj;
					obj.scale.setScalar( 0.58 );

				}
				if ( obj.name.includes( 'OpticalLouverArrays' ) ) nodes.louverMesh = obj;

				const geom = obj.geometry;
				if ( geom ) {

					const tri = geom.index
						? Math.floor( geom.index.count / 3 )
						: Math.floor( ( geom.attributes?.position?.count || 0 ) / 3 );
					totalTriangles += tri;

				}

			}

		} );

	}

	return { nodes, totalTriangles, meshCount };

}

export function updateGyroscopeKinematics( nodes, elapsed, pulseBoost = 0 ) {

	const speed = 1 + pulseBoost * 2.4;
	if ( nodes.outerGimbal ) {

		nodes.outerGimbal.rotation.y = elapsed * 0.38 * speed;
		nodes.outerGimbal.rotation.z = Math.sin( elapsed * 0.62 ) * 0.16;

	}

	if ( nodes.middleGimbal ) {

		nodes.middleGimbal.rotation.x = elapsed * 0.74 * speed;
		nodes.middleGimbal.rotation.y = Math.cos( elapsed * 0.48 ) * 0.26;

	}

	if ( nodes.innerCage ) {

		nodes.innerCage.rotation.z = - elapsed * 1.18 * speed;
		nodes.innerCage.rotation.x = Math.sin( elapsed * 1.05 ) * 0.32;

	}

	if ( nodes.quantumCoreMesh ) {

		const s = 0.58 * ( 1.0 + Math.sin( elapsed * 3.4 ) * 0.045 + pulseBoost * 0.14 );
		nodes.quantumCoreMesh.scale.setScalar( s );
		nodes.quantumCoreMesh.rotation.y = - elapsed * 1.8;

	}

}

/**
 * WebGL2 Batched 40-Bolt Branching 3D Jagged Electrical Lightning Filament System
 * (24 primary core-to-ring bolts + 10 forked sub-branches + 6 vertical sunken-pit discharge bolts).
 * Uses a custom GLSL `ShaderMaterial` (`across^5` white-hot inner spine + `across^2` electric-cyan
 * corona sheath) matching the D3D12 SM 6.6 `createChronosLightningArcSystem` 1:1.
 */
export function createGyroLightningArcs( THREE, options = {} ) {

	const arcCount = options.arcCount ?? 40;
	const segments = 14;
	const vertsPerArc = ( segments + 1 ) * 2;
	const totalVerts = arcCount * vertsPerArc;

	const positions = new Float32Array( totalVerts * 3 );
	const uvs = new Float32Array( totalVerts * 2 );
	const flickers = new Float32Array( totalVerts );
	const indices = new Uint16Array( arcCount * segments * 6 );

	let idxPtr = 0;
	for ( let a = 0; a < arcCount; a ++ ) {

		const vBase = a * vertsPerArc;
		for ( let s = 0; s <= segments; s ++ ) {

			const u = s / segments;
			const uvOff = ( vBase + s * 2 ) * 2;
			uvs[ uvOff ] = u;
			uvs[ uvOff + 1 ] = 0.0;
			uvs[ uvOff + 2 ] = u;
			uvs[ uvOff + 3 ] = 1.0;

		}

		for ( let s = 0; s < segments; s ++ ) {

			const b = vBase + s * 2;
			indices[ idxPtr ++ ] = b;
			indices[ idxPtr ++ ] = b + 1;
			indices[ idxPtr ++ ] = b + 2;
			indices[ idxPtr ++ ] = b + 1;
			indices[ idxPtr ++ ] = b + 3;
			indices[ idxPtr ++ ] = b + 2;

		}

	}

	const geom = new THREE.BufferGeometry();
	const posAttr = new THREE.BufferAttribute( positions, 3 );
	const flickerAttr = new THREE.BufferAttribute( flickers, 1 );
	if ( THREE.DynamicDrawUsage !== undefined ) {

		posAttr.setUsage( THREE.DynamicDrawUsage );
		flickerAttr.setUsage( THREE.DynamicDrawUsage );

	}

	geom.setAttribute( 'position', posAttr );
	geom.setAttribute( 'uv', new THREE.BufferAttribute( uvs, 2 ) );
	geom.setAttribute( 'aFlicker', flickerAttr );
	geom.setIndex( new THREE.BufferAttribute( indices, 1 ) );

	const material = new THREE.ShaderMaterial( {
		name: 'WebGLChronosLightningArcGLSL',
		transparent: true,
		depthWrite: false,
		depthTest: true,
		side: THREE.DoubleSide,
		blending: options.blending ?? THREE.AdditiveBlending,
		uniforms: {
			uCoreColor: { value: new THREE.Color( 0.94, 0.99, 1.0 ) },
			uCoronaColor: { value: new THREE.Color( 0.22, 0.86, 1.0 ) },
			uIntensity: { value: 1.45 },
		},
		vertexShader: /* glsl */`
			attribute float aFlicker;
			varying vec2 vUv;
			varying float vFlicker;
			void main() {
				vUv = uv;
				vFlicker = aFlicker;
				gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
			}
		`,
		fragmentShader: /* glsl */`
			uniform vec3 uCoreColor;
			uniform vec3 uCoronaColor;
			uniform float uIntensity;
			varying vec2 vUv;
			varying float vFlicker;
			void main() {
				float across = clamp( 1.0 - abs( vUv.y * 2.0 - 1.0 ), 0.0, 1.0 );
				float a2 = across * across;
				float spine = a2 * a2 * across;
				float sheath = a2 * 0.55;
				float endTaper = smoothstep( 0.0, 0.06, vUv.x ) * smoothstep( 1.0, 0.90, vUv.x );
				vec3 rgb = ( uCoreColor * ( spine * 2.30 ) + uCoronaColor * sheath ) * ( vFlicker * uIntensity * endTaper );
				gl_FragColor = vec4( max( rgb, vec3( 0.0 ) ), clamp( spine + sheath, 0.0, 1.0 ) );
			}
		`,
	} );

	const mesh = new THREE.Mesh( geom, material );
	mesh.name = 'GyroPlasmaLightningArcs';
	mesh.frustumCulled = false;
	mesh.castShadow = false;
	mesh.receiveShadow = false;

	const group = new THREE.Group();
	group.name = 'GyroPlasmaLightningArcGroup';
	group.add( mesh );

	const hash11 = ( p ) => {

		let x = ( p * 0.1031 ) % 1;
		if ( x < 0 ) x += 1;
		x *= x + 33.33;
		x *= x + x;
		return x - Math.floor( x );

	};

	const unitDir = ( seed ) => {

		const theta = hash11( seed ) * Math.PI * 2;
		const cz = hash11( seed + 1.37 ) * 2 - 1;
		const rxy = Math.sqrt( Math.max( 0, 1 - cz * cz ) );
		return [ Math.cos( theta ) * rxy, cz, Math.sin( theta ) * rxy ];

	};

	const ptsX = new Float32Array( segments + 1 );
	const ptsY = new Float32Array( segments + 1 );
	const ptsZ = new Float32Array( segments + 1 );
	const widths = new Float32Array( segments + 1 );

	const update = ( elapsed, pulseBoost = 0, camera = null, regime = 'twilight' ) => {

		const camX = camera ? camera.position.x : 0;
		const camY = camera ? camera.position.y : 2.45;
		const camZ = camera ? camera.position.z : 14.85;

		material.uniforms.uIntensity.value = 1.42 + pulseBoost * 0.90;
		if ( regime === 'forge' ) {

			material.uniforms.uCoreColor.value.setRGB( 1.0, 0.96, 0.86 );
			material.uniforms.uCoronaColor.value.setRGB( 1.0, 0.58, 0.18 );

		} else if ( regime === 'cherenkov' ) {

			material.uniforms.uCoreColor.value.setRGB( 0.92, 1.0, 1.0 );
			material.uniforms.uCoronaColor.value.setRGB( 0.08, 0.92, 1.0 );

		} else {

			material.uniforms.uCoreColor.value.setRGB( 0.94, 0.99, 1.0 );
			material.uniforms.uCoronaColor.value.setRGB( 0.22, 0.86, 1.0 );

		}

		for ( let a = 0; a < arcCount; a ++ ) {

			const rate = 13.0 + ( a % 7 ) * 1.65;
			const phaseVal = elapsed * rate + a * 0.73;
			const tick = Math.floor( phaseVal );
			const subPhase = phaseVal - tick;
			const seed = tick * 19.37 + a * 31.17;

			const alive = hash11( seed + 4.1 ) > 0.12 ? 1.0 : 0.18;
			let flicker = alive * ( 0.48 + 0.78 * Math.exp( - subPhase * 2.4 ) ) * ( 1.0 + pulseBoost * 0.85 );

			let sx, sy, sz, ex, ey, ez, baseWidth, jagScale;

			if ( a < 24 ) {

				const d0 = unitDir( seed );
				const jx = ( hash11( seed + 7.9 ) - 0.5 ) * 0.34;
				const jy = ( hash11( seed + 8.9 ) - 0.5 ) * 0.34;
				const jz = ( hash11( seed + 9.9 ) - 0.5 ) * 0.34;
				const d1x = d0[ 0 ] + jx, d1y = d0[ 1 ] + jy, d1z = d0[ 2 ] + jz;
				const d1Len = Math.hypot( d1x, d1y, d1z ) || 1;
				const ringSlot = a % 4;
				const targetR = ringSlot === 0 ? 1.04 : ( ringSlot === 1 ? 1.48 : ( ringSlot === 2 ? 1.88 : 2.24 ) );
				sx = CORE_CENTER[ 0 ] + d0[ 0 ] * 0.33;
				sy = CORE_CENTER[ 1 ] + d0[ 1 ] * 0.33;
				sz = CORE_CENTER[ 2 ] + d0[ 2 ] * 0.33;
				ex = CORE_CENTER[ 0 ] + ( d1x / d1Len ) * targetR;
				ey = CORE_CENTER[ 1 ] + ( d1y / d1Len ) * targetR;
				ez = CORE_CENTER[ 2 ] + ( d1z / d1Len ) * targetR;
				baseWidth = 0.015 + pulseBoost * 0.008;
				jagScale = 0.19 + ringSlot * 0.035 + pulseBoost * 0.08;

			} else if ( a < 34 ) {

				const pIdx = ( a - 24 ) * 2 + 1;
				const pRate = 13.0 + ( pIdx % 7 ) * 1.65;
				const pTick = Math.floor( elapsed * pRate + pIdx * 0.73 );
				const pSeed = pTick * 19.37 + pIdx * 31.17;
				const pd = unitDir( pSeed );
				const fx = pd[ 0 ] + ( hash11( seed + 13.7 ) - 0.5 ) * 0.95;
				const fy = pd[ 1 ] + ( hash11( seed + 14.7 ) - 0.5 ) * 0.95;
				const fz = pd[ 2 ] + ( hash11( seed + 15.7 ) - 0.5 ) * 0.95;
				const fl = Math.hypot( fx, fy, fz ) || 1;
				const sr = 0.78 + 0.32 * hash11( seed + 2.3 );
				const er = 1.42 + 0.65 * hash11( seed + 9.1 );
				sx = CORE_CENTER[ 0 ] + pd[ 0 ] * sr;
				sy = CORE_CENTER[ 1 ] + pd[ 1 ] * sr;
				sz = CORE_CENTER[ 2 ] + pd[ 2 ] * sr;
				ex = CORE_CENTER[ 0 ] + ( fx / fl ) * er;
				ey = CORE_CENTER[ 1 ] + ( fy / fl ) * er;
				ez = CORE_CENTER[ 2 ] + ( fz / fl ) * er;
				baseWidth = 0.0095 + pulseBoost * 0.005;
				jagScale = 0.14 + pulseBoost * 0.06;
				flicker *= 0.82;

			} else {

				const pitIdx = a - 34;
				const angle = hash11( seed + 5.3 ) * Math.PI * 2;
				const endR = 0.06 + 0.42 * hash11( seed + 11.9 );
				sx = Math.cos( angle ) * 0.025;
				sy = 0.30;
				sz = Math.sin( angle ) * 0.025;
				ex = Math.cos( angle + 1.1 ) * endR;
				ey = - 2.58;
				ez = Math.sin( angle + 1.1 ) * endR;
				baseWidth = 0.013 + pulseBoost * 0.007;
				jagScale = 0.13 + pulseBoost * 0.06;
				flicker *= pitIdx < 3 ? 0.95 : 0.65;

			}

			const cx = ex - sx, cy = ey - sy, cz = ez - sz;
			const cl = Math.hypot( cx, cy, cz ) || 1e-3;
			const ax = cx / cl, ay = cy / cl, az = cz / cl;
			const ux = Math.abs( ay ) > 0.92 ? 1 : 0;
			const uy = Math.abs( ay ) > 0.92 ? 0 : 1;
			let oax = ay * 0 - az * uy;
			let oay = az * ux - ax * 0;
			let oaz = ax * uy - ay * ux;
			const oaLen = Math.hypot( oax, oay, oaz ) || 1;
			oax /= oaLen; oay /= oaLen; oaz /= oaLen;
			const obx = ay * oaz - az * oay;
			const oby = az * oax - ax * oaz;
			const obz = ax * oay - ay * oax;

			for ( let s = 0; s <= segments; s ++ ) {

				const t = s / segments;
				const env = Math.sin( t * Math.PI );
				const coarseIdx = Math.floor( t * 4.0 );
				const cnx = hash11( seed + coarseIdx * 17.13 ) - 0.5;
				const cny = hash11( seed + coarseIdx * 17.13 + 3.1 ) - 0.5;
				const fnx = hash11( seed + s * 41.7 ) - 0.5;
				const fny = hash11( seed + s * 41.7 + 5.7 ) - 0.5;
				const drx = Math.sin( elapsed * 26.0 + s * 1.9 + a ) * 0.08;
				const dry = Math.cos( elapsed * 23.0 - s * 2.1 + a * 1.3 ) * 0.08;
				const dx = ( cnx * 1.15 + fnx * 0.75 + drx ) * ( jagScale * env );
				const dy = ( cny * 1.15 + fny * 0.75 + dry ) * ( jagScale * env );

				ptsX[ s ] = sx + cx * t + oax * dx + obx * dy;
				ptsY[ s ] = sy + cy * t + oay * dx + oby * dy;
				ptsZ[ s ] = sz + cz * t + oaz * dx + obz * dy;
				widths[ s ] = baseWidth * ( 1.0 - t * 0.42 ) * ( 0.85 + 0.3 * env );

			}

			const vBase = a * vertsPerArc;
			for ( let s = 0; s <= segments; s ++ ) {

				const sPrev = s > 0 ? s - 1 : 0;
				const sNext = s < segments ? s + 1 : segments;
				const tx = ptsX[ sNext ] - ptsX[ sPrev ];
				const ty = ptsY[ sNext ] - ptsY[ sPrev ];
				const tz = ptsZ[ sNext ] - ptsZ[ sPrev ];

				const vx = camX - ptsX[ s ];
				const vy = camY - ptsY[ s ];
				const vz = camZ - ptsZ[ s ];

				let rx = ty * vz - tz * vy;
				let ry = tz * vx - tx * vz;
				let rz = tx * vy - ty * vx;
				const rl = Math.hypot( rx, ry, rz ) || 1;
				const w = widths[ s ] / rl;
				rx *= w; ry *= w; rz *= w;

				const pOff = ( vBase + s * 2 ) * 3;
				positions[ pOff ] = ptsX[ s ] - rx;
				positions[ pOff + 1 ] = ptsY[ s ] - ry;
				positions[ pOff + 2 ] = ptsZ[ s ] - rz;
				positions[ pOff + 3 ] = ptsX[ s ] + rx;
				positions[ pOff + 4 ] = ptsY[ s ] + ry;
				positions[ pOff + 5 ] = ptsZ[ s ] + rz;

				const fOff = vBase + s * 2;
				flickers[ fOff ] = flicker;
				flickers[ fOff + 1 ] = flicker;

			}

		}

		posAttr.needsUpdate = true;
		flickerAttr.needsUpdate = true;

	};

	update( 0.01, 0 );

	return {
		group,
		arcCount,
		update,
		dispose() {

			geom.dispose();
			material.dispose();

		},
	};

}

export function generateKineticCellSpawnLayout( count = 84 ) {

	const spawns = [];
	const perRing = 14;
	for ( let i = 0; i < count; i ++ ) {

		const layer = Math.floor( i / perRing );
		const slot = i % perRing;
		const angle = ( slot / perRing ) * Math.PI * 2 + layer * 0.27;
		const radius = ( layer % 2 === 0 ) ? ( 2.25 + ( slot % 3 ) * 0.28 ) : ( 3.55 + ( slot % 2 ) * 0.32 );
		const x = Math.cos( angle ) * radius;
		const z = Math.sin( angle ) * radius;
		const y = 0.85 + layer * 0.55;
		const heat = ( slot % 3 === 0 ) ? 'cyan' : ( slot % 3 === 1 ? 'amber' : 'titanium' );
		spawns.push( { x, y, z, angle, heat } );

	}

	return spawns;

}
