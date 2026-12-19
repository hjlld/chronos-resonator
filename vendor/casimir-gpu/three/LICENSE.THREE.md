The upstream CPU data model, selected addons, and Node/TSL AST files are
vendored from Three.js r187 (npm `three@0.187.0`, Copyright © 2010-2026
three.js authors). Their paths, byte-level npm integrity, deterministic
transformations, exclusions, and preserved Casimir native overrides are
recorded in `UPSTREAM_THREE.json`. Run `node scripts/sync_upstream_three.mjs`
from the repository root to reproduce the sync.

The existing compact native-first implementation remains in `src/` while the
native renderer migration is incomplete. The two implementations are kept
separate so a partial migration is never presented as API parity.

The MIT License

Copyright © 2010-2026 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
