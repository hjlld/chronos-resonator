/**
 * Shared v2 Concept-Matched Scene Specification:
 * Camera presets (starting with [1] Concept Key-Art View), lighting regimes,
 * 30-texture PBR material palette, 294-mesh glTF binder, gyroscope kinematics,
 * real-time 3D jagged electrical lightning arcs, and 84-cell sunken-pit physics layout.
 */

export const CORE_CENTER = Object.freeze( [ 0, 3.32, 0 ] );

export const CAMERA_PRESETS = Object.freeze( {
	overview: {
		label: 'Concept Art Framing',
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
		target: [ 6.15, 1.15, -4.3 ],
		fov: 46,
		dofFocus: 6.4,
	},
} );

export const LIGHTING_REGIMES = Object.freeze( {
	twilight: {
		label: 'Concept Key-Art Balance',
		sunColor: 0xdbeaff,
		sunIntensity: 4.8,
		sunPosition: [ - 1.8, 13.2, 2.4 ],
		ambientColor: 0x627fa3,
		ambientIntensity: 0.24,
		coreColor: 0x45ebff,
		coreIntensity: 32,
		pitColor: 0x22d8ff,
		pitIntensity: 18,
		westBounceColor: 0xff6e1a,
		westBounceIntensity: 26,
		westEmissive: 0xff5a0e,
		westEmissiveIntensity: 6.8,
		eastBounceColor: 0x1ee0ff,
		eastBounceIntensity: 20,
		eastEmissive: 0x12c2ff,
		eastEmissiveIntensity: 4.2,
		envIntensity: 0.86,
	},
	forge: {
		label: 'Molten Forge Surge',
		sunColor: 0xffcc92,
		sunIntensity: 5.4,
		sunPosition: [ - 5.8, 11.4, 2.8 ],
		ambientColor: 0x7d5d4b,
		ambientIntensity: 0.20,
		coreColor: 0xffa03d,
		coreIntensity: 36,
		pitColor: 0xff7b24,
		pitIntensity: 20,
		westBounceColor: 0xff520a,
		westBounceIntensity: 42,
		westEmissive: 0xff4800,
		westEmissiveIntensity: 9.5,
		eastBounceColor: 0xffa84c,
		eastBounceIntensity: 12,
		eastEmissive: 0x804210,
		eastEmissiveIntensity: 1.6,
		envIntensity: 0.76,
	},
	cherenkov: {
		label: 'Cherenkov Overdrive',
		sunColor: 0xc8eeff,
		sunIntensity: 4.0,
		sunPosition: [ 3.6, 12.6, 3.2 ],
		ambientColor: 0x42709c,
		ambientIntensity: 0.25,
		coreColor: 0x24f4ff,
		coreIntensity: 42,
		pitColor: 0x00f0ff,
		pitIntensity: 28,
		westBounceColor: 0x2f88ff,
		westBounceIntensity: 14,
		westEmissive: 0x18488a,
		westEmissiveIntensity: 1.8,
		eastBounceColor: 0x00f0ff,
		eastBounceIntensity: 38,
		eastEmissive: 0x00e5ff,
		eastEmissiveIntensity: 7.5,
		envIntensity: 0.94,
	},
} );

