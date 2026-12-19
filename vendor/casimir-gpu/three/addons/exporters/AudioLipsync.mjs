const VISEME_CHANNELS = Object.freeze( [
	'jawOpen', 'visemeAa', 'visemeEe', 'visemeOo', 'energy',
] );

function clamp01( value ) {

	return Math.max( 0, Math.min( 1, Number.isFinite( value ) ? value : 0 ) );

}

function readAscii( view, offset, length ) {

	let text = '';
	for ( let index = 0; index < length; index ++ ) {

		text += String.fromCharCode( view.getUint8( offset + index ) );

	}

	return text;

}

function asBytes( input ) {

	if ( input instanceof ArrayBuffer ) return new Uint8Array( input );
	if ( ArrayBuffer.isView( input ) ) {

		return new Uint8Array( input.buffer, input.byteOffset, input.byteLength );

	}

	throw new TypeError(
		'buildVisemeEnvelopeFromWav expects an ArrayBuffer or typed array',
	);

}

function readFmtChunk( view, offset, length ) {

	if ( length < 16 ) throw new TypeError( 'WAV fmt chunk is truncated' );
	let audioFormat = view.getUint16( offset, true );
	const channels = view.getUint16( offset + 2, true );
	const sampleRate = view.getUint32( offset + 4, true );
	const blockAlign = view.getUint16( offset + 12, true );
	const bitsPerSample = view.getUint16( offset + 14, true );
	if ( audioFormat === 0xfffe ) {

		if ( length < 40 ) {

			throw new TypeError( 'WAVE_FORMAT_EXTENSIBLE fmt chunk is truncated' );

		}

		audioFormat = view.getUint16( offset + 24, true );

	}

	if ( audioFormat !== 1 && audioFormat !== 3 ) {

		throw new TypeError( `Unsupported WAV format tag: ${audioFormat}` );

	}

	if ( channels !== 1 && channels !== 2 ) {

		throw new TypeError( 'Viseme extraction supports mono or stereo WAV only' );

	}

	if ( ! Number.isInteger( sampleRate ) || sampleRate <= 0 ) {

		throw new TypeError( 'WAV sample rate must be a positive integer' );

	}

	if ( audioFormat === 1 && ! [ 8, 16, 24, 32 ].includes( bitsPerSample ) ) {

		throw new TypeError( `Unsupported PCM bit depth: ${bitsPerSample}` );

	}

	if ( audioFormat === 3 && bitsPerSample !== 32 ) {

		throw new TypeError( 'IEEE float WAV must use 32-bit samples' );

	}

	const bytesPerSample = bitsPerSample / 8;
	if ( ! Number.isInteger( bytesPerSample ) ||
		blockAlign < channels * bytesPerSample ) {

		throw new TypeError( 'WAV block alignment is invalid' );

	}

	return {
		audioFormat, channels, sampleRate, blockAlign,
		bitsPerSample, bytesPerSample,
	};

}

function readNormalizedSample( view, offset, format ) {

	if ( format.audioFormat === 3 ) return view.getFloat32( offset, true );
	if ( format.bitsPerSample === 8 ) {

		return ( view.getUint8( offset ) - 128 ) / 128;

	}

	if ( format.bitsPerSample === 16 ) {

		return view.getInt16( offset, true ) / 32768;

	}

	if ( format.bitsPerSample === 24 ) {

		let value = view.getUint8( offset ) |
		( view.getUint8( offset + 1 ) << 8 ) |
		( view.getUint8( offset + 2 ) << 16 );
		if ( ( value & 0x800000 ) !== 0 ) value |= 0xff000000;
		return value / 8388608;

	}

	return view.getInt32( offset, true ) / 2147483648;

}

function findChunks( view, byteLength ) {

	let format = null;
	let dataOffset = - 1;
	let dataLength = 0;
	let cursor = 12;
	while ( cursor + 8 <= byteLength ) {

		const id = readAscii( view, cursor, 4 );
		const length = view.getUint32( cursor + 4, true );
		const payload = cursor + 8;
		if ( payload + length > byteLength ) {

			throw new TypeError( `WAV ${id} chunk exceeds the file length` );

		}

		if ( id === 'fmt ' ) format = readFmtChunk( view, payload, length );
		if ( id === 'data' ) {

			dataOffset = payload;
			dataLength = length;

		}

		cursor = payload + length + ( length & 1 );

	}

	if ( ! format || dataOffset < 0 ) {

		throw new TypeError( 'WAV must contain fmt and data chunks' );

	}

	return { format, dataOffset, dataLength };

}

function analyzeFrames( view, format, dataOffset, sampleCount, fps, frameCount ) {

	const energy = new Float32Array( frameCount );
	const highRatio = new Float32Array( frameCount );
	for ( let frame = 0; frame < frameCount; frame ++ ) {

		const start = Math.min( sampleCount,
			Math.floor( frame * format.sampleRate / fps ) );
		const end = Math.min( sampleCount, Math.max( start + 1,
			Math.floor( ( frame + 1 ) * format.sampleRate / fps ) ) );
		let squares = 0;
		let highSquares = 0;
		let previous = 0;
		let low = 0;
		let count = 0;
		for ( let sample = start; sample < end; sample ++ ) {

			const base = dataOffset + sample * format.blockAlign;
			let mono = 0;
			for ( let channel = 0; channel < format.channels; channel ++ ) {

				mono += readNormalizedSample(
					view, base + channel * format.bytesPerSample, format,
				);

			}

			const value = Number.isFinite( mono / format.channels )
				? mono / format.channels : 0;
			squares += value * value;
			low += 0.08 * ( value - low );
			const high = value - low;
			highSquares += high * high;
			if ( count > 0 ) {

				const difference = value - previous;
				highSquares += difference * difference * 0.15;

			}

			previous = value;
			count ++;

		}

		const denominator = Math.max( 1, count );
		const rms = Math.sqrt( squares / denominator );
		energy[ frame ] = Number.isFinite( rms ) ? rms : 0;
		highRatio[ frame ] = rms > 1e-8
			? clamp01( Math.sqrt( highSquares / denominator ) / ( rms + 1e-8 ) ) : 0;

	}

	return { energy, highRatio };

}

