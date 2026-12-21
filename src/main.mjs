/**
 * Chronos Resonator v2.9 — Runtime Bootstrap, 3-Tier Auto-Detection & HUD Controller.
 */

import { isNativeGpuSupported } from '@casimir-gpu/gpu';
import { isCasimirRuntime } from '@casimir-gpu/sdk';
import { decodeRawTextureSet } from './texture-decode.mjs?v=2.9.0';

const canvas = document.getElementById( 'viewport' );
const bootOverlay = document.getElementById( 'boot-overlay' );
const bootProgress = document.getElementById( 'boot-progress' );
const bootStage = document.getElementById( 'boot-stage' );
const bootPct = document.getElementById( 'boot-pct' );

const setBootProgress = ( ratio, message ) => {

	const clamped = Math.max( 0.04, Math.min( 1, Number( ratio ) || 0 ) );
	const pct = Math.round( clamped * 100 );
	bootProgress.style.width = `${pct}%`;
	bootPct.textContent = `${pct}%`;
	if ( message ) bootStage.textContent = message;

};

async function bootstrap() {

	try {

		setBootProgress( 0.05, 'Decoding 30 Nano Banana 3 PBR, Telemetry & Equirectangular textures...' );
		const rawTextures = await decodeRawTextureSet( ( texRatio, key ) => {

			setBootProgress( 0.05 + texRatio * 0.35, `Decoded PBR texture: ${key}` );

		} );

		const params = new URLSearchParams( window.location.search );
		const forceWebGL = params.get( 'engine' ) === 'webgl';
		const nativeAvailable = ! forceWebGL && ( isNativeGpuSupported() || isCasimirRuntime() );

		let engine = null;

		if ( nativeAvailable ) {

			try {

				const { createCasimirNativeEngine } = await import( './casimir-native-engine.mjs?v=2.9.0' );
				engine = await createCasimirNativeEngine( {
					canvas,
					rawTextures,
					onBootProgress: setBootProgress,
				} );

			} catch ( err ) {

				if ( err?.fallbackToWebGL ) {

					console.warn( '[Chronos] Native D3D12 SM 6.6 fallback to WebGL2:', err.message );
					const { createWebGLFallbackEngine } = await import( './webgl-fallback-engine.mjs?v=2.9.0' );
					engine = await createWebGLFallbackEngine( {
						canvas,
						rawTextures,
						onBootProgress: setBootProgress,
						fallbackReason: err.message,
					} );

				} else {

					throw err;

				}

			}

		} else {

			const { createWebGLFallbackEngine } = await import( './webgl-fallback-engine.mjs?v=2.9.0' );
			engine = await createWebGLFallbackEngine( {
				canvas,
				rawTextures,
				onBootProgress: setBootProgress,
				fallbackReason: forceWebGL ? 'Forced via ?engine=webgl' : '',
			} );

		}

		window.__chronosEngine = engine;
		bindHudAndControls( engine );
		bootOverlay.classList.add( 'hidden' );

	} catch ( fatalError ) {

		console.error( '[Chronos] Fatal startup error:', fatalError );
		bootStage.textContent = `Startup error: ${fatalError?.message || fatalError}`;
		bootStage.style.color = '#ff7b6b';

	}

}

