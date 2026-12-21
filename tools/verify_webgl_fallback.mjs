import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..' );
const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const output = process.argv.find( ( value ) => value.startsWith( '--output=' ) )?.slice( 9 );
const mime = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript',
	'.json': 'application/json', '.glb': 'model/gltf-binary', '.bin': 'application/octet-stream',
	'.png': 'image/png', '.jpg': 'image/jpeg' };
const sleep = ( ms ) => new Promise( ( resolve ) => setTimeout( resolve, ms ) );

function listen( server ) {

	return new Promise( ( resolve, reject ) => {

		server.once( 'error', reject );
		server.listen( 0, '127.0.0.1', () => resolve( server.address().port ) );

	} );

}

const server = http.createServer( ( request, response ) => {

	const route = decodeURIComponent( new URL( request.url, 'http://local' ).pathname );
	if ( route === '/favicon.ico' ) {

		response.writeHead( 204 ); response.end(); return;

	}
	const relative = route.slice( 1 ) || 'index.html';
	const file = path.resolve( root, relative );
	if ( ! file.startsWith( `${root}${path.sep}` ) || ! fs.existsSync( file ) ) {

		response.writeHead( 404 ); response.end(); return;

	}
	response.writeHead( 200, { 'content-type': mime[ path.extname( file ) ] || 'application/octet-stream' } );
	fs.createReadStream( file ).pipe( response );

} );

let browser, socket;
const errors = [], result = { pass: false, errors, exceptions: [] };
try {

	const port = await listen( server );
	const debugProbe = http.createServer();
	const debugPort = await listen( debugProbe );
	await new Promise( ( resolve ) => debugProbe.close( resolve ) );
	const profile = fs.mkdtempSync( path.join( os.tmpdir(), 'chronos-webgl-fallback-' ) );
	browser = spawn( chrome, [ '--headless=new', '--use-angle=swiftshader',
		'--enable-unsafe-swiftshader', '--disable-gpu-sandbox', `--remote-debugging-port=${debugPort}`,
		`--user-data-dir=${profile}`, 'about:blank' ], { stdio: 'ignore', windowsHide: true } );
	let targets;
	for ( let attempt = 0; attempt < 100; attempt ++ ) {

		try {

			targets = await ( await fetch( `http://127.0.0.1:${debugPort}/json/list` ) ).json();
			if ( targets.some( ( target ) => target.type === 'page' ) ) break;

		} catch {}
		await sleep( 100 );

	}
	const target = targets?.find( ( entry ) => entry.type === 'page' );
	if ( ! target?.webSocketDebuggerUrl ) throw new Error( 'Chrome CDP page did not start' );
	socket = new WebSocket( target.webSocketDebuggerUrl );
	await new Promise( ( resolve, reject ) => {

		socket.addEventListener( 'open', resolve, { once: true } );
		socket.addEventListener( 'error', reject, { once: true } );

	} );
	let id = 0;
	const pending = new Map();
	socket.addEventListener( 'message', ( event ) => {

		const message = JSON.parse( event.data );
		if ( message.id && pending.has( message.id ) ) {

			pending.get( message.id )( message ); pending.delete( message.id ); return;

		}
		if ( message.method === 'Runtime.exceptionThrown' ) result.exceptions.push( message.params.exceptionDetails.text );
		if ( message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error' ) {

			errors.push( message.params.args.map( ( entry ) => entry.value ?? entry.description ?? '' ).join( ' ' ) );

		}
		if ( message.method === 'Log.entryAdded' && message.params.entry.level === 'error' ) errors.push( message.params.entry.text );

	} );
	const send = ( method, params = {} ) => new Promise( ( resolve ) => {

		const requestId = ++ id; pending.set( requestId, resolve );
		socket.send( JSON.stringify( { id: requestId, method, params } ) );

	} );
	await send( 'Runtime.enable' ); await send( 'Log.enable' ); await send( 'Page.enable' );
	await send( 'Page.navigate', { url: `http://127.0.0.1:${port}/index.html?engine=webgl` } );
	let state = null;
	for ( let attempt = 0; attempt < 120; attempt ++ ) {

		await sleep( 250 );
		const reply = await send( 'Runtime.evaluate', { expression: `JSON.stringify({
			engine: Boolean(window.__chronosEngine), backend: window.__chronosEngine?.backendLabel || '',
			canvas: Boolean(document.querySelector('canvas')), title: document.title
		})`, returnByValue: true } );
		try {

			state = JSON.parse( reply.result?.result?.value || '{}' );
			if ( state.engine ) break;

		} catch {}

	}
	result.state = state; result.webgl2 = Boolean( state?.engine ) && /webgl/i.test( state?.backend || '' );
	result.pass = result.webgl2 && errors.length === 0 && result.exceptions.length === 0;
	await send( 'Browser.close' );

} catch ( error ) {

	result.error = String( error?.stack || error );

} finally {

	try { socket?.close(); } catch {}
	try { browser?.kill(); } catch {}
	await new Promise( ( resolve ) => server.close( resolve ) );

}
if ( output ) fs.writeFileSync( path.resolve( output ), `${JSON.stringify( result, null, 2 )}\n` );
console.log( JSON.stringify( result, null, 2 ) );
if ( ! result.pass ) process.exitCode = 1;
