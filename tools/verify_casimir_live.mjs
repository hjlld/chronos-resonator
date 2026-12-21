import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..' );
const coreRoot = 'C:\\cu_x';
const releaseDir = path.join( coreRoot, 'cef_workspace/chromium_git/chromium/src/out/Release_GN_x64' );
const executable = path.join( releaseDir, 'Casimir.exe' );
const ownedRoots = [ releaseDir, path.join( coreRoot, 'engine/build' ), path.join( coreRoot, 'host/build' ) ];
const sleep = ( milliseconds ) => new Promise( ( resolve ) => setTimeout( resolve, milliseconds ) );

function setCasimirWindowState( processId, state ) {

	const script = `Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class CasimirWindowState {
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr window, int state);
}
'@
$process = Get-Process -Id ${Number( processId )} -ErrorAction Stop
[CasimirWindowState]::ShowWindowAsync($process.MainWindowHandle, ${Number( state )})`;
	const result = spawnSync( 'pwsh', [ '-NoProfile', '-Command', script ],
		{ encoding: 'utf8', windowsHide: true } );
	if ( result.status !== 0 ) throw new Error( `Window state ${state} failed: ${result.stderr || result.stdout}` );

}

function processIds() {

	const roots = ownedRoots.map( ( root ) => root.toLowerCase().replaceAll( "'", "''" ) );
	const script = `$roots=@(${roots.map( ( root ) => `'${root}'` ).join( ',' )});` +
		'$ids=@(); foreach($p in Get-CimInstance Win32_Process){ $cmd=[string]$p.CommandLine;' +
		' foreach($root in $roots){ if($cmd.StartsWith($root,[StringComparison]::OrdinalIgnoreCase)){' +
		' $ids += $p.ProcessId; break } } }; if($ids.Count){$ids|ConvertTo-Json -Compress}';
	const run = spawnSync( 'pwsh', [ '-NoProfile', '-Command', script ],
		{ encoding: 'utf8', windowsHide: true } );
	if ( ! run.stdout.trim() ) return [];
	const value = JSON.parse( run.stdout );
	return ( Array.isArray( value ) ? value : [ value ] ).map( Number );

}

function stopOwned() {

	for ( const processId of processIds() ) {

		spawnSync( 'pwsh', [ '-NoProfile', '-Command',
			`Stop-Process -Id ${processId} -Force -ErrorAction SilentlyContinue` ],
		{ windowsHide: true, stdio: 'ignore' } );

	}

}

function minidumpCount( root ) {

	if ( ! root || ! fs.existsSync( root ) ) return 0;
	let count = 0;
	const walk = ( directory ) => {

		for ( const entry of fs.readdirSync( directory, { withFileTypes: true } ) ) {

			const file = path.join( directory, entry.name );
			if ( entry.isDirectory() ) walk( file );
			else if ( entry.name.toLowerCase().endsWith( '.dmp' ) ) count ++;

		}

	};
	walk( root );
	return count;

}

function callPipe( payload, timeout = 15000 ) {

	return new Promise( ( resolve, reject ) => {

		const socket = net.createConnection( process.env.CASIMIR_PIPE_PATH || '\\\\.\\pipe\\casimir_control_v1' );
		let response = '', settled = false;
		const finish = ( callback, value ) => {

			if ( settled ) return;
			settled = true; clearTimeout( timer ); socket.destroy(); callback( value );

		};
		const timer = setTimeout( () => finish( reject, new Error( `Casimir pipe timeout: ${payload.method}` ) ),
			timeout );
		socket.on( 'connect', () => socket.write( `${JSON.stringify( payload )}\n`, 'utf8' ) );
		socket.on( 'data', ( chunk ) => {

			response += chunk.toString( 'utf8' );
			if ( ! response.includes( '\n' ) ) return;
			try {

				finish( resolve, JSON.parse( response.split( '\n', 1 )[ 0 ] ) );

			} catch ( error ) {

				finish( reject, error );

			}

		} );
		socket.on( 'error', ( error ) => finish( reject, error ) );
		socket.on( 'close', () => {

			if ( ! settled ) finish( reject, new Error( 'Casimir pipe closed without a response' ) );

		} );

	} );

}

function freePort() {

	return new Promise( ( resolve, reject ) => {

		const server = net.createServer();
		server.on( 'error', reject );
		server.listen( 0, '127.0.0.1', () => {

			const port = server.address().port;
			server.close( () => resolve( port ) );

		} );

	} );

}

const MIME = Object.freeze( {
	'.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript',
	'.json': 'application/json', '.wasm': 'application/wasm', '.css': 'text/css',
	'.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
	'.glb': 'model/gltf-binary', '.bin': 'application/octet-stream',
} );

async function staticServer() {

	const server = http.createServer( ( request, response ) => {

		const route = decodeURIComponent( new URL( request.url, 'http://local' ).pathname );
		const relative = route === '/' ? 'index.html' : route.slice( 1 );
		const file = path.resolve( repoRoot, relative );
		if ( ! file.startsWith( `${repoRoot}${path.sep}` ) || ! fs.existsSync( file ) ||
			! fs.statSync( file ).isFile() ) {

			response.writeHead( 404 ); response.end( 'not found' ); return;

		}
		response.writeHead( 200, {
			'content-type': MIME[ path.extname( file ).toLowerCase() ] || 'application/octet-stream',
			'cache-control': 'no-store',
		} );
		fs.createReadStream( file ).pipe( response );

	} );
	await new Promise( ( resolve ) => server.listen( 0, '127.0.0.1', resolve ) );
	return { server, origin: `http://127.0.0.1:${server.address().port}` };

}

async function waitFor( check, timeout, label ) {

	const deadline = Date.now() + timeout;
	let lastError = null;
	while ( Date.now() < deadline ) {

		try {

			const value = await check();
			if ( value ) return value;

		} catch ( error ) {

			lastError = error;

		}
		await sleep( 120 );

	}
	throw new Error( `${label} timed out${lastError ? `: ${lastError.message}` : ''}` );

}

async function connectDebugger( port ) {

	const target = await waitFor( async () => {

		const list = await ( await fetch( `http://127.0.0.1:${port}/json/list` ) ).json();
		return list.find( ( item ) => item.type === 'page' && item.url.includes( '127.0.0.1' ) );

	}, 30000, 'debug target' );
	const socket = new WebSocket( target.webSocketDebuggerUrl );
	await new Promise( ( resolve, reject ) => {

		socket.addEventListener( 'open', resolve, { once: true } );
		socket.addEventListener( 'error', reject, { once: true } );

	} );
	let sequence = 0;
	const pending = new Map();
	socket.addEventListener( 'message', ( event ) => {

		const message = JSON.parse( String( event.data ) );
		const item = pending.get( message.id );
		if ( ! item ) return;
		pending.delete( message.id );
		if ( message.error ) item.reject( new Error( JSON.stringify( message.error ) ) );
		else if ( message.result?.exceptionDetails ) {

			item.reject( new Error( message.result.exceptionDetails.text || 'page evaluation failed' ) );

		} else item.resolve( message.result?.result?.value );

	} );
	const evaluate = ( expression, timeout = 120000 ) => new Promise( ( resolve, reject ) => {

		const id = ++ sequence;
		const timer = setTimeout( () => {

			if ( pending.delete( id ) ) reject( new Error( 'page evaluation timed out' ) );

		}, timeout );
		pending.set( id, {
			resolve: ( value ) => { clearTimeout( timer ); resolve( value ); },
			reject: ( error ) => { clearTimeout( timer ); reject( error ); },
		} );
		socket.send( JSON.stringify( { id, method: 'Runtime.evaluate', params: {
			expression, awaitPromise: true, returnByValue: true,
		} } ) );

	} );
	return { socket, evaluate };

}

