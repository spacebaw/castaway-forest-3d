# Castaway: Dark Pines (3D Tactical Survival)

A gritty, realistic 3D first-person island survival browser game inspired by *Sons of the Forest*, built with TypeScript, Vite, Three.js, custom GLSL ocean/sky shaders, and procedural WebAudio.

## Play Live
https://spacebaw.github.io/castaway-forest-3d/

## Core Experience
1. **Playable 3D NYC → Violent Ocean Storm → Crash Intro:**
   - Sit first-person inside Charter Flight 409's twin-turboprop cockpit climbing out of a 3D illuminated dusk Manhattan skyline into a North Atlantic supercell.
   - Fight crosswind turbulence on the yoke, dodge radar storm cells, react when lightning strikes Engine #2 (`[E]` Emergency Fire Cutoff), and crash-land onto a rugged forested island beach beside smoking 3D fuselage wreckage and scattered Pelican supply cases.
2. **Realistic 3D Island Environment (*Sons of the Forest* Option C Overhaul):**
   - Sculpted 3D terrain (`360m × 360m` island + infinite ocean) with PBR **mirror-wet tidal sand** swash reflections, **triplanar normal-mapped granite cliffs**, surf-battered sea stacks, Western Fishing Lagoon, **6-tier alpha-cutout wind-swaying conifers**, curved 9-frond coastal palms, and `4,700+` instanced sword ferns, wild grass tufts, mossy nurse logs, and bleached driftwood.
   - Custom GLSL 3-band breaking surf & wave translucency water shader, volumetric canopy god-rays & low drifting mist, 4x MSAA **HDR `UnrealBloomPass` + cinematic vignette** (`[P]` toggle), real-time PCF soft shadows, moonlit starfield, and a full **Day-to-Night Cycle**.
   - **Handheld Tactical GPS Locator (`[M]`):** Live topographic contour map tracking your heading cone, crash emergency beacon, reinforced **Coastal Bunker (`BNK`)**, built camp structures, ground flare traps, coves, and hostile nocturnal motion blips.
3. **Gritty First-Person Survival Loop, Combat & Realistic 3D Objects:**
   - **Detailed First-Person Viewmodels:** Articulated knuckle-armored gloved hands & wrist field watch, **Bearded Tactical Survival Axe** (equipped immediately on wakeup), **Knapped-Flint Hunting Spear** (melee thrust + aimed ballistic throw), **Recurve Sapling Hunting Bow** (feathered arrows, animated right draw-hand + 2.2× headshots), **Cork Spinning-Reel Fishing Rod**, **Resin-Dripping Pitch Torch**, **Salvaged 26.5mm Flare Gun** (`[6]`, tritium iron sights + `[RMB]` ADS, incendiary splash & 18s burning ground flare traps, craftable magnesium shells), **Volumetric Tactical Flashlight (`[L]`)**, and normal-mapped **Shoulder-Carried Timber Logs (`1–3`)**.
   - **Physical Tree Felling & Snap-Building (`[B]`):** Chop standing trees that hinge and crash into realistic bark/heartwood logs, forked branches, and amber pine-sap resin. Snap materials into place (`[E]`) to build a **Stone Campfire & Roasting Spit**, **Lashed Pine-Thatch A-Frame Shelter** (bedroll checkpoint + rainwater catch), **Sharpened Palisade Log Stakes**, and **Tripod Perimeter Torches**.
   - **Skill-Based 360° Fishing, Hunting & Cooking:** Spear-fish sculpted 3D coastal salmon in shallow surf or fight line strain with the Tension Rod; stalk articulated wild boars, antlered stags, and hares (`[Ctrl]` crouch stealth); and grill raw meat/fish over a lit campfire.
   - **Risen Zombies, Limb Dismemberment & Accessible Tactical Combat:** Decaying dead-human **Risen Zombies** and **Bloated Corpse Brutes** with glowing undead eyes, raspy spatial groans, jaw-snap lunges, and visceral crunch audio stalk the treeline at dusk (`18:00`) and swarm at night (`20:00–06:00`). Fight back immediately with hold-`LMB` auto-combo cleaves, `[RMB]` block & perfect parry (`1.8×` stun counter), `[Q]` tactical shove, `[H]` challenge lure, severable 3D arms/heads with bouncing gibs, slope-sliding 3D ragdoll knockdowns, and `3×` automatic Adrenaline Second-Wind revives.

## Controls
- **Move / Pilot Yoke:** `W A S D` (`Shift` Sprint · `Ctrl` / `C` Stealth Crouch · `Space` Jump)
- **360° Aim & Look:** Click viewport for **Mouse Look** (or `↑ ↓ ← →` Arrow Keys)
- **Primary Action (Hold Auto-Combo Slash, Chop, Shoot, Cast, Place Blueprint):** `Left-Click`
- **Secondary Action (Block & Perfect Parry / Draw Bow / Aim Spear / Flare Gun ADS):** `Right-Click`
- **Close-Quarters Shove / Lure Zombie:** `Q` Tactical Shove · `H` Challenge / Lure
- **Interact / Loot / Hoist Log / Snap-Build / Cook:** `E` (`G` Drop Shoulder Log)
- **Weapons Hotbar:** `1` Tactical Axe · `2` Spear · `3` Sapling Bow · `4` Fishing Rod · `5` Pitch Torch · `6` 26.5mm Flare Gun
- **Tactical Gear:** `TAB` / `I` Crafting Pack · `B` Snap-Build Blueprints (`R` Rotate) · `L` Flashlight · `M` Zoom GPS · `F` Eat Cooked Food / Medkit

## Local Development
```bash
npm install
npm test        # Run headless simulation & Three.js scene graph tests (Vitest)
npm run dev     # Start local Vite dev server
npm run build   # Typecheck and build static bundle in dist/
```