function deriveChannels( raw, gain, frameCount ) {

	const channels = Object.fromEntries( VISEME_CHANNELS.map(
		( name ) => [ name, new Float32Array( frameCount ) ],
	) );
	let smoothed = 0;
	for ( let frame = 0; frame < frameCount; frame ++ ) {

		const instant = clamp01( raw.energy[ frame ] * gain );
		smoothed = smoothed * 0.28 + instant * 0.72;
		const voicing = clamp01( ( smoothed - 0.035 ) / 0.24 );
		const brightness = clamp01( raw.highRatio[ frame ] * 1.8 );
		const roundness = clamp01( ( 0.24 - raw.highRatio[ frame ] ) * 3.2 );
		channels.energy[ frame ] = smoothed;
		channels.jawOpen[ frame ] = clamp01(
			voicing * ( 0.52 + 0.42 * Math.sqrt( smoothed ) ),
		);
		channels.visemeAa[ frame ] = clamp01(
			voicing * ( 0.76 - 0.32 * brightness + 0.12 * roundness ),
		);
		channels.visemeEe[ frame ] = clamp01( voicing * brightness * 1.05 );
		channels.visemeOo[ frame ] = clamp01( voicing * roundness * 0.92 );

	}

	return channels;

}

/**
		* Builds a deterministic viseme envelope from integer PCM or 32-bit float WAV data.
		* @param {ArrayBuffer|ArrayBufferView} input - RIFF/WAVE bytes.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/exporters/AudioLipsync').buildVisemeEnvelopeFromWav>[1]} [options] - Analysis and playback settings.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/exporters/AudioLipsync').buildVisemeEnvelopeFromWav>} Frame-aligned viseme envelope.
		*/
export function buildVisemeEnvelopeFromWav( input, options = {} ) {

	const bytes = asBytes( input );
	if ( bytes.byteLength < 44 ) throw new TypeError( 'WAV data is truncated' );
	const view = new DataView( bytes.buffer, bytes.byteOffset, bytes.byteLength );
	if ( readAscii( view, 0, 4 ) !== 'RIFF' ||
		readAscii( view, 8, 4 ) !== 'WAVE' ) {

		throw new TypeError( 'Input is not a RIFF/WAVE file' );

	}

	const fps = Number( options.fps ?? 60 );
	if ( ! Number.isFinite( fps ) || fps <= 0 ) {

		throw new TypeError( 'fps must be a positive finite number' );

	}

	const { format, dataOffset, dataLength } = findChunks( view, bytes.byteLength );
	const sampleCount = Math.floor( dataLength / format.blockAlign );
	const durationSec = sampleCount / format.sampleRate;
	const frameCount = Math.max( 1, Math.ceil( durationSec * fps ) );
	const raw = analyzeFrames( view, format, dataOffset, sampleCount, fps, frameCount );
	let peakRms = 0;
	for ( const value of raw.energy ) peakRms = Math.max( peakRms, value );
	const normalizedGain = peakRms > 1e-5 ? Math.min( 5, 0.72 / peakRms ) : 0;
	const channels = deriveChannels( raw, normalizedGain, frameCount );
	return Object.freeze( {
		channelNames: VISEME_CHANNELS,
		...channels,
		sampleRate: format.sampleRate,
		channels: format.channels,
		durationSec,
		fps,
		frameCount,
		normalizedGain,
	} );

}

/**
		* Samples a linearly interpolated viseme pose.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/exporters/AudioLipsync').sampleVisemeWeights>[0]} envelope - Viseme envelope.
		* @param {number} timeSec - Playback time in seconds.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/exporters/AudioLipsync').sampleVisemeWeights>} Named viseme weights.
		*/
export function sampleVisemeWeights( envelope, timeSec ) {

	const empty = Object.fromEntries( VISEME_CHANNELS.map( ( name ) => [ name, 0 ] ) );
	if ( ! envelope || ! Number.isFinite( envelope.frameCount ) ||
		envelope.frameCount <= 0 || ! Number.isFinite( envelope.fps ) ||
		envelope.fps <= 0 ) {

		return Object.freeze( empty );

	}

	const time = Number( timeSec );
	if ( ! Number.isFinite( time ) || time < 0 ||
		( Number.isFinite( envelope.durationSec ) &&
		time >= envelope.durationSec ) ) {

		return Object.freeze( empty );

	}

	const position = time * envelope.fps;
	const firstFrame = Math.min( envelope.frameCount - 1,
		Math.max( 0, Math.floor( position ) ) );
	const secondFrame = Math.min( envelope.frameCount - 1, firstFrame + 1 );
	const alpha = clamp01( position - firstFrame );
	for ( const name of VISEME_CHANNELS ) {

		const first = Number( envelope[ name ]?.[ firstFrame ] ) || 0;
		const second = Number( envelope[ name ]?.[ secondFrame ] ) || first;
		empty[ name ] = clamp01( first + ( second - first ) * alpha );

	}

	return Object.freeze( empty );

}

export { VISEME_CHANNELS };
