# PROJECT LEVIATHAN-ECLIPSE (TRINITY PROTOCOL — OVERDRIVE EDITION)

## 1. Architecture & File Inventory

Strict modular layout targeting Vite + TypeScript (Strict) + Three.js (`r174+`) + WebGL2 + GLSL 300 es + Procedural Web Audio API, deployed as a 100% self-contained static bundle (`base: './'`).

| Path | Responsibility |
| --- | --- |
| `.github/workflows/deploy.yml` | Automated GitHub Pages build & deploy workflow (`checkout@v4`, `setup-node@v4`, `upload-pages-artifact@v3`, `deploy-pages@v4`) |
| `public/favicon.svg` | Procedural inline neon bio-sigil favicon (zero 404s) |
| `vite.config.ts` | `base: './'`, Three.js `manualChunks` isolation, `dist/` output |
| `tsconfig.json` | Strict TypeScript config (`strict`, `noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns`) |
| `index.html` | Fullscreen dark canvas mount, Vietnamese title, system font stack (zero external URLs) |
| `src/main.ts` | Boot sequence, Ignition Veil pre-warm, main `requestAnimationFrame` loop, quality tier sync, resize & `.dispose()` teardown |
| `src/config/types.ts` | Strict TS interfaces (`QualityTier`, `QualityBudget`, `VFXEffectId`, `VFXHandle`, `GodToolId`, `CameraMode`, `SimulationTelemetry`, `BioPalette`) |
| `src/config/presets.ts` | `Smooth` / `Cinematic` (boot default) / `GPU-Overdrive` quality budgets + HDR 3-stop palette configs & Bio-Mutation presets |
| `src/core/Engine.ts` | WebGL2 renderer (`ACESFilmicToneMapping`, `SRGBColorSpace`), `opaqueDepthRT` (`DepthTexture`) pre-pass, DPR capping, resize, context-loss guard |
| `src/core/ProceduralTextureBank.ts` | Boot-baked `512x512` RGBA `noisePackTex` (`R`=FBM, `G`=Voronoi edge, `B`=cellular Lenia, `A`=2D curl potential) + 3 HDR `256x1` 3-stop LUTs (`lutBioCyan`, `lutPlasmaCrimson`, `lutVoidViolet`) |
| `src/core/LightPool.ts` | Pre-allocated 4 HDR `THREE.PointLight` instances with `easeOutExpo` decay (zero runtime light recompilation) |
| `src/core/TimeController.ts` | Bullet-Time (`0.00x`–`2.00x`), 70ms Hit-Stop freeze, manual freeze toggle, frame-step |
| `src/postfx/CinematicPostFX.ts` | `HalfFloatType` `EffectComposer`, `distortionRT` pass, `RefractionPass`, selective `UnrealBloomPass` (`threshold: 0.92`, `radius: 0.42`, `strength: 0.85`), `SakugaImpactPass`, `OutputPass` |
| `src/postfx/shaders/distortionMask.glsl.ts` | Signed `RG` displacement + `B` mask shader for shockwaves, EMP domes, and space-rift tears |
| `src/postfx/shaders/refractionPass.glsl.ts` | Screen-space UV refraction + chromatic edge dispersion pass |
| `src/postfx/shaders/sakugaImpactPass.glsl.ts` | 4-frame Sakuga Impact (B&W Ink + Speedlines / Negative Invert / Crimson-Black Cutout), 8-tap radial blur, anticipation desaturation/vignette, chromatic impulse |
| `src/world/CyberpunkMetropolis.ts` | 10x10 Blade Runner neon blocks, wet-asphalt rain-ripple & neon reflection road shader (samples `BioInfectionGrid`), elevated transit arches, volumetric fog sheets, 3,000 falling rain streaks, vertical holographic neon signs |
| `src/world/DestructibleBuildings.ts` | Multi-tier structural integrity (`1.0` -> `0.0`), shearing/tilting collapse, exposed glowing rebar ruin state, skyscraper facade GLSL3 shader sampling `BioInfectionGrid` |
| `src/world/BioInfectionGrid.ts` | Live 2D GPU ping-pong Gray-Scott Reaction-Diffusion FBO (`du/dt`, `dv/dt`), dynamic spore/heat stamping, mutation parameter randomizer, CPU infection % estimator |
| `src/simulation/GPGPUSwarmEngine.ts` | `resolveGPGPUConfig(renderer)` float/half-float FBO probe + Tier-2 ping-pong (`posRT`/`velRT`) 3D Curl noise + suction + swarm-claw attractors + seamless Tier-1 kinematic `THREE.Points` fallback |
| `src/simulation/BioCritterSystem.ts` | Emergent Particle-Life attraction/repulsion micro-organisms erupting from high-infection ruins and intercepting low-flying drones |
| `src/simulation/DroneBoidsSystem.ts` | Up to 5,000 `InstancedMesh` delta-wing AI Boids with spatial-hash acceleration, building avoidance, tactical strafing orbits, neon laser tracer pool, EMP/shockwave crash spirals |
| `src/simulation/InstancedDebrisPool.ts` | Zero-alloc 3D glass/concrete/molten shards with gravity, ground bounce, drag, angular spin, and velocity stretch |
| `src/entities/FabrikIKSolver.ts` | Reusable multi-chain FABRIK IK solver, spring-damper spine integrator, skyscraper wall-clamp ray/AABB query helpers |
| `src/entities/OmegaHydraLeviathan.ts` | 18-segment spine, articulated roaring jaw/mandibles with core flare, pulsating dorsal fins, 12 wall-climbing IK legs, glowing mucus footprint decals, translucent chitin Lenia shader, 16/32-step object-space raymarched volumetric bio-core, GPGPU swarm-claw attractor driver |
| `src/entities/AegisZeroTitan.ts` | 85m cybernetic mecha, heavy bipedal IK with footstep shockwaves & trauma, rotating fusion chest reactor, shoulder thermal steam vents (soft-particle vapor), cyan dash thruster jet trails, Plasma Greatsword, twin shoulder railguns, Voronoi-hex adaptive energy shield |
| `src/entities/AutonomousDuelDirector.ts` | Combat state machine (`STALK`, `CLASH`, `GRAPPLE`, `BEAM_STRUGGLE`, `PARRIED_COUNTER`, `ULTIMATE_SYNC`) orchestrating Omega-Hydra, Aegis-Zero, Valkyrie Drones, building destruction, and VFX calls |
| `src/vfx/VFXManager.ts` | Standardized `triggerVFX()` contract + pooled `VFXHandle` registry driving mandatory 5-phase lifecycle (`Telegraph -> Anticipation -> Climax Snap -> Delayed Rupture -> Aftermath`) + distortion buffer scene hooks |
| `src/vfx/SlashAndRiftVFX.ts` | Curved crescent plasma ribbon + Voronoi crackle overlay + `distortionRT` space-rift UV tear |
| `src/vfx/VolumetricSingularityVFX.ts` | Bounded-step (`const int MAX_STEPS`) object-space raymarched black hole + parallax Fresnel accretion shells + suction coupling |
| `src/vfx/LightningAndScarsVFX.ts` | Recursive midpoint-displacement branching arcs + molten ground Lichtenberg burn scar decals (`polygonOffset: true`) |
| `src/vfx/SoftSmokeAndOrbitalVFX.ts` | 2-pass domain-warped soft-particle smoke/fire (`uSceneDepth` fade against `opaqueDepthRT`) + sky-to-ground orbital hyper-laser column |
| `src/camera/AICinematographer.ts` | Auto-Director (`Street Loom`, `Shoulder-Cam`, `Kamikaze Drone FPV`, `Heli Orbit`, auto bullet-time ramps) + `Free-Cam` (`WASD` + `Q/E` + pointer drag) + trauma shake |
| `src/camera/CinematicShowreel.ts` | 60-second 5-act automated movie choreography (`M`) with scripted camera cuts, VFX triggers, duel escalation, and seamless return to sandbox |
| `src/audio/ProceduralAudioEngine.ts` | Zero-asset Web Audio API synthesizer (filtered rain bed, 35–55Hz FM Kaiju roar, Titan servos/footsteps, railgun crack, plasma blade hum, orbital laser charge-boom, EMP sweep), pitch/filter scaled by `TimeController.timeScale` |
| `src/ui/DirectorHUD.ts` | Sleek Vietnamese glassmorphism HUD, Ignition Veil pre-warm gate, collapsible `[H]`, live telemetry, 6 God Tools (`1–6`), `[M]` 60s Showreel, bullet-time slider, quality tier, camera mode, impact toggle, bio-mutation randomizer, mute, `[R]` rebuild city |

