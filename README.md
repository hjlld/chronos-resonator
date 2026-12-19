# CHRONOS RESONATOR (v2.4 4K DXR High-FPS & ACES Edition) — Casimir Quantum Foundry Showcase

Real-time 3D graphics, ray-tracing, GPU compute, and multi-threaded physics showcase built for **Casimir Browser** (`@casimir-gpu/three`, `@casimir-gpu/gpu`, `@casimir-gpu/jolt-physics`, `@casimir-gpu/sdk`) with a full-fidelity, un-throttled **WebGL 2.0** baseline for standard browsers.

![Chronos Resonator Nano Banana 3 Target Concept Art](./assets/concept_art.jpg)

## Scene Scale & Concept-Art Reconstruction (`418+` Discrete 3D Scene Entities)

Reconstructed zone-by-zone in headless **Blender 3.4** (`tools/build_models_blender.py`) and **Nano Banana 3** (`tools/build_pbr_textures.py`, 30 textures) to match `./assets/concept_art.jpg` (press **`[C]`** in the live scene to pop up the target concept art side-by-side against Camera **`[1] Concept Art View`**):

- **`foundry_chamber.glb` (`127` discrete meshes, `35,046` tris)**: Wet polished dark basalt floor with 16 double-track golden-brass inlay channels, 5-tier stepped sunken octagonal reactor pit (`-2.75m` abyss + Cherenkov emitter ring), 14 stepped concrete piers, 9 monolithic continuous curved concrete barrel-vault arch ribs, circular mullion skylight oculus + daylight diffuser + overhead steel truss bridge, safety-yellow box-girder overhead bridge gantry crane, 2 hanging chain-block hoists with yellow crane hooks, mezzanine steel catwalks with yellow tubular handrails, 12 wall switchgear cabinets, Left Molten Forge blast furnace & crucible pouring liquid amber slag, Right Cleanroom diagnostic bay, 10 hanging dome pendant lamps, and 6 under-catwalk strip lights.
- **`chronos_gyroscope.glb` (`18` discrete meshes + `6` kinematic pivots, `54,136` tris)**: Crane-suspended monumental 4-ring nested astrolabe gyroscope (`OuterStaticCradle`, `OuterGimbal`, `MiddleGimbal`, `InnerCage`, `QuantumCoreNode`) with top crane suspension turret, compact `0.34m` Quantum Core singularity, and bottom plumb-bob spike firing a surgical plasma guide thread into the sunken reactor pit.
- **`containment_pylons.glb` (`48` discrete meshes, `38,400` tris)**: 6 symmetric angled electromagnetic containment pylons framing the pit rim, each featuring a bolted cast-titanium pedestal, brass flanges, 13-turn physical 3D-ribbed wound copper induction coil drum, shoulder clevis, twin-beam robotic boom arm, mirror-chrome hydraulic piston, laser collimator nozzle, and needle-sharp collimated cyan confinement beam aimed dead-center at `(0, 3.32, 0)`.
- **`cryo_infrastructure.glb` (`44` discrete meshes, `27,648` tris)**: 8 hero foreground frosted cryogenic Dewar pressure vessels + 6 rear accumulator towers, overhead wall header mains, gooseneck manifold pipes, 24 brass-bezel analog pressure dial gauges, and 12 smooth Catmull-Rom S-curve corrugated floor hoses feeding the pylons and consoles.
- **`control_deck.glb` (`56` discrete meshes, `24,560` tris)**: Twin curved foreground 3-bay operator control consoles, 12 recessed glowing CRT/OLED oscilloscope, polar astro-radar, pressure matrix & spectral waterfall screens, tactile illuminated key matrices, 4 amber strobe beacons, 4 multi-part ergonomic swivel chairs, 4 material calibration spheres, and 2 rear sub-pixel optical louver grilles.
- **`kinetic_ingot.glb` + Dynamic Runtime Entities (`128+` dynamic entities + `1,536` GPU compute micro-sparks)**: **84** dynamic beveled tungsten-brass energy cells cascading down the 5-tier sunken octagonal reactor pit via multi-threaded C++ Jolt Physics, **40** GPU-computed branching 3D jagged electrical plasma lightning filaments (`24` core-to-ring + `10` forked branches + `6` sunken-pit arcs), **Quantum Core Dielectric Thin-Film Containment Halo**, interactive plasma impulse projectiles, and **1,536** zero-CPU SM 6.6 `ComputePass` Lorentz ionized micro-sparks.

## Quick Start (Zero Build Step Required)

```bash
# Option A: Python static HTTP server (no npm install needed)
python -m http.server 5173
# Note: All v2.4 scripts, glTF models & textures carry ?v=2.4.0 cache-busting; if upgrading from an older tab, press Ctrl+F5 once so index.html reloads.

# Option B: Node static server
npx serve -l 5173 .

# Option C: Vite dev server
npm install
npm run dev
```

Open `http://localhost:5173` in **Standard Browsers (Tier 1 WebGL2)**, **Casimir Base Portable (Tier 2 D3D12 + DXR 1.1 + ReSTIR GI + AMD FSR 3.1 + C++ Jolt)**, or **Casimir + NVIDIA Streamline on RTX (Tier 3 DLSS 3.10 + Ray Reconstruction + Reflex Boost)**. Append `?engine=webgl` inside Casimir Browser for an instant side-by-side A/B baseline check.

## Controls & Keyboard Shortcuts

- **`[C]`**: Toggle the floating **Nano Banana 3 Target Concept Art PiP** overlay next to the live 3D camera.
- **`[1]` – `[5]`**: Switch camera views (`[1] Concept Art View`, `[2] Core & Pylons`, `[3] Pit & Wet Basalt`, `[4] Molten Forge`, `[5] Consoles & Spheres`).
- **Left-Click** or **`[F]`**: Fire a high-mass plasma sphere toward the hardware DXR `GpuRaycaster` hit point.
- **`[Space]`**: Trigger a zero-G Lorentz magnetic shockwave lifting all 84 kinetic cells out of the sunken reactor pit.
- **`[R]`**: Respawn and cascade all 84 kinetic cells into the octagonal pit.
- **`[P]`**: Toggle between **Hybrid Real-Time DXR** and **Progressive Path Tracing + DLSS Ray Reconstruction**.
- **`[H]`**: Toggle HUD visibility.