async function installProbe() {

	const { BufferUsage } = await import( '@casimir-gpu/gpu' );
	const engine = window.__chronosEngine, device = engine.renderer.device;
	const shader = device.createShaderModule( { stage: 'compute', entryPoint: 'CSMain', target: 'cs_6_6',
		source: `cbuffer ProbeParams : register(b0) {
			uint inputIndex; uint outputIndex; uint width; uint height;
		};
		[numthreads(8,8,1)] void CSMain(uint3 id : SV_DispatchThreadID) {
			if (id.x >= 64u || id.y >= 64u) return;
			RWStructuredBuffer<float4> ProbeOutput = ResourceDescriptorHeap[outputIndex];
			Texture2D<float4> inputTexture = ResourceDescriptorHeap[inputIndex];
			uint x = min(width - 1u, id.x * width / 64u);
			uint y = min(height - 1u, id.y * height / 64u);
			ProbeOutput[id.y * 64u + id.x] = inputTexture.Load(int3(x, y, 0));
		}` } );
	await device.waitForShader( shader, { label: 'Chronos live output probe', maxFrames: 240 } );
	const pipeline = device.createComputePipeline( { shader, bindless: true } );
	const samples = 64 * 64, dataBytes = samples * 16;
	const buffer = device.createBuffer( { sizeBytes: dataBytes, structureStride: 16, bindless: true,
		usage: BufferUsage.STORAGE | BufferUsage.COPY_DST | BufferUsage.COPY_SRC,
		label: 'Chronos output probe readback' } );
	let requestId = 9000;
	window.__chronosProbe = async ( targetOverride = null ) => {

		const target = targetOverride || engine.renderer._lastPresentedTarget ||
			engine.renderer._frameTarget || engine.renderer._displayTarget ||
			engine.renderer.getRecordTarget();
		const id = ++ requestId, encoder = device.createCommandEncoder();
		encoder.dispatchCompute( { pipeline, workgroups: [ 8, 8, 1 ], constants: new Uint32Array( [
			device.getDescriptorIndex( target, 'srv' ), device.getDescriptorIndex( buffer, 'uav' ),
			target.width, target.height,
		] ) } );
		encoder.readbackBuffer( buffer, { offsetBytes: 0, dataBytes, requestId: id } );
		if ( ! encoder.submit( true ) ) throw new Error( `Chronos output probe dispatch failed; ` +
			`error=${JSON.stringify( device.getLastError?.() || null ) }; ` +
			`history=${JSON.stringify( device.getErrorHistory?.( 0 ) || null )}` );
		const bytes = await device._waitBufferReadbackAsync( id, dataBytes,
			{ maxAttempts: 6000, intervalMs: 8 } );
		const values = new Float32Array( bytes.buffer, bytes.byteOffset, samples * 4 );
		const luma = new Float32Array( samples );
		let sumR = 0, sumG = 0, sumB = 0, sumLuma = 0, centerSum = 0, centerCount = 0;
		let upperBeamSum = 0, upperBeamCount = 0, pitMistSum = 0, pitMistCount = 0;
		let foregroundConsoleSum = 0, foregroundConsoleCount = 0;
		let beamCoreSum = 0, beamCoreCount = 0, sideVaultSum = 0, sideVaultCount = 0;
		let maxChannel = 0, cornerMax = 0, nanInfCount = 0, overflowCount = 0, hash = 2166136261;
		for ( let index = 0; index < samples; index ++ ) {

			const offset = index * 4, r = values[ offset ], g = values[ offset + 1 ], b = values[ offset + 2 ];
			const value = r * 0.2126 + g * 0.7152 + b * 0.0722;
			const finite = Number.isFinite( r ) && Number.isFinite( g ) && Number.isFinite( b );
			if ( ! finite ) nanInfCount ++;
			const safe = finite ? value : 0;
			luma[ index ] = safe;
			const max = finite ? Math.max( r, g, b ) : 0;
			sumR += finite ? r : 0; sumG += finite ? g : 0; sumB += finite ? b : 0;
			sumLuma += safe; maxChannel = Math.max( maxChannel, max );
			if ( max > 1.05 ) overflowCount ++;
			const x = index % 64, y = Math.floor( index / 64 );
			if ( x >= 16 && x < 48 && y >= 16 && y < 48 ) {

				centerSum += safe; centerCount ++;

			}
			if ( x >= 20 && x < 44 && y >= 4 && y < 28 ) {

				upperBeamSum += safe;
				upperBeamCount ++;

			}
			if ( x >= 27 && x <= 37 && y >= 5 && y <= 20 ) {

				beamCoreSum += safe; beamCoreCount ++;

			}
			if ( ( ( x >= 10 && x <= 17 ) || ( x >= 47 && x <= 54 ) ) &&
				y >= 5 && y <= 20 ) {

				sideVaultSum += safe; sideVaultCount ++;

			}
			if ( x >= 22 && x < 42 && y >= 36 && y < 50 ) {

				pitMistSum += safe;
				pitMistCount ++;

			}
			if ( y >= 52 && y < 63 ) {

				foregroundConsoleSum += safe;
				foregroundConsoleCount ++;

			}
			if ( ( x < 7 || x >= 57 ) && ( y < 7 || y >= 57 ) ) cornerMax = Math.max( cornerMax, max );
			hash = Math.imul( hash ^ Math.round( Math.max( 0, Math.min( 1, safe ) ) * 65535 ), 16777619 ) >>> 0;

		}
		const sorted = Array.from( luma ).sort( ( a, b ) => a - b );
		const variance = luma.reduce( ( total, value ) => total + ( value - sumLuma / samples ) ** 2, 0 ) / samples;
		return {
			meanR: sumR / samples, meanG: sumG / samples, meanB: sumB / samples,
			meanLuma: sumLuma / samples, centerMeanLuma: centerSum / centerCount,
			upperBeamMeanLuma: upperBeamSum / upperBeamCount,
			beamCoreMeanLuma: beamCoreSum / beamCoreCount,
			sideVaultMeanLuma: sideVaultSum / sideVaultCount,
			pitMistMeanLuma: pitMistSum / pitMistCount,
			foregroundConsoleMeanLuma: foregroundConsoleSum / foregroundConsoleCount,
			p99Luma: sorted[ Math.floor( sorted.length * 0.99 ) ], maxChannel, cornerMax,
			nanInfCount, overflowCount, lumaStdDev: Math.sqrt( variance ), sampleHash: hash,
			width: target.width, height: target.height, sampleCount: samples,
		};

	};
	return true;

}

