/** Chronos Resonator v3.0 runtime bootstrap and game-style settings controller. */

import { isNativeGpuSupported } from '@casimir-gpu/gpu';
import { isCasimirRuntime } from '@casimir-gpu/sdk';
import { decodeRawTextureSet } from './texture-decode.mjs?v=3.0.11';

const canvas = document.getElementById( 'viewport' );
const bootOverlay = document.getElementById( 'boot-overlay' );
const bootProgress = document.getElementById( 'boot-progress' );
const bootStage = document.getElementById( 'boot-stage' );
const bootPct = document.getElementById( 'boot-pct' );

function setBootProgress( ratio, message ) {

	const pct = Math.round( Math.max( 4, Math.min( 100, Number( ratio ) * 100 || 4 ) ) );
	bootProgress.style.width = `${pct}%`;
	bootPct.textContent = `${pct}%`;
	if ( message ) bootStage.textContent = message;

}

async function bootstrap() {

	try {

		setBootProgress( 0.05, 'Decoding foundry materials...' );
		const rawTextures = await decodeRawTextureSet( ( ratio, key ) => {

			setBootProgress( 0.05 + ratio * 0.35, `Decoded material: ${key}` );

		} );
		const forceWebGL = new URLSearchParams( location.search ).get( 'engine' ) === 'webgl';
		const nativeAvailable = ! forceWebGL && ( isNativeGpuSupported() || isCasimirRuntime() );
		let engine = null;
		if ( nativeAvailable ) {

			try {

				const { createCasimirNativeEngine } = await import( './casimir-native-engine.mjs?v=3.0.11' );
				engine = await createCasimirNativeEngine( { canvas, rawTextures, onBootProgress: setBootProgress } );

			} catch ( error ) {

				if ( ! error?.fallbackToWebGL ) throw error;
				console.warn( '[Chronos] Native renderer unavailable, using WebGL2:', error.message );
				const { createWebGLFallbackEngine } = await import( './webgl-fallback-engine.mjs?v=3.0.11' );
				engine = await createWebGLFallbackEngine( { canvas, rawTextures,
					onBootProgress: setBootProgress, fallbackReason: error.message } );

			}

		} else {

			const { createWebGLFallbackEngine } = await import( './webgl-fallback-engine.mjs?v=3.0.11' );
			engine = await createWebGLFallbackEngine( { canvas, rawTextures,
				onBootProgress: setBootProgress,
				fallbackReason: forceWebGL ? 'Forced WebGL2 mode' : '' } );

		}
		window.__chronosEngine = engine;
		bindGameUi( engine );
		bootOverlay.classList.add( 'hidden' );
		requestAnimationFrame( () => requestAnimationFrame( () => { engine?.refreshPresentationSurface?.(); } ) );

	} catch ( fatalError ) {

		console.error( '[Chronos] Fatal startup error:', fatalError );
		bootStage.textContent = `Startup error: ${fatalError?.message || fatalError}`;
		bootStage.style.color = '#ff8173';

	}

}