export function createChronosMaterialPalette( THREE, textures ) {

	const v2 = ( x, y ) => new THREE.Vector2( x, y );

	const basaltFloor = new THREE.MeshStandardMaterial( {
		name: 'BasaltFloorPBR',
		color: 0xd0dae4,
		map: textures.basaltAlbedo,
		normalMap: textures.basaltNormal,
		normalScale: v2( 0.85, 0.85 ),
		roughnessMap: textures.basaltRoughness,
		metalnessMap: textures.basaltMetalness,
		roughness: 0.13,
		metalness: 0.44,
	} );

	const concreteVault = new THREE.MeshStandardMaterial( {
		name: 'ConcreteVaultPBR',
		color: 0xc2c9d1,
		map: textures.concreteAlbedo,
		normalMap: textures.concreteNormal,
		normalScale: v2( 1.08, 1.08 ),
		roughnessMap: textures.concreteRoughness,
		roughness: 0.86,
		metalness: 0.05,
	} );

	const brushedTitanium = new THREE.MeshStandardMaterial( {
		name: 'BrushedTitaniumPBR',
		color: 0xcdd7e2,
		map: textures.titaniumAlbedo,
		normalMap: textures.titaniumNormal,
		normalScale: v2( 0.80, 0.80 ),
		roughnessMap: textures.titaniumRoughness,
		metalnessMap: textures.titaniumMetalness,
		roughness: 0.28,
		metalness: 0.88,
	} );

	const forgedBrass = new THREE.MeshStandardMaterial( {
		name: 'ForgedBrassPBR',
		color: 0xf4cf8e,
		map: textures.brassAlbedo,
		normalMap: textures.brassNormal,
		normalScale: v2( 0.82, 0.82 ),
		roughnessMap: textures.brassRoughness,
		metalnessMap: textures.brassMetalness,
		roughness: 0.21,
		metalness: 0.94,
	} );

	const copperCoil = new THREE.MeshStandardMaterial( {
		name: 'WoundCopperCoilPBR',
		color: 0xffb37a,
		map: textures.copperCoilAlbedo,
		normalMap: textures.copperCoilNormal,
		normalScale: v2( 1.15, 1.15 ),
		roughnessMap: textures.copperCoilRoughness,
		metalnessMap: textures.copperCoilMetalness,
		roughness: 0.20,
		metalness: 0.95,
		emissive: 0x8f2e06,
		emissiveMap: textures.copperCoilAlbedo,
		emissiveIntensity: 0.72,
	} );

	const cryoSteel = new THREE.MeshStandardMaterial( {
		name: 'FrostedCryoSteelPBR',
		color: 0xdce6f0,
		map: textures.cryoSteelAlbedo,
		normalMap: textures.cryoSteelNormal,
		normalScale: v2( 0.95, 0.95 ),
		roughnessMap: textures.cryoSteelRoughness,
		metalnessMap: textures.cryoSteelMetalness,
		roughness: 0.32,
		metalness: 0.82,
	} );

	const yellowCrane = new THREE.MeshStandardMaterial( {
		name: 'YellowCraneSteelPBR',
		color: 0xf5c456,
		map: textures.yellowCraneAlbedo,
		normalMap: textures.yellowCraneNormal,
		normalScale: v2( 0.88, 0.88 ),
		roughnessMap: textures.yellowCraneRoughness,
		metalnessMap: textures.yellowCraneMetalness,
		roughness: 0.40,
		metalness: 0.32,
	} );

	const telemetryScreen = new THREE.MeshStandardMaterial( {
		name: 'ConsoleTelemetryScreenPBR',
		color: 0x102028,
		map: textures.telemetryScreens,
		emissive: 0xd6fbff,
		emissiveMap: textures.telemetryScreens,
		emissiveIntensity: 2.65,
		roughness: 0.10,
		metalness: 0.18,
	} );

	const mirrorChrome = new THREE.MeshStandardMaterial( {
		name: 'CalibrationMirrorChrome',
		color: 0xf2f7fc,
		normalMap: textures.titaniumNormal,
		normalScale: v2( 0.10, 0.10 ),
		roughness: 0.04,
		metalness: 0.99,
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
		emissiveIntensity: 8.5,
		roughness: 0.18,
		metalness: 0.5,
	} );

	const amberWaveguide = new THREE.MeshStandardMaterial( {
		name: 'AmberWaveguideEmitter',
		color: 0x2a1808,
		map: textures.waveguideEmissive,
		emissive: 0xff9d2e,
		emissiveMap: textures.waveguideEmissive,
		emissiveIntensity: 7.8,
		roughness: 0.2,
		metalness: 0.55,
	} );

	const laserBeamCyan = new THREE.MeshStandardMaterial( {
		name: 'CollimatedCyanPlasmaBeam',
		color: 0x8cf6ff,
		emissive: 0x45eeff,
		emissiveIntensity: 13.5,
		roughness: 0.08,
		metalness: 0.1,
	} );

	const warmLampBulb = new THREE.MeshStandardMaterial( {
		name: 'HighBayWarmLampBulb',
		color: 0xfff3dc,
		emissive: 0xffdfab,
		emissiveIntensity: 9.5,
		roughness: 0.2,
		metalness: 0.05,
	} );

	const skylightDiffuser = new THREE.MeshStandardMaterial( {
		name: 'SkylightDaylightDiffuserMat',
		color: 0xdceeff,
		emissive: 0xb8dcff,
		emissiveIntensity: 3.8,
		roughness: 0.35,
		metalness: 0.05,
	} );

	const quantumCoreSolid = new THREE.MeshStandardMaterial( {
		name: 'CasimirQuantumCoreSolid',
		color: 0x1a3342,
		map: textures.waveguideEmissive,
		emissive: 0x72f6ff,
		emissiveMap: textures.waveguideEmissive,
		emissiveIntensity: 16.0,
		roughness: 0.08,
		metalness: 0.85,
	} );

	const westForgePanel = new THREE.MeshStandardMaterial( {
		name: 'WestMoltenSlagPourMat',
		color: 0xff741c,
		roughnessMap: textures.concreteRoughness,
		emissive: 0xff5a0e,
		emissiveIntensity: 6.8,
		roughness: 0.34,
		metalness: 0.12,
	} );

	const eastCherenkovPanel = new THREE.MeshStandardMaterial( {
		name: 'EastCherenkovBouncePanel',
		color: 0x1cd4ff,
		roughnessMap: textures.concreteRoughness,
		emissive: 0x12c2ff,
		emissiveIntensity: 4.2,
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
		roughness: 0.22,
		metalness: 0.88,
		emissive: 0x113647,
		emissiveMap: textures.waveguideEmissive,
		emissiveIntensity: 1.35,
	} );

	const plasmaProjectile = new THREE.MeshStandardMaterial( {
		name: 'PlasmaProjectileMat',
		color: 0xffeedd,
		emissive: 0xff9b38,
		emissiveIntensity: 11.5,
		roughness: 0.08,
		metalness: 0.92,
	} );

	return {
		basaltFloor,
		concreteVault,
		brushedTitanium,
		forgedBrass,
		copperCoil,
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
		if ( name.includes( 'CopperCoilDrum' ) ) return palette.copperCoil;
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
			name.includes( 'PylonLaserEmitterNozzle' ) || name.includes( '_Collar' ) ) {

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

				if ( obj.name.includes( 'CasimirQuantumCore' ) ) nodes.quantumCoreMesh = obj;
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

		const s = 1.0 + Math.sin( elapsed * 3.4 ) * 0.045 + pulseBoost * 0.14;
		nodes.quantumCoreMesh.scale.setScalar( s );
		nodes.quantumCoreMesh.rotation.y = - elapsed * 1.8;

	}

}