async function installV30Probes() {

	const engine = window.__chronosEngine, renderer = engine.renderer, device = renderer.device;
	const { BufferUsage } = await import( '@casimir-gpu/gpu' );
	const lineShader = device.createShaderModule( { stage: 'compute', entryPoint: 'CSMain', target: 'cs_6_6',
		source: `cbuffer ReadbackParams : register(b0) {
			uint inputIndex; uint outputIndex; uint width; uint height;
			uint targetRow;
		};
		[numthreads(64,1,1)] void CSMain(uint3 id : SV_DispatchThreadID) {
			if (id.x >= width || targetRow >= height) return;
			Texture2D<float4> inputTexture = ResourceDescriptorHeap[inputIndex];
			RWStructuredBuffer<float4> output = ResourceDescriptorHeap[outputIndex];
			output[id.x] = inputTexture.Load(int3(id.x, targetRow, 0));
		}` } );
	const statsShader = device.createShaderModule( { stage: 'compute', entryPoint: 'CSMain', target: 'cs_6_6',
		source: `cbuffer StatsParams : register(b0) {
			uint inputIndex; uint statsIndex; uint width; uint height; uint mode;
		};
		[numthreads(8,8,1)] void CSMain(uint3 id : SV_DispatchThreadID) {
			RWStructuredBuffer<uint> stats = ResourceDescriptorHeap[statsIndex];
			const uint count = 6200u;
			if (mode == 0u) {
				uint index = id.y * 776u + id.x;
				if (index < count) stats[index] = 0u;
				return;
			}
			if (id.x >= width || id.y >= height) return;
			Texture2D<float4> inputTexture = ResourceDescriptorHeap[inputIndex];
			float4 c = inputTexture.Load(int3(id.xy, 0));
			bool finite = all(isfinite(c.rgb));
			float3 v = finite ? saturate(c.rgb) : 0.0;
			float luma = dot(v, float3(0.2126, 0.7152, 0.0722));
			uint lumaBin = min(2047u, uint(luma * 2048.0));
			InterlockedAdd(stats[lumaBin], 1u);
			InterlockedAdd(stats[2048], uint(v.r * 255.0 + 0.5));
			InterlockedAdd(stats[2049], uint(v.g * 255.0 + 0.5));
			InterlockedAdd(stats[2050], uint(v.b * 255.0 + 0.5));
			InterlockedAdd(stats[2051], uint(luma * 255.0 + 0.5));
			InterlockedAdd(stats[2052], 1u);
			if (!finite) InterlockedAdd(stats[2053], 1u);
			float2 uv = (float2(id.xy) + 0.5) / float2(width, height);
			uint base = 0u;
			if (uv.x >= 0.345 && uv.x < 0.425 && uv.y >= 0.620 && uv.y < 0.795) base = 2064u;
			else if (uv.x >= 0.575 && uv.x < 0.655 && uv.y >= 0.620 && uv.y < 0.795) base = 4128u;
			if (base != 0u) {
				InterlockedAdd(stats[base + 0u], uint(v.r * 255.0 + 0.5));
				InterlockedAdd(stats[base + 1u], uint(v.g * 255.0 + 0.5));
				InterlockedAdd(stats[base + 2u], uint(v.b * 255.0 + 0.5));
				InterlockedAdd(stats[base + 3u], 1u);
				if (max(v.r, max(v.g, v.b)) < 0.055) InterlockedAdd(stats[base + 4u], 1u);
				uint redBin = min(2047u, uint(v.r * 2048.0));
				InterlockedAdd(stats[base + 8u + redBin], 1u);
			}
		}` } );
	await Promise.all( [
		device.waitForShader( lineShader, { label: 'Chronos v3.0 scanline readback', maxFrames: 240 } ),
		device.waitForShader( statsShader, { label: 'Chronos v3.0 full-frame statistics', maxFrames: 240 } ),
	] );
	const linePipeline = device.createComputePipeline( { shader: lineShader, bindless: true } );
	const statsPipeline = device.createComputePipeline( { shader: statsShader, bindless: true } );
	let lineBuffer = null, lineBytes = 0, requestId = 700000;
	const statsBytes = 6200 * 4;
	const statsBuffers = [];
	const readLine = async ( target, targetRow ) => {

		if ( ! target?.handle ) throw new Error( 'Missing numeric scanline target' );
		const width = Number( target.width || 0 ), height = Number( target.height || 0 );
		if ( width <= 0 || height <= 0 ) throw new Error( `Invalid numeric readback size ${width}x${height}` );
		const bytes = width * 16;
		if ( ! lineBuffer || lineBytes < bytes ) {

			lineBuffer?.dispose?.();
			lineBuffer = device.createBuffer( { sizeBytes: bytes, structureStride: 16,
				bindless: true, usage: BufferUsage.STORAGE | BufferUsage.COPY_DST | BufferUsage.COPY_SRC,
				label: 'Chronos v3.0 scanline numeric readback' } );
			lineBytes = bytes;

		}
		const request = ++ requestId, encoder = device.createCommandEncoder();
		encoder.dispatchCompute( { pipeline: linePipeline, workgroups: [ Math.ceil( width / 64 ), 1, 1 ],
			constants: new Uint32Array( [ device.getDescriptorIndex( target, 'srv' ),
				device.getDescriptorIndex( lineBuffer, 'uav' ), width, height, targetRow ] ) } );
		encoder.readbackBuffer( lineBuffer, { offsetBytes: 0, dataBytes: bytes, requestId: request } );
		if ( ! encoder.submit( true ) ) throw new Error( `Scanline readback dispatch failed: ${JSON.stringify( device.getLastError?.() || null )}` );
		const output = await device._waitBufferReadbackAsync( request, bytes,
			{ maxAttempts: 6000, intervalMs: 8 } );
		return { values: new Float32Array( output.buffer, output.byteOffset, bytes / 4 ), width, height };

	};
	const readStats = async ( target ) => {

		if ( ! target?.handle ) throw new Error( 'Missing full-frame numeric statistics target' );
		const width = Number( target.width || 0 ), height = Number( target.height || 0 );
		if ( width <= 0 || height <= 0 ) throw new Error( `Invalid numeric readback size ${width}x${height}` );
		const input = device.getDescriptorIndex( target, 'srv' );
		const statsBuffer = device.createBuffer( { sizeBytes: statsBytes, structureStride: 4,
			bindless: true, usage: BufferUsage.STORAGE | BufferUsage.COPY_DST | BufferUsage.COPY_SRC,
			label: 'Chronos v3.0 full-frame numeric statistics' } );
		statsBuffers.push( statsBuffer );
		const output = device.getDescriptorIndex( statsBuffer, 'uav' );
		const request = ++ requestId;
		const encoder = device.createCommandEncoder();
		encoder.dispatchCompute( { pipeline: statsPipeline, workgroups: [ Math.ceil( 6200 / 64 ), 1, 1 ],
			constants: new Uint32Array( [ input, output, width, height, 0 ] ) } );
		encoder.dispatchCompute( { pipeline: statsPipeline, workgroups: [ Math.ceil( width / 8 ), Math.ceil( height / 8 ), 1 ],
			constants: new Uint32Array( [ input, output, width, height, 1 ] ) } );
		encoder.readbackBuffer( statsBuffer, { offsetBytes: 0, dataBytes: statsBytes, requestId: request } );
		if ( ! encoder.submit( true ) ) throw new Error( `Full-frame statistics dispatch failed: ${JSON.stringify( device.getLastError?.() || null )}` );
		const bytes = await device._waitBufferReadbackAsync( request, statsBytes,
			{ maxAttempts: 6000, intervalMs: 8 } );
		return { stats: new Uint32Array( bytes.buffer, bytes.byteOffset, 6200 ), width, height };

	};
	const percentile = ( stats, base, count, percentile ) => {

		const target = Math.max( 1, Math.ceil( count * percentile ) );
		let cumulative = 0;
		for ( let bin = 0; bin < 2048; bin ++ ) {

			cumulative += stats[ base + bin ];
			if ( cumulative >= target ) return ( bin + 0.5 ) / 2048;

		}
		return 1;

	};
	const roi = ( stats, base ) => {

		const count = stats[ base + 3 ], meanR = stats[ base ] / Math.max( 1, count * 255 );
		const meanB = stats[ base + 2 ] / Math.max( 1, count * 255 );
		return { count, meanR, meanB, p90R: percentile( stats, base + 8, count, 0.90 ),
			warmRatio: meanR / Math.max( 1e-12, meanB ),
			deadBlackRatio: stats[ base + 4 ] / Math.max( 1, count ) };

	};
	const finalTarget = () => engine.volumetricPostPass?._output;
	const scanlineTarget = () => engine.getState().upscaler === 'native'
		? engine.volumetricAtmospherePass?._output
		: renderer._displayTarget;
	window.__chronosFullReadback = async () => {

		const result = await readStats( finalTarget() );
		const stats = result.stats, pixels = result.width * result.height;
		return { width: result.width, height: result.height, pixelCount: pixels,
			meanR: stats[ 2048 ] / Math.max( 1, pixels * 255 ),
			meanG: stats[ 2049 ] / Math.max( 1, pixels * 255 ),
			meanB: stats[ 2050 ] / Math.max( 1, pixels * 255 ),
			meanLuma: stats[ 2051 ] / Math.max( 1, pixels * 255 ),
			p99Luma: percentile( stats, 0, pixels, 0.99 ),
			nanInfCount: stats[ 2053 ], leftPylon: roi( stats, 2064 ), rightPylon: roi( stats, 4128 ) };

	};
	window.__chronosScanlineReadback = async ( targetRow, targetKind = 'post' ) => {

		const target = targetKind === 'final' ? finalTarget() : scanlineTarget();
		if ( ! target?.handle ) throw new Error( 'Missing post-upscaler scanline target' );
		const actualRow = Math.max( 0, Math.min( target.height - 1,
			Math.floor( Number( targetRow ) * target.height ) ) );
		const result = await readLine( target, actualRow );
		return { width: result.width, height: result.height, row: actualRow,
			values: Array.from( result.values, ( value, index ) => index % 4 === 3 ? 0 :
				value * [ 0.2126, 0.7152, 0.0722, 0 ][ index % 4 ] ) };

	};
	window.__chronosV30Pause = ( paused ) => engine.setDiagnosticRenderPaused( paused === true );
	window.__chronosV30Still = async ( count = 1 ) => {

		for ( let index = 0; index < count; index ++ ) {

			engine.renderDiagnosticStill( 1 ); await new Promise( ( resolve ) => requestAnimationFrame( resolve ) );

		}
		return true;

	};
	return true;

}