function bindGameUi( engine ) {

	const $ = ( id ) => document.getElementById( id );
	const caps = engine.capabilities || {};
	const menu = $('graphics-menu');
	const overlay = $('perf-overlay');
	const preset = $('quality-preset');
	const upscaler = $('upscaler-select');
	const frameGen = $('frame-gen-select');
	const reflex = $('reflex-select');
	const overlaySelect = $('overlay-select');
	const architecture = $('architecture-select');
	const dxr = $('dxr-toggle');
	const gi = $('gi-toggle');
	const rr = $('rr-toggle');
	const mood = $('mood-select');
	const volumetric = $('volumetric-toggle');
	const shaft = $('shaft-density');
	const dust = $('dust-toggle');
	const wetness = $('wetness');
	const film = $('film-thickness');
	const bloom = $('bloom-toggle');
	const tone = $('tone-select');
	const dof = $('dof-toggle');
	const autoOrbit = $('auto-orbit');
	const categoryButtons = [ ...document.querySelectorAll( '[data-category]' ) ];
	const panels = [ ...document.querySelectorAll( '[data-panel]' ) ];
	const cameraButtons = [ ...document.querySelectorAll( '[data-cam]' ) ];

	const optionText = ( select, value, text ) => {

		const option = [ ...select.options ].find( ( item ) => item.value === value );
		if ( option ) option.textContent = text;

	};
	if ( caps.dlss !== true ) {
		upscaler.querySelectorAll( '[value^="dlss"]' ).forEach( ( option ) => option.disabled = true );
		optionText( upscaler, 'dlss-quality', 'DLSS Quality — Requires NVIDIA' );
		optionText( upscaler, 'dlss-performance', 'DLSS Performance — Requires NVIDIA' );
	} else {
		optionText( upscaler, 'dlss-quality', 'DLSS Quality' );
		optionText( upscaler, 'dlss-performance', 'DLSS Performance' );
	}
	optionText( frameGen, 'fsr31', caps.fsr3FrameGen
		? ( caps.frameGenPresentationSupported ? 'FSR 3.1 Frame Gen'
			: 'FSR 3.1 Frame Gen — Requires WebGPU SwapChain' )
		: 'FSR 3.1 Frame Gen — Requires Casimir D3D12' );
	optionText( frameGen, 'dlssg', caps.dlssFrameGen
		? 'DLSS Frame Gen' : 'DLSS Frame Gen — Requires RTX 40+' );
	frameGen.querySelector( '[value="fsr31"]' ).disabled =
		caps.fsr3FrameGen !== true || caps.frameGenPresentationSupported !== true;
	frameGen.querySelector( '[value="dlssg"]' ).disabled = caps.dlssFrameGen !== true;
	reflex.disabled = caps.reflex !== true;
	if ( ! caps.reflex ) optionText( reflex, 'boost', 'On + Boost — Requires NVIDIA' );
	dxr.disabled = caps.dxr !== true;
	gi.disabled = caps.dxr !== true && ! caps.isNative;
	rr.disabled = caps.dlssRr !== true;
	dof.disabled = ! caps.isNative;
	$('fg-status').textContent = caps.fsr3FrameGen && caps.frameGenPresentationSupported
		? 'AMD FidelityFX optical flow + interpolation on GPU.'
		: ( caps.fsr3FrameGen
			? 'SwapChain FG requires WebGPU DComp presentation (Native D3D11 canvas interop active).'
			: 'Requires Casimir D3D12 with FidelityFX Frame Generation.' );
	$('rr-status').textContent = caps.dlssRr
		? 'Available with DLSS and active ray tracing.'
		: 'Requires an NVIDIA RTX adapter with Streamline.';

	const setButton = ( button, value ) => {

		button.textContent = value ? 'On' : 'Off';
		button.classList.toggle( 'ok', value === true );

	};
	const syncUi = () => {

		const state = engine.getState();
		upscaler.value = state.upscaler || 'native';
		frameGen.value = state.frameGenMode || 'off';
		reflex.value = state.reflexMode || ( state.reflexEnabled ? 'boost' : 'off' );
		architecture.value = state.renderMode || 'hybrid';
		mood.value = state.regime || 'twilight';
		setButton( dxr, state.dxrEnabled );
		setButton( gi, state.giEnabled );
		setButton( rr, state.dlssRrEnabled );
		setButton( volumetric, state.volumetricEnabled );
		setButton( dust, state.dustParticlesEnabled !== false );
		setButton( bloom, state.bloomEnabled );
		setButton( dof, state.dofEnabled );
		shaft.value = Number( state.shaftDensity ?? 0.48 ).toFixed( 2 );
		$('shaft-density-val').textContent = Number( shaft.value ).toFixed( 2 );
		wetness.value = Number( state.floorWetness ?? 0.15 ).toFixed( 2 );
		$('wetness-val').textContent = Number( wetness.value ).toFixed( 2 );
		film.value = String( state.filmThickness ?? 520 );
		$('film-val').textContent = film.value;
		tone.value = state.toneMappingMode || 'aces';
		autoOrbit.textContent = `Auto-Orbit: ${state.autoOrbit ? 'On' : 'Off'}`;

	};
	const changed = () => {

		if ( preset.value !== 'custom' ) preset.value = 'custom';

	};

	const applyPreset = ( name, mark = false ) => {

		const dlss = caps.dlss === true;
		const dxrOn = name === 'ultra' || name === 'high';
		const raster = name === 'medium' || name === 'performance';
		engine.setRenderMode?.( 'hybrid' );
		if ( caps.dxr && typeof engine.toggleDxr === 'function' ) engine.toggleDxr( dxrOn );
		if ( caps.dxr && typeof engine.toggleGi === 'function' ) engine.toggleGi( name === 'ultra' );
		if ( dlss && caps.dlssRr && typeof engine.toggleDlssRr === 'function' ) {

			engine.toggleDlssRr( name === 'ultra' );

		}
		const targetUpscaler = dlss
			? ( name === 'performance' ? 'dlss-performance' : 'dlss-quality' )
			: ( name === 'performance' || raster ? 'fsr3-quality' : ( caps.fsr3 ? 'fsr3-quality' : 'native' ) );
		engine.setUpscaler?.( targetUpscaler );
		const targetFg = caps.frameGenPresentationSupported
			? ( caps.fsr3FrameGen ? 'fsr31' : ( caps.dlssFrameGen ? 'dlssg' : 'off' ) )
			: 'off';
		engine.setFrameGeneration?.( targetFg );
		if ( caps.reflex && typeof engine.setReflexMode === 'function' ) engine.setReflexMode( 'boost' );
		engine.toggleVolumetric?.( true );
		engine.setShaftDensity?.( name === 'performance' ? 0.25 : 0.48 );
		engine.toggleDustParticles?.( true );
		engine.toggleBloom?.( true );
		engine.setToneMappingMode?.( 'aces' );
		engine.toggleDof?.( false );
		if ( mark ) preset.value = name;
		syncUi();

	};
	const showMenu = ( visible ) => {

		menu.hidden = ! visible;
		$('open-settings').setAttribute( 'aria-expanded', String( visible ) );

	};
	const showOverlay = ( visible ) => {

		overlay.hidden = ! visible;
		overlaySelect.value = visible ? 'compact' : 'hidden';

	};

	categoryButtons.forEach( ( button ) => button.addEventListener( 'click', () => {

		categoryButtons.forEach( ( item ) => item.classList.toggle( 'active', item === button ) );
		panels.forEach( ( panel ) => panel.hidden = panel.dataset.panel !== button.dataset.category );

	} ) );
	preset.addEventListener( 'change', () => {

		if ( preset.value !== 'custom' ) applyPreset( preset.value );

	} );
	upscaler.addEventListener( 'change', () => {

		engine.setUpscaler( upscaler.value );
		changed();
		syncUi();

	} );
	frameGen.addEventListener( 'change', () => {

		engine.setFrameGeneration?.( frameGen.value );
		changed();
		syncUi();

	} );
	reflex.addEventListener( 'change', () => {

		if ( typeof engine.setReflexMode === 'function' ) engine.setReflexMode( reflex.value );
		else engine.toggleReflex?.( reflex.value !== 'off' );
		changed();
		syncUi();

	} );
	overlaySelect.addEventListener( 'change', () => showOverlay( overlaySelect.value !== 'hidden' ) );
	architecture.addEventListener( 'change', () => {

		engine.setRenderMode?.( architecture.value );
		changed();
		syncUi();

	} );
	dxr.addEventListener( 'click', () => {

		engine.toggleDxr?.();
		changed();
		syncUi();

	} );
	gi.addEventListener( 'click', () => {

		engine.toggleGi?.();
		changed();
		syncUi();

	} );
	rr.addEventListener( 'click', () => {

		engine.toggleDlssRr?.();
		changed();
		syncUi();

	} );
	mood.addEventListener( 'change', () => {

		engine.setLightingRegime?.( mood.value );
		changed();
		syncUi();

	} );
	volumetric.addEventListener( 'click', () => {

		engine.toggleVolumetric?.();
		changed();
		syncUi();

	} );
	shaft.addEventListener( 'input', () => {

		$('shaft-density-val').textContent = Number( shaft.value ).toFixed( 2 );
		engine.setShaftDensity?.( Number( shaft.value ) );
		changed();

	} );
	dust.addEventListener( 'click', () => {

		engine.toggleDustParticles?.();
		changed();
		syncUi();

	} );
	const updateWetness = () => {

		$('wetness-val').textContent = Number( wetness.value ).toFixed( 2 );
		engine.setFloorRoughness?.( Number( wetness.value ) );
		changed();

	};
	wetness.addEventListener( 'input', updateWetness );
	wetness.addEventListener( 'change', updateWetness );
	film.addEventListener( 'input', () => {

		$('film-val').textContent = film.value;
		engine.setFilmThickness?.( Number( film.value ) );
		changed();

	} );
	bloom.addEventListener( 'click', () => {

		engine.toggleBloom?.();
		changed();
		syncUi();

	} );
	tone.addEventListener( 'change', () => {

		engine.setToneMappingMode?.( tone.value );
		changed();
		syncUi();

	} );
	dof.addEventListener( 'click', () => {

		engine.toggleDof?.();
		changed();
		syncUi();

	} );
	autoOrbit.addEventListener( 'click', () => {

		engine.setAutoOrbit( ! engine.getState().autoOrbit );
		syncUi();

	} );
	const activateCamera = ( key ) => {

		engine.setCameraPreset( key );
		cameraButtons.forEach( ( button ) => button.classList.toggle( 'active', button.dataset.cam === key ) );

	};
	cameraButtons.forEach( ( button ) => button.addEventListener( 'click', () => activateCamera( button.dataset.cam ) ) );
	$('open-settings').addEventListener( 'click', () => showMenu( menu.hidden ) );
	$('close-settings').addEventListener( 'click', () => showMenu( false ) );
	$('toggle-performance').addEventListener( 'click', () => showOverlay( overlay.hidden ) );
	menu.addEventListener( 'pointerdown', ( event ) => {

		if ( event.target === menu ) showMenu( false );

	} );

	let downX = 0, downY = 0, moved = false;
	canvas.addEventListener( 'pointermove', ( event ) => {

		const rect = canvas.getBoundingClientRect();
		if ( ! rect.width || ! rect.height ) return;
		engine.setPointerNdc( ( ( event.clientX - rect.left ) / rect.width ) * 2 - 1,
			1 - ( ( event.clientY - rect.top ) / rect.height ) * 2 );
		if ( Math.hypot( event.clientX - downX, event.clientY - downY ) > 6 ) moved = true;

	} );
	canvas.addEventListener( 'pointerdown', ( event ) => {

		downX = event.clientX; downY = event.clientY; moved = false;
		engine.setPointerDragging?.( true );

	} );
	window.addEventListener( 'pointerup', () => engine.setPointerDragging?.( false ) );
	window.addEventListener( 'pointercancel', () => engine.setPointerDragging?.( false ) );
	canvas.addEventListener( 'pointerup', ( event ) => {

		if ( event.button === 0 && ! moved && menu.hidden ) engine.fireAtPointer();

	} );
	const cameraOrder = [ 'overview', 'core', 'floor', 'louvers', 'monoliths' ];
	window.addEventListener( 'keydown', ( event ) => {

		const tag = event.target?.tagName;
		if ( tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' ) return;
		const key = event.key.toLowerCase();
		if ( key === 'h' ) showMenu( menu.hidden );
		else if ( key === 'escape' ) showMenu( false );
		else if ( key === 't' ) showOverlay( overlay.hidden );
		else if ( key >= '1' && key <= '5' ) activateCamera( cameraOrder[ Number( key ) - 1 ] );
		else if ( event.code === 'Space' ) {

			event.preventDefault();
			engine.triggerMagneticPulse();

		} else if ( key === 'f' && menu.hidden ) engine.fireAtPointer();
		else if ( key === 'r' ) engine.resetKineticCells();

	} );

	applyPreset( 'high' );
	showMenu( false );
	showOverlay( false );
	let timer = 0;
	const updatePerformance = () => {

		const telemetry = engine.getTelemetry();
		const outputFps = Number( telemetry.outputFps || telemetry.fps || 0 );
		const renderFps = Number( telemetry.renderFps || telemetry.fps || 0 );
		const fgRequested = telemetry.frameGenMode && telemetry.frameGenMode !== 'off';
		const fgEvaluated = telemetry.fsr3FgEvaluated === true || telemetry.dlssgEvaluated === true;
		$('perf-output').textContent = outputFps > 0 ? `${outputFps.toFixed( 1 )} FPS` : '-- FPS';
		$('perf-render').textContent = `Base ${renderFps > 0 ? renderFps.toFixed( 1 ) : '--'} FPS`;
		$('perf-fg').hidden = ! fgRequested;
		$('perf-fg').textContent = fgEvaluated
			? ( telemetry.frameGenMode === 'dlssg' ? 'DLSS FG' : 'FG 2x' )
			: 'FG INACTIVE';
		$('perf-fg').classList.toggle( 'ok', fgEvaluated );
		$('perf-fg').classList.toggle( 'warning', fgRequested && ! fgEvaluated );
		$('perf-mode').textContent = ( telemetry.frameGenMode || 'off' ).toUpperCase();
		$('perf-time').textContent = `${Number( telemetry.cpuMs || 0 ).toFixed( 1 )} / ` +
			`${telemetry.gpuMs > 0 ? Number( telemetry.gpuMs ).toFixed( 1 ) : '--'} ms`;
		$('perf-resolution').textContent = telemetry.resolutionText || '-- → --';
		$('perf-hardware').textContent = telemetry.adapterName || '--';
		const evaluated = [];
		if ( telemetry.dlssEvaluated ) evaluated.push( 'DLSS SR' );
		if ( telemetry.fsr3Evaluated ) evaluated.push( 'FSR SR' );
		if ( telemetry.fsr3FgEvaluated ) evaluated.push( 'FSR FG' );
		if ( telemetry.dlssgEvaluated ) evaluated.push( 'DLSS FG' );
		if ( telemetry.reflexEvaluated ) evaluated.push( 'Reflex' );
		$('perf-eval').textContent = evaluated.length ? evaluated.join( ' · ' ) : 'None';
		$('perf-pipeline').textContent = `${telemetry.upscalerText || 'Native'} · ${telemetry.giText || 'Raster'}`;

	};
	timer = window.setInterval( updatePerformance, 200 );
	updatePerformance();
	const disposeEngine = () => {

		clearInterval( timer );
		engine.dispose();

	};
	window.addEventListener( 'beforeunload', disposeEngine, { once: true } );
	window.addEventListener( 'pagehide', disposeEngine, { once: true } );

}

bootstrap();