/**
 * Real-time animated 3D jagged electrical plasma lightning arcs branching between the
 * central Quantum Core (0, 3.45, 0) and the 4 nested gimbal rings (matching the concept art!).
 */
export function createGyroLightningArcs( THREE, options = {} ) {

	const arcCount = options.arcCount ?? 14;
	const segments = 9;
	const group = new THREE.Group();
	group.name = 'GyroPlasmaLightningArcs';

	const matParams = {
		color: 0xb8fbff,
		transparent: true,
		opacity: 0.9,
		side: 2,
		depthWrite: false,
	};
	if ( options.blending !== undefined ) matParams.blending = options.blending;
	const material = new THREE.MeshBasicMaterial( matParams );

	const arcs = [];
	for ( let a = 0; a < arcCount; a ++ ) {

		// Build a jagged 3D ribbon mesh of `segments` quads (segments * 2 triangles)
		const vertCount = ( segments + 1 ) * 2;
		const positions = new Float32Array( vertCount * 3 );
		const indices = [];
		for ( let s = 0; s < segments; s ++ ) {

			const b = s * 2;
			indices.push( b, b + 1, b + 2, b + 1, b + 3, b + 2 );

		}

		const geom = new THREE.BufferGeometry();
		geom.setAttribute( 'position', new THREE.BufferAttribute( positions, 3 ) );
		geom.setIndex( indices );

		const mesh = new THREE.Mesh( geom, material );
		mesh.name = `PlasmaLightningArc_${a + 1}`;
		mesh.frustumCulled = false;
		mesh.castShadow = false;
		mesh.receiveShadow = false;
		mesh.userData = { instanceMask: 0x04, opaque: false, rayTracingShadow: false };
		group.add( mesh );

		arcs.push( {
			mesh,
			geom,
			positions,
			seed: a * 17.31 + 3.7,
			nextRefresh: 0,
			dir: [ 1, 0, 0 ],
		} );

	}

	// Deterministic fast hash so lightning crackles crisply without GC churn
	const hash = ( n ) => {

		const x = Math.sin( n * 127.1 + 311.7 ) * 43758.5453;
		return x - Math.floor( x );

	};

	const update = ( elapsed, pulseBoost = 0 ) => {

		for ( let a = 0; a < arcs.length; a ++ ) {

			const arc = arcs[ a ];
			if ( elapsed >= arc.nextRefresh ) {

				arc.nextRefresh = elapsed + 0.035 + hash( elapsed * 10 + arc.seed ) * 0.055;
				const theta = hash( elapsed * 19.3 + arc.seed ) * Math.PI * 2;
				const cz = hash( elapsed * 23.7 + arc.seed * 1.7 ) * 2 - 1;
				const rxy = Math.sqrt( Math.max( 0, 1 - cz * cz ) );
				arc.dir = [ Math.cos( theta ) * rxy, cz, Math.sin( theta ) * rxy ];

				const maxR = 1.65 + ( a % 3 ) * 0.36;
				const widthBase = 0.022 + pulseBoost * 0.018;
				const pos = arc.positions;

				for ( let s = 0; s <= segments; s ++ ) {

					const t = s / segments;
					const r = 0.52 + t * ( maxR - 0.52 );
					const jagAmp = Math.sin( t * Math.PI ) * ( 0.24 + pulseBoost * 0.16 );
					const jx = ( hash( s * 13.1 + elapsed * 47.0 + arc.seed ) - 0.5 ) * jagAmp;
					const jy = ( hash( s * 29.7 + elapsed * 53.0 + arc.seed ) - 0.5 ) * jagAmp;
					const jz = ( hash( s * 41.3 + elapsed * 61.0 + arc.seed ) - 0.5 ) * jagAmp;

					const px = CORE_CENTER[ 0 ] + arc.dir[ 0 ] * r + jx;
					const py = CORE_CENTER[ 1 ] + arc.dir[ 1 ] * r + jy;
					const pz = CORE_CENTER[ 2 ] + arc.dir[ 2 ] * r + jz;

					const w = widthBase * ( 1.0 - t * 0.55 );
					// Offset ribbon normal orthogonally
					const ox = - arc.dir[ 2 ] * w;
					const oy = arc.dir[ 0 ] * w * 0.6;
					const oz = arc.dir[ 0 ] * w;

					const idx0 = s * 6;
					pos[ idx0 ] = px - ox;
					pos[ idx0 + 1 ] = py - oy;
					pos[ idx0 + 2 ] = pz - oz;
					pos[ idx0 + 3 ] = px + ox;
					pos[ idx0 + 4 ] = py + oy;
					pos[ idx0 + 5 ] = pz + oz;

				}

				arc.geom.attributes.position.needsUpdate = true;

			}

		}

	};

	update( 0.01, 0 );

	return {
		group,
		arcCount,
		update,
		dispose() {

			for ( const arc of arcs ) arc.geom.dispose();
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
		// Inner layers cascade directly into the 5-tier stepped octagonal reactor pit;
		// outer layers bounce onto the wet brass-inlaid basalt inspection deck!
		const radius = ( layer % 2 === 0 ) ? ( 2.25 + ( slot % 3 ) * 0.28 ) : ( 3.55 + ( slot % 2 ) * 0.32 );
		const x = Math.cos( angle ) * radius;
		const z = Math.sin( angle ) * radius;
		const y = 0.85 + layer * 0.55;
		const heat = ( slot % 3 === 0 ) ? 'cyan' : ( slot % 3 === 1 ? 'amber' : 'titanium' );
		spawns.push( { x, y, z, angle, heat } );

	}

	return spawns;

}