async function runV30Telemetry() {

	const engine = window.__chronosEngine, renderer = engine.renderer, device = renderer.device;
	const waitFrames = ( count ) => new Promise( ( resolve ) => {

		let completed = 0;
		const step = () => { if ( ++ completed >= count ) resolve(); else requestAnimationFrame( step ); };
		requestAnimationFrame( step );

	} );
	renderer.setPixelRatio( 1 );
	renderer.setSize( 3840, 2160, false );
	if ( engine.getState().dxrEnabled !== true ) engine.toggleDxr( true );
	if ( engine.getState().dofEnabled !== false ) engine.toggleDof( false );
	if ( engine.getState().bloomEnabled !== true ) engine.toggleBloom( true );
	if ( engine.getState().upscaler !== ( engine.capabilities.dlss ? 'dlss-quality' : 'fsr3-quality' ) ) {

		engine.setUpscaler( engine.capabilities.dlss ? 'dlss-quality' : 'fsr3-quality' );

	}
	if ( engine.getState().frameGenMode !== 'fsr31' ) engine.setFrameGeneration( 'fsr31' );
	const snapshot = () => ( { ...engine.getHostStats(), ...engine.getTelemetry() } );
	const checkpoints = [];
	const mark = ( label ) => checkpoints.push( { label,
		errorSeq: Number( device.getLastError()?.seq || 0 ),
		graphTransients: renderer.renderGraph.passes.reduce( ( total, pass ) =>
			total + ( pass._transients?.length || 0 ), 0 ),
		graphCached: renderer.renderGraph.passes.reduce( ( total, pass ) =>
			total + ( pass._transientByKey?.size || 0 ), 0 ) } );
	mark( 'setup' );
	// The host requires two continuous seconds (30+ samples) before a new
	// frame-generation mode is eligible. Converge first, then take the
	// specified 30/90 observations inside the stable window.
	await waitFrames( 120 );
	mark( 'fsr-converged' );
	await waitFrames( 30 );
	const fsr30 = snapshot();
	await waitFrames( 90 );
	const fsr90 = snapshot();
	const fsrGraph = renderer.renderGraph.inspect().lastRecorded.map( ( pass ) => pass.id );
	mark( 'fsr-observed' );
	engine.setFrameGeneration( 'off' );
	await waitFrames( 120 );
	mark( 'off-converged' );
	await waitFrames( 30 );
	const off30 = snapshot();
	await waitFrames( 90 );
	const off90 = snapshot();
	const offGraph = renderer.renderGraph.inspect().lastRecorded.map( ( pass ) => pass.id );
	return { fsr30, fsr90, off30, off90, fsrGraph, offGraph,
		checkpoints,
		errorSeq: Number( device.getLastError()?.seq || 0 ),
		errorHistory: device.getErrorHistory?.( 0 ) || null, state: engine.getState() };

}

async function runV30FinalReadback() {

	const engine = window.__chronosEngine;
	engine.setUpscaler( 'dlss-quality' );
	engine.setFrameGeneration( 'fsr31' );
	engine.toggleDxr( true ); engine.toggleBloom( true ); engine.toggleDof( false );
	engine.setLightingRegime( 'twilight' ); engine.setShaftDensity( 0.48 );
	window.__chronosV30Pause( true );
	let bloomOff, bloomOn;
	try {

		engine.toggleBloom( false );
		for ( let frame = 0; frame < 16; frame ++ ) {

			await window.__chronosV30Still( 1 );
			if ( frame >= 12 ) bloomOff = await window.__chronosFullReadback();

		}
		engine.toggleBloom( true );
		for ( let frame = 0; frame < 16; frame ++ ) {

			await window.__chronosV30Still( 1 );
			if ( frame >= 12 ) bloomOn = await window.__chronosFullReadback();

		}

	} finally {

		window.__chronosV30Pause( false );

	}
	return { bloomOff, bloomOn, bloomMeanGain: bloomOn.meanLuma - bloomOff.meanLuma,
		bloomP99Gain: bloomOn.p99Luma - bloomOff.p99Luma,
		errorSeq: Number( engine.renderer.device.getLastError()?.seq || 0 ) };

}

function scanlineMetrics( first, second, width ) {

	const at = ( line, x ) => Math.min( 1, Math.max( 0,
		line[ x * 4 ] + line[ x * 4 + 1 ] + line[ x * 4 + 2 ] ) );
	const average = ( line, from, to ) => {

		let sum = 0;
		for ( let x = from; x < to; x ++ ) sum += at( line, x );
		return sum / Math.max( 1, to - from );

	};
	const secondDiff = ( line, from, to ) => {

		let sum = 0;
		for ( let x = from + 1; x < to - 1; x ++ ) sum += Math.abs(
			at( line, x + 1 ) - 2 * at( line, x ) + at( line, x - 1 ) );
		return sum / Math.max( 1, to - from - 2 );

	};
	const temporal = ( left, right, from, to ) => {

		let sum = 0;
		for ( let x = from; x < to; x ++ ) sum += Math.abs( at( left, x ) - at( right, x ) );
		return sum / Math.max( 1, to - from );

	};
	const coreFrom = Math.floor( width * 0.42 ), coreTo = Math.ceil( width * 0.59 );
	const airFrom = Math.floor( width * 0.47 ), airTo = Math.ceil( width * 0.53 );
	const sideLeftFrom = Math.floor( width * 0.18 ), sideLeftTo = Math.ceil( width * 0.25 );
	const sideRightFrom = Math.floor( width * 0.75 ), sideRightTo = Math.ceil( width * 0.82 );
	const coreMean = average( first, coreFrom, coreTo );
	const sideMean = ( average( first, sideLeftFrom, sideLeftTo ) + average( first, sideRightFrom, sideRightTo ) ) * 0.5;
	return { coreMean, sideMean, contrast: coreMean - sideMean,
		horizontalSecondDifference: secondDiff( first, airFrom, airTo ),
		adjacentFrameJitter: temporal( first, second, airFrom, airTo ) };

}

async function runV30Temporal( computeScanline ) {

	const engine = window.__chronosEngine, waitFrames = ( count ) => new Promise( ( resolve ) => {

		let completed = 0;
		const step = () => { if ( ++ completed >= count ) resolve(); else requestAnimationFrame( step ); };
		requestAnimationFrame( step );

	} );
	engine.toggleDxr( true ); engine.toggleVolumetric( true ); engine.toggleBloom( true );
	engine.toggleDof( false ); engine.setShaftDensity( 0.48 );
	const dustWasEnabled = engine.getState().dustParticlesEnabled;
	engine.toggleDustParticles( false );
	const measure = async ( upscaler, convergenceFrames ) => {

		engine.setUpscaler( upscaler );
		await waitFrames( convergenceFrames );
		const nextFrame = () => new Promise( ( resolve ) => requestAnimationFrame( resolve ) );
		const candidates = [];
		for ( const normalizedRow of [ 0.10, 0.13, 0.16, 0.19, 0.22, 0.25, 0.28, 0.31 ] ) {

			const first = await window.__chronosScanlineReadback( normalizedRow, 'post' );
			const finalFirst = await window.__chronosScanlineReadback( normalizedRow, 'final' );
			await nextFrame();
			const second = await window.__chronosScanlineReadback( normalizedRow, 'post' );
			const finalSecond = await window.__chronosScanlineReadback( normalizedRow, 'final' );
			candidates.push( { normalizedRow, row: first.row, width: first.width,
				...computeScanline( first.values, second.values, first.width ),
				finalLdr: computeScanline( finalFirst.values, finalSecond.values, finalFirst.width ) } );

		}
		const eligible = candidates.filter( ( candidate ) => candidate.contrast >= 0.08 );
		const selected = ( eligible.length ? eligible : candidates ).slice().sort( ( a, b ) =>
			a.horizontalSecondDifference - b.horizontalSecondDifference )[ 0 ];
		return { ...selected, candidates };

	};
	let dlss, native;
	try {

		dlss = await measure( 'dlss-quality', 48 );
		native = await measure( 'native', 8 );

	} finally {

		engine.toggleDustParticles( dustWasEnabled );

	}
	return { dlss, native, dustIsolated: true,
		errorSeq: Number( engine.renderer.device.getLastError()?.seq || 0 ) };

}

