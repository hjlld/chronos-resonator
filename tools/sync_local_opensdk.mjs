import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGES = [ 'gpu', 'jolt-physics', 'sdk', 'three' ];
const repoRoot = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..' );
const vendorRoot = path.resolve( repoRoot, 'vendor', 'casimir-gpu' );

function sourceArgument() {

	const index = process.argv.indexOf( '--source' );
	const inline = process.argv.find( ( argument ) => argument.startsWith( '--source=' ) );
	const source = index >= 0 ? process.argv[ index + 1 ] : inline?.slice( 9 );
	return path.resolve( source || process.env.CASIMIR_OPEN_SDK_DIR || 'C:\\cu_x\\open_sdk' );

}

function assertWithinVendor( target ) {

	const relative = path.relative( vendorRoot, target );
	if ( ! relative || relative.startsWith( '..' ) || path.isAbsolute( relative ) ) {

		throw new Error( `Refusing to replace unsafe vendor target: ${target}` );

	}

}

function copyPackageFiles( sourcePackage, targetPackage ) {

	const descriptor = JSON.parse( fs.readFileSync( path.join( sourcePackage, 'package.json' ), 'utf8' ) );
	const entries = [ 'package.json', ...( descriptor.files || [] ) ];
	let files = 0;
	for ( const entry of [ ...new Set( entries ) ] ) {

		if ( entry.includes( '*' ) || entry.includes( '..' ) || path.isAbsolute( entry ) ) {

			throw new Error( `Unsupported package files entry ${descriptor.name}: ${entry}` );

		}
		const source = path.join( sourcePackage, entry );
		if ( ! fs.existsSync( source ) ) continue;
		const target = path.join( targetPackage, entry );
		fs.mkdirSync( path.dirname( target ), { recursive: true } );
		fs.cpSync( source, target, {
			recursive: true,
			filter( candidate ) {

				const relative = path.relative( sourcePackage, candidate ).replaceAll( '\\', '/' );
				if ( relative.split( '/' ).some( ( part ) => part === 'test' || part === 'tests' ) ) return false;
				return ! relative.endsWith( '.map' );

			},
		} );
		files ++;

	}
	return { name: descriptor.name, files };

}

function exportedIds( descriptor ) {

	return Object.keys( descriptor.exports || {} )
		.filter( ( key ) => key === '.' || key.startsWith( './' ) )
		.map( ( key ) => key === '.' ? descriptor.name : `${descriptor.name}/${key.slice( 2 )}` );

}

function importMapCoverage( html, ids ) {

	const match = html.match( /<script type="importmap">\s*([\s\S]*?)\s*<\/script>/ );
	if ( ! match ) throw new Error( 'index.html import map was not found' );
	const imports = JSON.parse( match[ 1 ] ).imports || {};
	return Object.fromEntries( ids.map( ( id ) => {

		const wildcard = id.includes( '*' ) ? id.slice( 0, id.indexOf( '*' ) ) : null;
		const covered = wildcard
			? Object.keys( imports ).some( ( key ) => key.endsWith( '/' ) && wildcard.startsWith( key ) )
			: Object.hasOwn( imports, id );
		return [ id, covered ];

	} ) );

}

function viteAliasCoverage( source, ids ) {

	const aliases = [ ...source.matchAll( /['"](@casimir-gpu\/[^'"]+)['"]\s*:/g ) ]
		.map( ( match ) => match[ 1 ] );
	return Object.fromEntries( ids.map( ( id ) => {

		const wildcard = id.includes( '*' ) ? id.slice( 0, id.indexOf( '*' ) ) : null;
		const covered = wildcard
			? aliases.some( ( alias ) => wildcard.startsWith( alias.endsWith( '/' ) ? alias : `${alias}/` ) )
			: aliases.includes( id );
		return [ id, covered ];

	} ) );

}

const sourceRoot = sourceArgument();
if ( ! fs.existsSync( sourceRoot ) ) throw new Error( `Open SDK source not found: ${sourceRoot}` );
fs.mkdirSync( vendorRoot, { recursive: true } );

const descriptors = [];
const copied = [];
for ( const name of PACKAGES ) {

	const sourcePackage = path.join( sourceRoot, 'packages', name );
	const descriptor = JSON.parse( fs.readFileSync( path.join( sourcePackage, 'package.json' ), 'utf8' ) );
	const targetPackage = path.resolve( vendorRoot, name );
	assertWithinVendor( targetPackage );
	fs.rmSync( targetPackage, { recursive: true, force: true } );
	fs.mkdirSync( targetPackage, { recursive: true } );
	descriptors.push( descriptor );
	copied.push( copyPackageFiles( sourcePackage, targetPackage ) );

}

const ids = descriptors.flatMap( exportedIds );
const importMap = importMapCoverage( fs.readFileSync( path.join( repoRoot, 'index.html' ), 'utf8' ), ids );
const viteAliases = viteAliasCoverage( fs.readFileSync( path.join( repoRoot, 'vite.config.mjs' ), 'utf8' ), ids );
const missingImportMap = Object.entries( importMap ).filter( ( [ , covered ] ) => ! covered ).map( ( [ id ] ) => id );
const missingVite = Object.entries( viteAliases ).filter( ( [ , covered ] ) => ! covered ).map( ( [ id ] ) => id );
if ( missingImportMap.length || missingVite.length ) {

	throw new Error( `SDK export integration is incomplete. importmap=${JSON.stringify( missingImportMap )} vite=${JSON.stringify( missingVite )}` );

}

console.log( JSON.stringify( {
	source: sourceRoot, destination: vendorRoot, copied,
	exports: { total: ids.length, importMap, viteAliases },
}, null, 2 ) );
