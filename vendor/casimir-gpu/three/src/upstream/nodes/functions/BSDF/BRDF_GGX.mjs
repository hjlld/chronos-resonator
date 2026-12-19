import F_Schlick from './F_Schlick.mjs';
import V_GGX_SmithCorrelated from './V_GGX_SmithCorrelated.mjs';
import V_GGX_SmithCorrelated_Anisotropic from './V_GGX_SmithCorrelated_Anisotropic.mjs';
import D_GGX from './D_GGX.mjs';
import D_GGX_Anisotropic from './D_GGX_Anisotropic.mjs';
import { normalView as NormalView } from '../../accessors/Normal.mjs';
import { positionViewDirection } from '../../accessors/Position.mjs';
import { iridescence, alphaT, anisotropyT, anisotropyB } from '../../core/PropertyNode.mjs';
import { Fn, defined } from '../../tsl/TSLBase.mjs';

// GGX Distribution, Schlick Fresnel, GGX_SmithCorrelated Visibility
const BRDF_GGX = /*@__PURE__*/ Fn( ( { lightDirection, f0, f90, roughness, f, normalView = NormalView, viewDirection = positionViewDirection, USE_IRIDESCENCE, USE_ANISOTROPY } ) => {

	const alpha = roughness.max( 0.045 ).pow2(); // punctual lights need a minimum roughness to show a highlight

	const halfDir = lightDirection.add( viewDirection ).normalize();

	const dotNL = normalView.dot( lightDirection ).clamp();
	const dotNV = normalView.dot( viewDirection ).clamp(); // @ TODO: Move to core dotNV
	const dotNH = normalView.dot( halfDir ).clamp();
	const dotVH = viewDirection.dot( halfDir ).clamp();

	let F = F_Schlick( { f0, f90, dotVH } );
	let V, D;

	if ( defined( USE_IRIDESCENCE ) ) {

		F = iridescence.mix( F, f );

	}

	if ( defined( USE_ANISOTROPY ) ) {

		const dotTL = anisotropyT.dot( lightDirection );
		const dotTV = anisotropyT.dot( viewDirection );
		const dotTH = anisotropyT.dot( halfDir );
		const dotBL = anisotropyB.dot( lightDirection );
		const dotBV = anisotropyB.dot( viewDirection );
		const dotBH = anisotropyB.dot( halfDir );

		const clampedAlphaT = alphaT.max( alpha );

		V = V_GGX_SmithCorrelated_Anisotropic( { alphaT: clampedAlphaT, alphaB: alpha, dotTV, dotBV, dotTL, dotBL, dotNV, dotNL } );
		D = D_GGX_Anisotropic( { alphaT: clampedAlphaT, alphaB: alpha, dotNH, dotTH, dotBH } );

	} else {

		V = V_GGX_SmithCorrelated( { alpha, dotNL, dotNV } );
		D = D_GGX( { alpha, dotNH } );

	}

	return F.mul( V ).mul( D );

} ); // validated

export default BRDF_GGX;