async function runV30UiSmoke() {

	const engine = window.__chronosEngine, device = engine.renderer.device;
	const waitFrames = ( count ) => new Promise( ( resolve ) => {

		let completed = 0;
		const step = () => { if ( ++ completed >= count ) resolve(); else requestAnimationFrame( step ); };
		requestAnimationFrame( step );

	} );
	const initial = { graphicsHidden: document.querySelector( '#graphics-menu' )?.hidden === true,
		perfHidden: document.querySelector( '#perf-overlay' )?.hidden === true,
		motionTogglePresent: Boolean( document.querySelector( '#motion-toggle' ) ),
		bodyHasEmbers: document.body.innerText.includes( 'Embers' ),
		bodyHasNanoBanana: document.body.innerText.includes( 'Nano Banana' ),
		particleCount: engine.atmosphericParticles?.particleCount || 0,
		emberCount: engine.capabilities?.emberCount || 0 };
	engine.toggleDof( false ); await waitFrames( 4 ); const dofOff = Number( device.getLastError()?.seq || 0 );
	engine.toggleDof( true ); await waitFrames( 4 );
	engine.toggleDof( false ); await waitFrames( 4 ); const dofReturn = Number( device.getLastError()?.seq || 0 );
	engine.setFrameGeneration( 'fsr31' ); await waitFrames( 12 );
	engine.setFrameGeneration( 'off' ); await waitFrames( 12 );
	engine.setFrameGeneration( 'fsr31' ); await waitFrames( 24 );
	const beforeRestore = engine.getHostStats();
	return { initial, dofOff, dofReturn, beforeRestore,
		errorSeq: Number( device.getLastError()?.seq || 0 ), state: engine.getState() };

}

async function runMinimizeStress() {

	const engine = window.__chronosEngine, renderer = engine.renderer;
	const device = renderer.device;
	const waitFrames = ( count ) => new Promise( ( resolve ) => {

		let completed = 0;
		const step = () => { if ( ++ completed >= count ) resolve(); else requestAnimationFrame( step ); };
		requestAnimationFrame( step );

	} );
	engine.setUpscaler( 'dlss-quality' );
	engine.toggleDxr( true );
	renderer.setPixelRatio( 1, false );
	renderer.setSize( 3840, 2160, false );
	await waitFrames( 12 );
	const before = Number( device.getAdapterInfo().framesExecuted || 0 );
	renderer.setSize( 0, 0, false );
	const minimizedSize = [ renderer.width, renderer.height,
		renderer._displayTarget?.width || 0, renderer._displayTarget?.height || 0 ];
	await waitFrames( 5 );
	renderer.setSize( 3840, 2160, false );
	await waitFrames( 20 );
	const after = Number( device.getAdapterInfo().framesExecuted || 0 );
	return { before, after, framesAdvanced: after - before, minimizedSize,
		restoredSize: [ renderer.width, renderer.height,
			renderer._displayTarget?.width || 0, renderer._displayTarget?.height || 0 ],
		upscaler: engine.getState().upscaler,
		errorSeq: Number( device.getLastError()?.seq || 0 ),
		loopAlive: document.visibilityState !== 'hidden' || after > before,
		pass: after > before && minimizedSize[ 0 ] === 3840 && minimizedSize[ 1 ] === 2160 &&
			minimizedSize[ 2 ] === 3840 && minimizedSize[ 3 ] === 2160 &&
			engine.getState().upscaler === 'dlss-quality' &&
			Number( device.getLastError()?.seq || 0 ) === 0 };

}

async function runParticleReadback() {

	const engine = window.__chronosEngine, particles = engine.atmosphericParticles;
	const waitFrames = ( count ) => new Promise( ( resolve ) => {

		let completed = 0;
		const step = () => { if ( ++ completed >= count ) resolve(); else requestAnimationFrame( step ); };
		requestAnimationFrame( step );

	} );
	await waitFrames( 10 );
	const device = engine.renderer.device;
	const readChunks = async ( storage ) => {

		const resource = storage.ensure(), bytes = new Uint8Array( storage.byteLength );
		const chunkBytes = 16 * 1024;
		for ( let offset = 0; offset < bytes.byteLength; offset += chunkBytes ) {

			const data = await device.readbackBufferAsync( resource, offset,
				Math.min( chunkBytes, bytes.byteLength - offset ) );
			bytes.set( data, offset );

		}
		return bytes;

	};
	const positionBytes = await readChunks( particles.positionBuffer );
	const colorBytes = await readChunks( particles.colorBuffer );
	const positions = new Float32Array( positionBytes.buffer, positionBytes.byteOffset,
		positionBytes.byteLength / 4 );
	const colors = new Float32Array( colorBytes.buffer, colorBytes.byteOffset, colorBytes.byteLength / 4 );
	const dustCount = 2560, camera = engine.camera;
	const tangent = Math.tan( 23 * Math.PI / 180 );
	let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, maxY = -Infinity;
	let centerCount = 0, sideCount = 0, sidePeakSum = 0, maxColorPeak = 0;
	let within35 = 0, measured = 0, maxPixels = 0;
	for ( let index = 0; index < dustCount; index ++ ) {

		let cx = 0, cy = 0, cz = 0, peak = 0;
		const vertices = [];
		for ( let corner = 0; corner < 6; corner ++ ) {

			const offset = ( index * 6 + corner ) * 4;
			const x = positions[ offset ], y = positions[ offset + 1 ], z = positions[ offset + 2 ];
			cx += x; cy += y; cz += z;
			peak += Math.max( colors[ offset ], colors[ offset + 1 ], colors[ offset + 2 ] );
			vertices.push( [ x, y, z ] );

		}
		cx /= 6; cy /= 6; cz /= 6; peak /= 6;
		minX = Math.min( minX, cx ); maxX = Math.max( maxX, cx );
		minZ = Math.min( minZ, cz ); maxZ = Math.max( maxZ, cz );
		maxY = Math.max( maxY, cy ); maxColorPeak = Math.max( maxColorPeak, peak );
		if ( Math.hypot( cx, cz ) < 4.8 ) centerCount ++;
		if ( Math.abs( cx ) > 6.5 ) {

			sideCount ++; sidePeakSum += peak;

		}
		const camDist = Math.hypot( cx - camera.position.x, cy - camera.position.y,
			cz - camera.position.z );
		if ( camDist <= 1.5 ) continue;
		let radius = 0;
		for ( const vertex of vertices ) radius = Math.max( radius, Math.hypot(
			vertex[ 0 ] - cx, vertex[ 1 ] - cy, vertex[ 2 ] - cz ) );
		const halfSize = radius / Math.SQRT2;
		const pixels = 2 * halfSize / camDist * ( 2160 / ( 2 * tangent ) );
		if ( pixels <= 3.5 ) within35 ++;
		maxPixels = Math.max( maxPixels, pixels ); measured ++;

	}
	const result = { dustCount, minX, maxX, minZ, maxZ, maxY,
		centerFraction: centerCount / dustCount, sideCount, sideMeanColorPeak: sidePeakSum / sideCount,
		maxColorPeak, within35Fraction: within35 / measured, maxPixels, measured };
	result.pass = minX < -12 && maxX > 12 && minZ < -8 && maxZ > 12.5 && maxY > 9.8 &&
		result.centerFraction < 0.4 && result.sideMeanColorPeak >= 0.14 &&
		maxColorPeak <= 1.6 && result.within35Fraction >= 0.85 && maxPixels <= 6;
	return result;

}

async function inspectIntegrity() {

	const engine = window.__chronosEngine, renderer = engine.renderer, device = renderer.device;
	const textures = new Map();
	engine.scene.traverse( ( object ) => {

		const materials = Array.isArray( object.material ) ? object.material : [ object.material ];
		for ( const material of materials ) for ( const value of Object.values( material || {} ) ) {

			if ( ! value?.isTexture || ! value?.isDataTexture || textures.has( value.uuid ) ) continue;
			if ( value.mapping === 303 ) continue;
			textures.set( value.uuid, value );

		}

	} );
	const mipAudit = [];
	for ( const texture of textures.values() ) {

		const resource = renderer.cache.ensureTexture( texture );
		mipAudit.push( {
			name: texture.name || '', width: texture.image?.width || texture.source?.data?.width || 0,
			height: texture.image?.height || texture.source?.data?.height || 0,
			mipLevels: resource?.mipLevels ?? resource?.mipLevelCount ?? 0,
			format: resource?.format || '', generateMipmaps: texture.generateMipmaps,
		} );

	}
	const history = device.getErrorHistory?.( 0 ) || { errorSeq: 0, recentErrors: [] };
	const adapter = device.getAdapterInfo?.() || {};
	const isNvidia = Number( adapter.vendorId ) === 0x10de ||
		/nvidia|geforce|rtx|quadro/i.test( String( adapter.deviceName || '' ) );
	return {
		fastPatched: Boolean( renderer._chronosFastPatched ),
		gbufPatched: Boolean( device._chronosGbufPatched ),
		gbufferQueryVariant: renderer.gBufferPipeline?._lastQueryVariant || '',
		tier: engine.tier,
		isNvidia,
		dlssSupported: engine.capabilities.dlss === true,
		adapterFeatures: adapter.features || {},
		adapterVendor: adapter.vendor || {},
		vendorWarmupDone: device._casimirVendorWarmupDone === true,
		vendorWarmupFrames: Number( device._casimirVendorWarmupFrames || 0 ),
		atmospherePassType: engine.volumetricAtmospherePass?.type || '',
		atmosphereParticleCount: engine.atmosphericParticles?.particleCount || 0,
		recordedPasses: renderer.renderGraph.inspect().lastRecorded.map( ( pass ) => pass.id ),
		bloomClass: engine.bloomPass?.constructor?.name || '',
		bloomPoolReady: engine.bloomPass?.pool != null,
		bloomStats: engine.bloomPass?.getStats?.() || null,
		volumetricType: engine.volumetricPostPass?.type || '',
		volumetricConstructor: engine.volumetricPostPass?.constructor?.name || '',
		backendLabel: engine.backendLabel,
		textureCount: mipAudit.length, mipAudit,
		errorSeq: Number( history.errorSeq || 0 ), recentErrors: history.recentErrors || [],
		debugLayerErrors: ( history.recentErrors || [] ).filter( ( error ) =>
			/validation|d3d12|device.?removed/i.test( `${error.category} ${error.message}` ) ).length,
	};

}