---

## 2. GLSL3 & Shader/FBO Contracts

All custom materials use `THREE.ShaderMaterial` with `glslVersion: THREE.GLSL3`, never prepend `#version 300 es`, declare `out vec4 fragColor;`, and use `texture()`. All raymarch/blur loops use compile-time `const int MAX_STEPS`.

### Core FBOs
1. `opaqueDepthRT`: `WebGLRenderTarget` (`RGBAFormat`, `UnsignedByteType` or `HalfFloatType` minimal color, `DepthTexture` attached as `UnsignedIntType` / `DepthFormat`). Populated by rendering layer-0 opaque world/entity geometry before `EffectComposer` runs. Sampled strictly as read-only `uSceneDepth` inside soft-particle shaders (`SoftSmokeAndOrbitalVFX`, Titan steam vents) to prevent WebGL feedback loops.
2. `BioInfectionGrid` (`uBioTex`): Ping-pong pair `HalfFloatType` (fallback `UnsignedByteType` if unsupported) storing `R = U (nutrient, init 1.0)`, `G = V (mycelium spore, 0.0..1.0)`, `B = heat/glow pulse`, `A = age`. Clamped/wrapped repeat across metropolis world bounds `[-240, +240]`.
3. `GPGPUSwarmEngine` (`posRT` / `velRT`): Ping-pong pair (`HalfFloatType` preferred, `FloatType` fallback, Tier-1 `THREE.Points` CPU kinematic fallback if `resolveGPGPUConfig` fails). `posRT`: `xyz` world position, `w` life (`0..1`). `velRT`: `xyz` velocity, `w` phase/charge.
4. `distortionRT`: Half-res (`Cinematic` / `Smooth` off) or full-res (`GPU-Overdrive`) `WebGLRenderTarget` (`HalfFloatType`). Cleared to `(0.5, 0.5, 0.0, 1.0)` each frame so signed displacement is `(rg - 0.5) * 2.0` and `b` is refraction mask intensity.
5. `composer` main target: `HalfFloatType` `WebGLRenderTarget` preserving HDR luminance (`1.2–3.8`) before `UnrealBloomPass` (`threshold: 0.92`, `radius: 0.42`, `strength: 0.85`).