function bindHudAndControls( engine ) {

	const hudLayer = document.getElementById( 'hud-layer' );
	const tierBadge = document.getElementById( 'tier-badge' );
	const backendLabel = document.getElementById( 'backend-label' );
	const tierNotice = document.getElementById( 'tier-notice' );

	const metricFps = document.getElementById( 'metric-fps' );
	const metricMs = document.getElementById( 'metric-ms' );
	const metricSim = document.getElementById( 'metric-sim' );

	const kvAdapter = document.getElementById( 'kv-adapter' );
	const kvSceneStats = document.getElementById( 'kv-scene-stats' );
	const kvResolution = document.getElementById( 'kv-resolution' );
	const kvUpscaler = document.getElementById( 'kv-upscaler' );
	const kvGi = document.getElementById( 'kv-gi' );
	const kvPick = document.getElementById( 'kv-pick' );
	const passChain = document.getElementById( 'pass-chain' );

	const conceptPip = document.getElementById( 'concept-pip' );
	const btnToggleConcept = document.getElementById( 'btn-toggle-concept' );
	const btnCloseConcept = document.getElementById( 'btn-close-concept' );

	tierBadge.textContent = engine.tierBadgeText;
	tierBadge.classList.remove( 'tier-1', 'tier-2', 'tier-3' );
	tierBadge.classList.add( `tier-${engine.tier}` );
	backendLabel.textContent = engine.backendLabel;

	if ( engine.tierNotice ) {

		tierNotice.textContent = engine.tierNotice;
		tierNotice.classList.add( 'visible' );

	}

	const caps = engine.capabilities;

	const btnHybrid = document.getElementById( 'btn-mode-hybrid' );
	const btnPathTrace = document.getElementById( 'btn-mode-pathtrace' );
	const btnDxr = document.getElementById( 'btn-toggle-dxr' );
	const btnGi = document.getElementById( 'btn-toggle-gi' );
	const btnDlssRr = document.getElementById( 'btn-toggle-dlssrr' );
	const btnReflex = document.getElementById( 'btn-toggle-reflex' );

	const btnVolumetric = document.getElementById( 'btn-toggle-volumetric' );
	const btnBloom = document.getElementById( 'btn-toggle-bloom' );
	const btnDof = document.getElementById( 'btn-toggle-dof' );
	const btnMblur = document.getElementById( 'btn-toggle-mblur' );

	const btnFire = document.getElementById( 'btn-fire-sphere' );
	const btnPulse = document.getElementById( 'btn-magnetic-pulse' );
	const btnResetCells = document.getElementById( 'btn-reset-cells' );
	const btnAutoOrbit = document.getElementById( 'btn-orbit-auto' );

	const regimeBtns = [ ...document.querySelectorAll( '#regime-buttons button[data-regime]' ) ];
	const upscalerBtns = [ ...document.querySelectorAll( '#upscaler-buttons button[data-upscaler]' ) ];
	const camBtns = [ ...document.querySelectorAll( 'button[data-cam]' ) ];

	btnPathTrace.disabled = ! caps.dxr;
	btnDxr.disabled = ! caps.dxr;
	btnGi.disabled = ! caps.dxr;
	btnDlssRr.disabled = ! caps.dlssRr;
	btnReflex.disabled = ! caps.reflex;
	btnDof.disabled = ! caps.isNative;
	btnMblur.disabled = ! caps.isNative;

	for ( const btn of upscalerBtns ) {

		const kind = btn.dataset.upscaler;
		const supported = kind === 'native' ||
			( kind === 'taa' && caps.isNative ) ||
			( kind.startsWith( 'dlss' ) && caps.dlss ) ||
			( kind === 'fsr3-quality' && caps.fsr3 );
		btn.disabled = ! supported;

	}

	const toggleConceptPip = ( force ) => {

		const show = typeof force === 'boolean' ? force : ! conceptPip.classList.contains( 'visible' );
		conceptPip.classList.toggle( 'visible', show );
		btnToggleConcept.classList.toggle( 'active', show );

	};

	btnToggleConcept.addEventListener( 'click', () => toggleConceptPip() );
	btnCloseConcept.addEventListener( 'click', () => toggleConceptPip( false ) );

	const syncUi = () => {

		const st = engine.getState();

		for ( const b of regimeBtns ) {

			b.classList.toggle( 'active', b.dataset.regime === st.regime );

		}

		btnHybrid.classList.toggle( 'active', st.renderMode === 'hybrid' );
		btnPathTrace.classList.toggle( 'active', st.renderMode === 'pathtrace' );

		btnDxr.classList.toggle( 'active', st.dxrEnabled && st.renderMode === 'hybrid' );
		btnGi.classList.toggle( 'active', st.giEnabled && st.dxrEnabled && st.renderMode === 'hybrid' );
		btnDlssRr.classList.toggle( 'active', st.dlssRrEnabled );
		btnReflex.classList.toggle( 'active', st.reflexEnabled );

		for ( const b of upscalerBtns ) {

			b.classList.toggle( 'active', b.dataset.upscaler === st.upscaler );

		}

		btnVolumetric.classList.toggle( 'active', st.volumetricEnabled );
		btnBloom.classList.toggle( 'active', st.bloomEnabled );
		btnDof.classList.toggle( 'active', st.dofEnabled );
		btnMblur.classList.toggle( 'active', st.motionBlurEnabled );
		btnAutoOrbit.classList.toggle( 'active', st.autoOrbit );
		btnAutoOrbit.textContent = `Auto-Orbit: ${st.autoOrbit ? 'On' : 'Off'}`;

	};

	for ( const btn of regimeBtns ) {

		btn.addEventListener( 'click', () => {

			engine.setLightingRegime( btn.dataset.regime );
			syncUi();

		} );

	}

	btnHybrid.addEventListener( 'click', () => {

		engine.setRenderMode( 'hybrid' );
		syncUi();

	} );
	btnPathTrace.addEventListener( 'click', () => {

		engine.setRenderMode( 'pathtrace' );
		engine.setAutoOrbit( false );
		syncUi();

	} );
	btnDxr.addEventListener( 'click', () => {

		engine.toggleDxr();
		syncUi();

	} );
	btnGi.addEventListener( 'click', () => {

		engine.toggleGi();
		syncUi();

	} );
	btnDlssRr.addEventListener( 'click', () => {

		engine.toggleDlssRr();
		syncUi();

	} );

	for ( const btn of upscalerBtns ) {

		btn.addEventListener( 'click', () => {

			engine.setUpscaler( btn.dataset.upscaler );
			syncUi();

		} );

	}

	btnReflex.addEventListener( 'click', () => {

		engine.toggleReflex();
		syncUi();

	} );

	btnVolumetric.addEventListener( 'click', () => {

		engine.toggleVolumetric();
		syncUi();

	} );
	btnBloom.addEventListener( 'click', () => {

		engine.toggleBloom();
		syncUi();

	} );
	btnDof.addEventListener( 'click', () => {

		engine.toggleDof();
		syncUi();

	} );
	btnMblur.addEventListener( 'click', () => {

		engine.toggleMotionBlur();
		syncUi();

	} );

	const sliderFilm = document.getElementById( 'slider-film' );
	const valFilm = document.getElementById( 'val-film' );
	sliderFilm.addEventListener( 'input', () => {

		valFilm.textContent = sliderFilm.value;
		engine.setFilmThickness( Number( sliderFilm.value ) );

	} );

	const sliderShafts = document.getElementById( 'slider-shafts' );
	const valShafts = document.getElementById( 'val-shafts' );
	sliderShafts.addEventListener( 'input', () => {

		valShafts.textContent = Number( sliderShafts.value ).toFixed( 2 );
		engine.setShaftDensity( Number( sliderShafts.value ) );

	} );

	const sliderRoughness = document.getElementById( 'slider-roughness' );
	const valRoughness = document.getElementById( 'val-roughness' );
	sliderRoughness.addEventListener( 'input', () => {

		valRoughness.textContent = Number( sliderRoughness.value ).toFixed( 2 );
		engine.setFloorRoughness( Number( sliderRoughness.value ) );

	} );

	btnFire.addEventListener( 'click', () => engine.fireAtPointer() );
	btnPulse.addEventListener( 'click', () => engine.triggerMagneticPulse() );
	btnResetCells.addEventListener( 'click', () => engine.resetKineticCells() );

	const activateCamera = ( camKey ) => {

		engine.setCameraPreset( camKey );
		for ( const b of camBtns ) {

			b.classList.toggle( 'active', b.dataset.cam === camKey );

		}

	};

	for ( const btn of camBtns ) {

		btn.addEventListener( 'click', () => activateCamera( btn.dataset.cam ) );

	}

	btnAutoOrbit.addEventListener( 'click', () => {

		engine.setAutoOrbit( ! engine.getState().autoOrbit );
		syncUi();

	} );

	let downX = 0;
	let downY = 0;
	let pointerMoved = false;

	canvas.addEventListener( 'pointermove', ( ev ) => {

		const rect = canvas.getBoundingClientRect();
		const nx = ( ( ev.clientX - rect.left ) / Math.max( 1, rect.width ) ) * 2 - 1;
		const ny = 1 - ( ( ev.clientY - rect.top ) / Math.max( 1, rect.height ) ) * 2;
		engine.setPointerNdc( nx, ny );
		if ( Math.hypot( ev.clientX - downX, ev.clientY - downY ) > 6 ) {

			pointerMoved = true;

		}

	} );

	canvas.addEventListener( 'pointerdown', ( ev ) => {

		downX = ev.clientX;
		downY = ev.clientY;
		pointerMoved = false;

	} );

	canvas.addEventListener( 'pointerup', ( ev ) => {

		if ( ev.button === 0 && ! pointerMoved ) {

			engine.fireAtPointer();

		}

	} );

	const camOrder = [ 'overview', 'core', 'floor', 'louvers', 'monoliths' ];
	window.addEventListener( 'keydown', ( ev ) => {

		if ( ev.target && ( ev.target.tagName === 'INPUT' || ev.target.tagName === 'TEXTAREA' ) ) return;
		const key = ev.key.toLowerCase();
		if ( key >= '1' && key <= '5' ) {

			activateCamera( camOrder[ Number( key ) - 1 ] );

		} else if ( ev.code === 'Space' ) {

			ev.preventDefault();
			engine.triggerMagneticPulse();

		} else if ( key === 'f' ) {

			engine.fireAtPointer();

		} else if ( key === 'r' ) {

			engine.resetKineticCells();

		} else if ( key === 'c' ) {

			toggleConceptPip();

		} else if ( key === 'p' && caps.dxr ) {

			const next = engine.getState().renderMode === 'pathtrace' ? 'hybrid' : 'pathtrace';
			engine.setRenderMode( next );
			if ( next === 'pathtrace' ) engine.setAutoOrbit( false );
			syncUi();

		} else if ( key === 'h' ) {

			hudLayer.classList.toggle( 'hud-hidden' );

		}

	} );

	syncUi();

	const updateTelemetryDom = () => {

		const t = engine.getTelemetry();
		metricFps.textContent = t.fps > 0 ? `${t.fps.toFixed( 1 )} FPS` : '-- FPS';
		metricMs.textContent = t.gpuMs > 0
			? `${t.cpuMs.toFixed( 1 )} / ${t.gpuMs.toFixed( 1 )} ms`
			: `${t.cpuMs.toFixed( 1 )} ms CPU`;
		metricSim.textContent = t.simText;
		kvAdapter.textContent = t.adapterName;
		kvSceneStats.textContent = t.sceneStatsText;
		kvResolution.textContent = t.resolutionText;
		kvUpscaler.textContent = t.upscalerText;
		kvGi.textContent = t.giText;
		kvPick.textContent = t.pickText;
		passChain.textContent = t.passChainText;

	};

	const telemetryTimer = setInterval( updateTelemetryDom, 220 );
	window.addEventListener( 'pagehide', () => {

		clearInterval( telemetryTimer );
		engine.dispose();

	}, { once: true } );

}

bootstrap();