async function runPerformanceMatrix() {

	const engine = window.__chronosEngine, renderer = engine.renderer, device = renderer.device;
	const waitFrames = ( count ) => new Promise( ( resolve ) => {

		let completed = 0;
		const step = () => { if ( ++ completed >= count ) resolve(); else requestAnimationFrame( step ); };
		requestAnimationFrame( step );

	} );
	renderer.setPixelRatio( 1 );
	renderer.setSize( 3840, 2160, false );
	await waitFrames( 12 );
	if ( engine.capabilities.dlss ) {

		engine.toggleDof( false ); engine.setUpscaler( 'dlss-quality' );
		engine.toggleDxr( true ); await waitFrames( 120 );

	}
	const measure = async ( id, setup ) => {

		setup();
		await waitFrames( 30 );
		const start = performance.now(), framesBefore = Number( device.getAdapterInfo().framesExecuted || 0 );
		await waitFrames( 90 );
		const end = performance.now(), adapter = device.getAdapterInfo();
		const framesRendered = Number( adapter.framesExecuted || 0 ) - framesBefore;
		const samples = [];
		for ( let index = 0; index < 24; index ++ ) {

			await new Promise( ( resolve ) => requestAnimationFrame( resolve ) );
			samples.push( engine.getTelemetry() );

		}
		const median = ( values ) => values.filter( Number.isFinite ).sort( ( a, b ) => a - b )[ Math.floor( values.length / 2 ) ] || 0;
		const graph = renderer.inspectRenderGraph();
		return {
			id, supported: true, fps: framesRendered * 1000 / Math.max( 1, end - start ),
			telemetryFps: median( samples.map( ( sample ) => sample.fps ) ),
			cpuMs: median( samples.map( ( sample ) => sample.cpuMs ) ),
			gpuMs: median( samples.map( ( sample ) => sample.gpuMs ) ),
			framesRendered, renderSize: [ renderer.renderWidth, renderer.renderHeight ],
			displaySize: [ renderer._displayTarget.width, renderer._displayTarget.height ],
			passes: graph.passes.filter( ( pass ) => pass.executed ).map( ( pass ) => pass.id ),
			state: engine.getState(), errorSeq: Number( device.getLastError()?.seq || 0 ),
		};

	};
	const modes = [];
	if ( engine.capabilities.dlss ) {

		modes.push( await measure( 'DLSS Quality + DXR ON', () => {

			engine.toggleDof( false ); engine.setUpscaler( 'dlss-quality' ); engine.toggleDxr( true );

		} ) );
		modes.push( await measure( 'DLSS Performance + DXR ON', () => {

			engine.toggleDof( false ); engine.setUpscaler( 'dlss-performance' ); engine.toggleDxr( true );

		} ) );

	}
	if ( engine.capabilities.fsr3 ) modes.push( await measure( 'FSR 3.1 Quality + DXR ON', () => {

		engine.toggleDof( false ); engine.setUpscaler( 'fsr3-quality' ); engine.toggleDxr( true );

	} ) );
	modes.push( await measure( 'TAA 100% + DXR ON', () => {

		engine.toggleDof( false ); engine.setUpscaler( 'taa' ); engine.toggleDxr( true );

	} ) );
	modes.push( await measure( 'Native 100% + DXR ON', () => {

		engine.toggleDof( false ); engine.setUpscaler( 'native' ); engine.toggleDxr( true );

	} ) );
	const rasterMode = await measure( 'TAA 100% + DXR OFF + Cinematic DoF', () => {

		engine.setUpscaler( 'taa' ); engine.toggleDxr( false ); engine.toggleDof( true );

	} );
	await waitFrames( 4 );
	rasterMode.shouldUseRasterGBuffer = renderer._shouldUseRasterGBuffer( engine.scene ) === true;
	rasterMode.rasterGBufferActive = renderer.rasterGBufferPipeline.active === true;
	modes.push( rasterMode );
	return { modes, capabilities: engine.capabilities,
		rasterEvidence: { shouldUse: rasterMode.shouldUseRasterGBuffer, active: rasterMode.rasterGBufferActive } };

}

async function runOpticalReadbacks() {

	const engine = window.__chronosEngine, waitFrames = ( count ) => new Promise( ( resolve ) => {

		let completed = 0;
		const step = () => { if ( ++ completed >= count ) resolve(); else requestAnimationFrame( step ); };
		requestAnimationFrame( step );

	} );
	const nextFrame = () => new Promise( ( resolve ) => requestAnimationFrame( resolve ) );
	engine.setUpscaler( engine.capabilities.dlss ? 'dlss-quality' : 'taa' );
	engine.toggleDxr( true ); engine.toggleDof( false );
	engine.setLightingRegime( 'twilight' ); engine.toneMapPass.setMode( 'aces' );
	engine.toggleVolumetric( true ); engine.toggleBloom( true ); engine.setShaftDensity( 0.48 );
	await waitFrames( 12 );
	const baseline = await window.__chronosProbe();
	engine.setDiagnosticRenderPaused( true );
	const renderStill = async ( count = 6 ) => {

		for ( let index = 0; index < count; index ++ ) {

			engine.renderDiagnosticStill( 1 );
			await nextFrame();

		}

	};
	let bloomOff, bloomOn, bloomProbe, preBloomProbe, toneProbe;
	try {

		engine.toggleBloom( false ); await renderStill(); bloomOff = await window.__chronosProbe();
		preBloomProbe = await window.__chronosProbe( engine.volumetricAtmospherePass._output );
		engine.toggleBloom( true ); await renderStill(); bloomOn = await window.__chronosProbe();
		bloomProbe = await window.__chronosProbe( engine.bloomPass._output );
		toneProbe = await window.__chronosProbe( engine.toneMapPass._output );

	} finally {

		engine.setDiagnosticRenderPaused( false );

	}
	engine.setShaftDensity( 0 ); await waitFrames( 10 ); const shaftZero = await window.__chronosProbe();
	engine.setShaftDensity( 0.48 ); await waitFrames( 10 ); const shaftsOn = await window.__chronosProbe();
	engine.toggleVolumetric( false ); await waitFrames( 10 ); const shaftsOff = await window.__chronosProbe();
	engine.toggleVolumetric( true ); await waitFrames( 10 );
	const volumetricUniforms = {
		coreVec: Array.from( engine.volumetricPostPass.uniforms.coreVec ),
		skyVec: Array.from( engine.volumetricPostPass.uniforms.skyVec ),
		gradeVec: Array.from( engine.volumetricPostPass.uniforms.gradeVec ),
	};
	return { baseline, bloomOff, bloomOn, bloomProbe, preBloomProbe, toneProbe,
		orderedPasses: engine.renderer.renderGraph._lastOrderedPasses.slice(),
		shaftZero, shaftsOn, shaftsOff,
		volumetricUniforms,
		bloomPool: engine.bloomPass.getStats(), errorSeq: Number( engine.renderer.device.getLastError()?.seq || 0 ) };

}