### Shared HDR Ramp LUT Contract
- `uLutBioCyan` (`256x1`, `HalfFloatType`/`FloatType` DataTexture, `LinearFilter`, `ClampToEdgeWrapping`): `[0.04,0.08,0.22] -> [0.15,2.10,2.40] -> [3.50,3.80,3.80]`
- `uLutPlasmaCrimson` (`256x1`): `[0.28,0.02,0.05] -> [2.40,0.55,0.15] -> [3.80,3.40,2.90]`
- `uLutVoidViolet` (`256x1`): `[0.03,0.01,0.08] -> [1.60,0.25,2.60] -> [3.40,2.80,3.80]`

### Soft-Particle Depth Fade Contract
Every soft particle shader samples `uSceneDepth`, linearizes both scene depth and `gl_FragCoord.z` via `uCameraNear` / `uCameraFar`, and computes `smoothstep(0.0, uSoftness, sceneLinZ - fragLinZ)` to eliminate hard intersection seams.

---

## 3. Adaptive 3-Tier Quality Matrix & Memory Budget

| Parameter | `Smooth` | `Cinematic` (Boot Default) | `GPU-Overdrive` |
| --- | --- | --- | --- |
| DPR Cap | `1.0` | `1.5` | `2.0` |
| GPGPU Swarm | `64x64` (`4,096`) | `128x128` (`16,384`) | `256x256` (`65,536`, optional `512x512` toggle = `262,144`) |
| Valkyrie Drones | `800` | `2,500` | `5,000` |
| Bio-Infection FBO | `128x128` | `256x256` | `512x512` |
| Instanced Debris | `1,000` | `2,500` | `6,000` |
| Bio-Critters | `240` | `600` | `1,200` |
| PostFX Refraction | OFF (Bloom half-res) | Half-res | Full-res + Radial Blur + Chromatic |
| Sakuga Impact Pass | Enabled (toggleable) | Enabled (4 frames) | Enabled (4 frames + stronger impulse) |
| Pooled PointLights | `1` | `2` | `4` |
| Raymarch Core Steps | `8` | `16` | `32` |
| Approx GPU RT Memory | ~18 MB | ~46 MB | ~140 MB (~205 MB at 512²) |

---

## 4. Verification Gates

- **Gate 1 (Scaffold, Core & Metropolis):** `npx tsc --noEmit` + `npm run build` zero errors; dark wet-neon city + rain + destructible skyscrapers + debris pool wired.
- **Gate 2 (Simulation & Bio-Grid):** Zero errors; Gray-Scott FBO feeds asphalt & facades; GPGPU FBO probe + fallback; Bio-Critters & 5,000-Drone Boids run cleanly.
- **Gate 3 (Trinity Entities & Duel):** Zero errors; FABRIK 12-limb climbing Kaiju (jaw flare, dorsal fins, glowing footprints, raymarched core, swarm claws) + bipedal Titan (steam vents, thruster dash trails, sword, railguns, hex shield) + autonomous duel loop.
- **Gate 4 (VFX & PostFX):** Zero errors; 5-phase `triggerVFX()` pool, 4-frame Sakuga Impact + 70ms Hit-Stop, selective HDR bloom (`threshold 0.92`), zero depth-feedback warnings, zero heap churn in loop.
- **Gate 5 (HUD, Showreel, Camera, Audio):** Zero errors; Vietnamese Ignition Veil + collapsible HUD, hotkeys `1–6`, `Space`, `C`, `M`, `H`, `R`, live tier switch, Web Audio pitch scaling, full `.dispose()`.
- **Gate 6 (Visual Audit & GH Pages Production Build):** Preview `dist/`, inspect live frames and WebGL console for zero errors/404s, verify `./` paths & workflow YAML.
- **Gate 7 (Local Launch & Deployment):** Start preview, run Git init/commit, deploy via `gh` + GitHub Actions Pages if authenticated (or pause once for `gh auth login`).
