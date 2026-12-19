import NodeParser from '../upstream/nodes/core/NodeParser.mjs';
import HLSLNodeFunction from './HLSLNodeFunction.mjs';

/** Parses native HLSL function declarations for TSL FunctionNode. */
class HLSLNodeParser extends NodeParser {

	parseFunction( source ) {

		return new HLSLNodeFunction( source );

	}

}

export default HLSLNodeParser;