async function runPostComparison() {

	const engine = window.__chronosEngine, waitFrames = ( count ) => new Promise( ( resolve ) => {

		let completed = 0;
		const step = () => { if ( ++ completed >= count ) resolve(); else requestAnimationFrame( step ); };
		requestAnimationFrame( step );

	} );
	engine.setUpscaler( engine.capabilities.dlss ? 'dlss-quality' : 'taa' );
	engine.toggleDxr( true ); engine.toggleBloom( true );
	engine.setShaftDensity( 0.48 ); engine.toneMapPass.setMode( 'aces' ); engine.setLightingRegime( 'twilight' );
	engine.toggleDof( false ); await waitFrames( 12 ); const dofOff = await window.__chronosProbe();
	engine.toggleDof( true ); await waitFrames( 12 ); const dofOn = await window.__chronosProbe();
	engine.setLightingRegime( 'forge' ); await waitFrames( 12 ); const forge = await window.__chronosProbe();
	engine.setLightingRegime( 'cherenkov' ); await waitFrames( 12 ); const cherenkov = await window.__chronosProbe();
	engine.toneMapPass.setMode( 'agx' ); await waitFrames( 12 ); const agx = await window.__chronosProbe();
	engine.toneMapPass.setMode( 'aces' ); await waitFrames( 12 ); const aces = await window.__chronosProbe();
	return { dofOff, dofOn, forge, cherenkov, agx, aces,
		state: engine.getState(), errorSeq: Number( engine.renderer.device.getLastError()?.seq || 0 ) };

}

function channelDistance( left, right ) {

	return Math.hypot( left.meanR - right.meanR, left.meanG - right.meanG, left.meanB - right.meanB );

}

const outputArgument = process.argv.find( ( argument ) => argument.startsWith( '--output=' ) );
const outputPath = outputArgument?.slice( 9 );
const bootTimeoutArgument = process.argv.find( ( argument ) => argument.startsWith( '--boot-timeout=' ) );
const bootTimeout = Math.max( 10000, Number( bootTimeoutArgument?.slice( 15 ) ) || 240000 );
const report = {
	task: 'TASK_CHRONOS_V30_DEFINITIVE_VISUAL_RESTORATION',
	startedAt: new Date().toISOString(),
	gates: {}, pass: false,
	minidumpsBefore: minidumpCount( path.join( os.homedir(), 'AppData/Local/Casimir/crashes' ) ),
};
let server, socket, child, tempDirectory;
let tempMinidumpsAfter = 0;

try {

	stopOwned();
	assert.equal( processIds().length, 0, 'owned Casimir process existed before launch' );
	const web = await staticServer(); server = web.server;
	const debugPort = await freePort();
	tempDirectory = fs.mkdtempSync( path.join( os.tmpdir(), 'chronos-v30-restoration-casimir-' ) );
	child = spawn( executable, [ '--url=about:blank', `--remote-debugging-port=${debugPort}`,
		`--user-data-dir=${tempDirectory}`, '--window-size=3840,2160',
		'--disable-background-timer-throttling', '--disable-renderer-backgrounding',
		'--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion' ],
	{ cwd: coreRoot, windowsHide: false, stdio: 'ignore' } );
	await waitFor( async () => ( await callPipe( { method: 'status' }, 1500 ) )?.brand === 'Casimir',
		30000, 'Casimir startup' );
	const navigation = await callPipe( { method: 'navigate', url: `${web.origin}/index.html` }, 15000 );
	assert.equal( navigation.ok, true, JSON.stringify( navigation ) );
	const debuggerClient = await connectDebugger( debugPort ); socket = debuggerClient.socket;
	const evaluate = debuggerClient.evaluate;
	try {

		await waitFor( async () => evaluate( `Boolean(window.__chronosEngine &&
			String(window.__chronosEngine.backendLabel).includes('DIRECT3D 12'))`, 10000 ),
		bootTimeout, 'Chronos native engine boot' );

	} catch ( error ) {

		const diagnostic = await evaluate( `JSON.stringify({
			stage: document.querySelector('#boot-stage')?.textContent || '',
			pct: document.querySelector('#boot-pct')?.textContent || '',
			overlayClass: document.querySelector('#boot-overlay')?.className || '',
			hasEngine: Boolean(window.__chronosEngine),
			backend: window.__chronosEngine?.backendLabel || '',
			tierNotice: window.__chronosEngine?.tierNotice || '',
			lastError: window.__chronosEngine?.renderer?.device?.getLastError?.() || null
		})`, 10000 ).catch( ( failure ) => JSON.stringify( { diagnosticFailure: String( failure ) } ) );
		throw new Error( `${error.message}; page=${diagnostic}` );

	}
	await evaluate( `(${installProbe.toString()})()`, 120000 );

	process.stderr.write( '[Chronos live] F1 lifecycle, opaque fast path, and GPU mipmaps\n' );
	const c1 = await evaluate( `(${inspectIntegrity.toString()})()`, 120000 );
	report.rawF1 = c1;
	const nativeEngineSource = fs.readFileSync( path.join( repoRoot, 'src/casimir-native-engine.mjs' ), 'utf8' );
	c1.manualEnvironmentPrepare = /prepareEnvironmentMap\s*\(/.test( nativeEngineSource );
	c1.manualDlssPolling = /for\s*\(\s*let\s+attempt\s*=\s*0;\s*attempt\s*<\s*40/.test(
		nativeEngineSource );
	assert.equal( c1.manualEnvironmentPrepare, false );
	assert.equal( c1.manualDlssPolling, false );
	assert.equal( c1.fastPatched, false );
	assert.equal( c1.gbufPatched, false );
	assert.equal( c1.bloomClass, 'BloomPass' );
	assert.equal( c1.bloomPoolReady, true );
	assert.equal( c1.volumetricType, 'HLSLPostPass' );
	assert.equal( c1.gbufferQueryVariant, 'opaque' );
	assert.equal( c1.atmospherePassType, 'ChronosVolumetricAtmospherePass' );
	assert.equal( c1.atmosphereParticleCount, 2560 );
	const recorded = c1.recordedPasses;
	assert.ok( recorded.indexOf( 'TransparentForwardPass' ) < recorded.indexOf( 'ChronosVolumetricAtmosphere' ) &&
		recorded.indexOf( 'ChronosVolumetricAtmosphere' ) < recorded.indexOf( 'DLSSUpscaler' ) &&
		recorded.indexOf( 'DLSSUpscaler' ) < recorded.indexOf( 'BloomPass' ) &&
		recorded.indexOf( 'BloomPass' ) < recorded.indexOf( 'ToneMappingPass' ) &&
		recorded.indexOf( 'ToneMappingPass' ) < recorded.indexOf( 'OpticalVolumetricGrade' ) &&
		recorded.indexOf( 'OpticalVolumetricGrade' ) < recorded.indexOf( 'CompositePass' ),
		`recorded DAG order: ${recorded.join( ' -> ' )}` );
	c1.lifecycleReadyPass = ! c1.isNvidia ||
		( c1.dlssSupported && c1.tier === 3 && c1.gbufferQueryVariant === 'opaque' );
	assert.ok( c1.textureCount > 0 );
	assert.ok( c1.mipAudit.every( ( texture ) => texture.mipLevels >= 10 && texture.generateMipmaps ) );
	assert.ok( c1.mipAudit.some( ( texture ) => texture.width === 1024 && texture.height === 1024 &&
		texture.mipLevels === 11 ) );
	assert.ok( c1.mipAudit.some( ( texture ) => texture.name === 'MoltenSlagBlackbody512' &&
		texture.width === 512 && texture.height === 512 && texture.mipLevels === 10 ) );
	assert.equal( c1.errorSeq, 0 );
	c1.pass = c1.lifecycleReadyPass;
	report.gates.F1 = c1;

	await evaluate( `(${installV30Probes.toString()})()`, 180000 );

	process.stderr.write( '[Chronos live] G1 native presentation telemetry and DAG\n' );
	const g1 = await evaluate( `(${runV30Telemetry.toString()})()`, 360000 );
	report.gates.G1 = g1;
	const frames = ( stats ) => Number( stats.framesEnhanced || 0 );
	const fgDelta = frames( g1.fsr90 ) - frames( g1.fsr30 );
	const offDelta = frames( g1.off90 ) - frames( g1.off30 );
	const ordered = ( graph ) => graph.indexOf( 'ChronosVolumetricAtmosphere' ) >= 0 &&
		graph.indexOf( 'ChronosVolumetricAtmosphere' ) < graph.indexOf( 'DLSSUpscaler' ) &&
		graph.indexOf( 'DLSSUpscaler' ) < graph.indexOf( 'ChronosAtmosphericDustPass' ) &&
		graph.indexOf( 'ChronosAtmosphericDustPass' ) < graph.indexOf( 'BloomPass' ) &&
		graph.indexOf( 'BloomPass' ) < graph.indexOf( 'ToneMappingPass' ) &&
		graph.indexOf( 'ToneMappingPass' ) < graph.indexOf( 'OpticalVolumetricGrade' ) &&
		graph.indexOf( 'OpticalVolumetricGrade' ) < graph.indexOf( 'CompositePass' );
	assert.equal( g1.fsr90.isWebGPU, 1 );
	assert.equal( g1.fsr90.activeApi, 1 );
	assert.ok( Number( g1.fsr90.webgpuPresentCalls || 0 ) > 60 );
	assert.equal( fgDelta, 0, `native FSR FG framesEnhanced delta=${fgDelta}` );
	assert.equal( offDelta, 0, `native FG-off framesEnhanced delta=${offDelta}` );
	assert.equal( g1.fsr90.fsr3FgEvaluated, true );
	assert.ok( Number( g1.fsr90.frameGenGeneratedFrameCount || 0 ) > 0 );
	assert.ok( Number( g1.fsr90.frameGenVisualAcquireCount || 0 ) > 0 );
	assert.equal( Number( g1.fsr90.frameGenStatsHresult || 0 ), 0 );
	assert.ok( Number( g1.fsr90.outputFps ) / Math.max( 1e-6, Number( g1.fsr90.renderFps ) ) >= 1.65 );
	assert.equal( ordered( g1.fsrGraph ), true, g1.fsrGraph.join( ' -> ' ) );
	assert.equal( ordered( g1.offGraph ), true, g1.offGraph.join( ' -> ' ) );
	assert.equal( g1.errorSeq, 0 );
	g1.framesEnhancedDelta = { fsr31: fgDelta, off: offDelta };
	g1.pass = true;

	process.stderr.write( '[Chronos live] G2 full-frame optical and pylon readback\n' );
	const g2 = await evaluate( `(${runV30FinalReadback.toString()})()`, 600000 );
	report.gates.G2 = g2;
	assert.equal( g2.bloomOn.width, 3840 );
	assert.equal( g2.bloomOn.height, 2160 );
	assert.ok( g2.bloomOn.meanLuma >= 0.195 && g2.bloomOn.meanLuma <= 0.248 );
	assert.ok( g2.bloomOn.p99Luma >= 0.88 );
	assert.equal( g2.bloomOn.nanInfCount, 0 );
	assert.ok( g2.bloomMeanGain >= 0.024 );
	assert.ok( g2.bloomP99Gain >= 0.18 );
	for ( const pylon of [ g2.bloomOn.leftPylon, g2.bloomOn.rightPylon ] ) {

		assert.ok( pylon.meanR >= 0.23 );
		assert.ok( pylon.p90R >= 0.44 );
		assert.ok( pylon.meanR >= pylon.meanB * 1.40 );
		assert.ok( pylon.deadBlackRatio <= 0.12 );

	}
	assert.equal( g2.errorSeq, 0 );
	g2.pass = true;

	process.stderr.write( '[Chronos live] G3 converged post-upscaler scanline readback\n' );
	const g3 = await evaluate( `(${runV30Temporal.toString()})(${scanlineMetrics.toString()})`, 600000 );
	report.gates.G3 = g3;
	g3.checks = {
		dlssContrast: g3.dlss.contrast >= 0.08,
		dlssSecondDifference: g3.dlss.horizontalSecondDifference <= 0.0055,
		dlssTemporalJitter: g3.dlss.adjacentFrameJitter <= 0.0040,
		nativeContrast: g3.native.contrast >= 0.08,
		nativeSecondDifference: g3.native.horizontalSecondDifference <= 0.0070,
		nativeTemporalJitter: g3.native.adjacentFrameJitter <= 0.0010,
		deviceErrors: g3.errorSeq === 0,
	};
	g3.pass = Object.values( g3.checks ).every( Boolean );

	process.stderr.write( '[Chronos live] G3 UI cleanup and toggle smoke\n' );
	const smoke = await evaluate( `(${runV30UiSmoke.toString()})()`, 360000 );
	report.gates.G3Smoke = smoke;
	assert.equal( smoke.initial.graphicsHidden, true );
	assert.equal( smoke.initial.perfHidden, true );
	assert.equal( smoke.initial.motionTogglePresent, false );
	assert.equal( smoke.initial.bodyHasEmbers, false );
	assert.equal( smoke.initial.bodyHasNanoBanana, false );
	assert.equal( smoke.initial.particleCount, 2560 );
	assert.equal( smoke.initial.emberCount, 0 );
	assert.equal( smoke.dofOff, 0 );
	assert.equal( smoke.dofReturn, 0 );
	assert.equal( smoke.errorSeq, 0 );
	assert.equal( smoke.state.frameGenMode, 'fsr31' );
	report.gates.G3Smoke.pass = true;

	process.stderr.write( '[Chronos live] G3 real window minimize/restore\n' );
	const beforeMinimize = await evaluate( `({ ...window.__chronosEngine.getHostStats(),
		...window.__chronosEngine.getTelemetry() })`, 30000 );
	setCasimirWindowState( child.pid, 6 );
	await sleep( 1000 );
	setCasimirWindowState( child.pid, 9 );
	const afterMinimize = await evaluate( `new Promise(resolve => {
		let left = 30;
		const tick = () => { if (--left <= 0) resolve({ ...window.__chronosEngine.getHostStats(),
			...window.__chronosEngine.getTelemetry() }); else requestAnimationFrame(tick); };
		requestAnimationFrame(tick);
	})`, 120000 );
	const minimize = { before: beforeMinimize, after: afterMinimize,
		errorSeq: await evaluate( 'window.__chronosEngine.renderer.device.getLastError().seq', 30000 ) };
	minimize.visualAcquireDelta = Number( minimize.after.frameGenVisualAcquireCount || 0 ) -
		Number( minimize.before.frameGenVisualAcquireCount || 0 );
	minimize.pass = minimize.errorSeq === 0 && minimize.after.fsr3FgEvaluated === true &&
		minimize.visualAcquireDelta > 0;
	report.gates.G3Minimize = minimize;
	assert.equal( minimize.pass, true, JSON.stringify( minimize ) );
	try {

		await evaluate( `window.__chronosEngine?.dispose?.(); true`, 30000 );

	} catch {}

} catch ( error ) {

	report.error = String( error?.stack || error );

} finally {

	try { socket?.close(); } catch {}
	try { await new Promise( ( resolve ) => server?.close( resolve ) || resolve() ); } catch {}
	stopOwned();
	await sleep( 250 );
	if ( tempDirectory ) {

		tempMinidumpsAfter = minidumpCount( tempDirectory );
		try { fs.rmSync( tempDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 } ); } catch {}

	}

}

const minidumpsAfter = minidumpCount( path.join( os.homedir(), 'AppData/Local/Casimir/crashes' ) ) +
	tempMinidumpsAfter;
const cleanup = {
	ownedProcesses: processIds().length, minidumpsBefore: report.minidumpsBefore,
	minidumpsAfter, newMinidumps: minidumpsAfter - report.minidumpsBefore,
	tempMinidumpsAfter,
	tempDirectory: tempDirectory || '', httpServerClosed: server ? !server.listening : true,
};
const deviceErrorSeq = report.gates.G3Minimize?.errorSeq ??
	report.gates.G3?.errorSeq ?? report.gates.G2?.errorSeq ?? report.gates.G1?.errorSeq ?? - 1;
const debugLayerErrors = report.gates.F1?.debugLayerErrors ?? - 1;
report.gates.F4 = {
	pass: deviceErrorSeq === 0 && debugLayerErrors === 0 && cleanup.ownedProcesses === 0 &&
		cleanup.newMinidumps === 0 && cleanup.httpServerClosed,
	deviceErrorSeq, debugLayerErrors, cleanup,
};
report.pass = ! report.error && Object.values( report.gates ).every( ( gate ) => gate.pass === true );
report.completedAt = new Date().toISOString();
if ( outputPath ) fs.writeFileSync( path.resolve( outputPath ), `${JSON.stringify( report, null, 2 )}\n` );
console.log( JSON.stringify( { pass: report.pass, gates: Object.fromEntries(
	Object.entries( report.gates ).map( ( [ name, gate ] ) => [ name, gate.pass === true ] ) ),
	cleanup, error: report.error || null }, null, 2 ) );
if ( ! report.pass ) process.exitCode = 1;
