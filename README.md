# Neural network experiments

Small neural networks learning to drive, sweep mines, land on eight worlds, fight as a squad and grow self-repairing pictures, live in the browser, plus the game Grimhall.

**Open:** https://bpittman32.github.io/NN_experiment/ (pick an experiment or game). On a phone or tablet, use Share → Add to Home Screen for an app icon.

## Race Lab (`race/`)
Cars that see only distance "eye" rays, plus speed, turn rate and sideways slip, learn to drive by evolution.
- **Brain:** 1–3 hidden layers, neuron type (tanh, ReLU, leaky ReLU, sigmoid, sine, step), memory neurons, combined or separate gas/brake, optional handbrake. Live view of the leader's neurons.
- **Car and road:** simple or drift physics (front/rear grip, rear-wheel drive, weight transfer), power, brakes, steering, grip, dry/wet/ice, width, oil, random road conditions.
- **Training:** speed/smoothness/safety scoring, tournament/roulette/top-25% selection, crossover, mutation, shrinking mutations, elites.
- **Maps:** nine circuits plus a random generator, with optional rotation. Best times per map with watchable record holders.
- Tabs for Charts, Live, Track, Car, Brain, Training, Drivers, Records; several charts at once over a chosen window.

## Mine Lab (`mines/`)
A network learns Minesweeper. For each hidden square it looks at the 5×5 patch around it (off-board, hidden, shown numbers, and how many hidden squares touch each number) and estimates the chance of a mine; it opens the safest-looking square.
- **Backprop** learns from the real answers after every move; **evolution** breeds the brains that win most.
- **Thinking passes:** extra looks that use its own earlier guesses, like mental flags, so it can follow chains of logic.
- Heat map of its guesses on the board, tap any square for its estimate, Beginner/Intermediate/Expert boards.
- **Compare** runs your network against a random clicker and a rule-based solver on the same boards.
- Claude's backprop brain after 12,000 Beginner games wins about 58 % of Beginner games (rule solver about 84 %).

## Lander Lab (`landers/`)
A population of landers learns by evolution to touch down on a pad, sensing only the pad's direction and height, their own speed, tilt and spin, fuel, and a downward radar fan; they control a main engine and a rotate thruster.
- **Missions:** eight worlds from Europa (1.3 m/s²) to Earth (9.8 m/s²), or a random one each mission; flat, hilly or mountainous terrain, or random; no, light or gusty wind, or random. An optional gravity sensor lets one brain fly every world; pad width, target accuracy (whole pad down to within 1 m of the centre), fuel, start position, missions per brain. Leaving the screen counts as flying off.
- **Brain and training:** radar beams, optional wind sensor, layers, neuron type, memory; population, elites, mutation, rewards for fuel left and soft touchdowns.
- Live telemetry against the landing limits, the leader's neurons, charts of landing rate and how flights ended.
- **Full-screen view** of just the flight display, which keeps the screen on. A corner badge shows the time left in the flight and the landing rate over the last 10 flights. Each world has its own sky and ground: Earth seen from the Moon, Jupiter over Europa and Io (with Io's volcanic plume), Saturn through Titan's haze, soft layered hills and valley mist, rocks and craters, exhaust dust, explosions and touchdown effects.
- **Setup:** one card to choose who trains (the manager or you), what to fly, the brain type (fixed or NEAT), where, and the touchdown, then Apply. Detailed mission, brain and training settings fold out below; the ones the manager is setting show locked. The manager's ladder, log and the realistic test live on the Coach tab.
- **Turbo:** trains in background workers, one per spare CPU core (up to 8), with a status panel in place of the flight view; same results, much faster, and it keeps running when the tab is hidden. Watch best still shows the champion flying.
- **Radar fan width** is adjustable (10°–180°).
- **Flight plans:** land (come in from the sky), hover (hold still at a marked point for 3 s), or a round trip (take off from the pad, hover at a point, return and land). Brains sense their current target, so the same brain can fly all three. A small reward for pausing above the pad before the final drop.
- **Touchdown:** realistic by default (straight down: under 2.5 m/s falling, 0.3 m/s sideways and 4° tilt), or the standard looser limits.
- **Training methods:** fixed-shape brains, or NEAT, where brains grow their own neurons and wiring.
- **Coach** (switch on or off in Setup): every flight starts on the pad. It teaches three skills in order (hover over the pad, hover at a target, hover then land), each on the Moon first, then rougher ground, then wind in four steps, then heavier worlds, one change per step; landing ends with a shrinking pad and a stricter touchdown. A step passes when at least 75 % of all ships succeed, 10 generations in a row (final goal: 90 % and the best ship perfect). A hover is scored over a 15 s window (close, nearly still, upright, not spinning; steadier scores more) and counts as held at 80 % of the window; the hover point starts low and doubles in height each time 45 % of all ships hold it 10 generations in a row. Passed steps keep coming back as review. When stuck it tries one remedy at a time (more review, a bigger brain, a bigger population, more missions per brain, bigger mutations), keeping what helps. Pause, a run journal and a downloadable run report are on the Coach tab. NEAT is the default; a new population starts at generation 0.
- **Realistic test:** every world and ground, wind only on worlds with air, realistic touchdown. Run it any time with a breakdown by world, wind and ground; the manager also shows it alongside its own test, so you can train harder than real use and see how it carries over.
- A mini chart of how flights ended shows in full screen.
- **Compare** flies your best brain and a hand-written PID-style autopilot on the same missions. Under standard touchdown, Claude's world-tour pilot (random world, terrain and wind) lands about 88 % against the autopilot's 95 %; under realistic touchdown the autopilot lands about 61 %.

Every settings tab has a two-tap reset to defaults. Each experiment saves its progress in the browser on each device. Copy a brain to move it between devices.

## Files
- `index.html`: the experiment picker. `race/index.html`, `mines/index.html`, `landers/index.html`, `arena/index.html`, `cells/index.html`: the apps, each a single file.
- `src/race/`: Race Lab simulation (`sim.js`), page source and build script, headless trainers and experiments, pretrained drivers.
- `src/mines/`: Mine Lab engine and learners (`ms.js`), page source and build script, training scripts, Claude's trained brain.
- `src/landers/`: Lander Lab physics, evolution and autopilot (`lander.js`), page source and build script, training script, Claude's three pilots.
- `src/cells/`: Cell Lab cell rule, shapes and plain-JS playback (`cells.js`), page source with the TensorFlow.js trainer, build script (`python3 build.py` writes `cells/index.html`).

## Arena Lab (`arena/`)

A squad of ships learns tactics with **NEAT** (NeuroEvolution of Augmenting Topologies): each brain starts with a few wires, and mutations add connections or split them with new neurons, so the networks grow as they learn. Similar brains form species that compete mostly among themselves, which protects new structures while they tune up.

- The whole population flies together each round against roaming sentry turrets, collecting energy orbs.
- **Goals** sliders set what the squad is rewarded for: collecting, fighting, staying safe, sticking together.
- Four arenas, adjustable sentries, orbs and round length; NEAT settings (population, target species, mutation rates, crossover, stagnation).
- **Brain** tab: the leader's network drawn live, with every species listed. **Charts**: species over time, score, what the squad does, brain size.
- Full screen with keep-screen-on, and progress saved on the device.

## Cell Lab (`cells/`)

Neural cellular automata, after Mordvintsev et al., "Growing Neural Cellular Automata" (Distill, 2020). Every cell in a 44 × 44 dish holds 16 numbers (colour, "alive", and 12 hidden chemical channels) and runs the same small network on what it senses from its 8 neighbours. Grown from a single seed, the cells form a picture, and regrow it when you cut a hole.

- **Shapes:** fish, lizard, smiley, or draw your own on a 32 × 32 pad. Each shape keeps its own brain on the device.
- **Training:** backpropagation with TensorFlow.js on the graphics card (loaded only when you train), so it's meant for a PC. Each step grows 4 patterns from a pool of 256 for 48 to 64 ticks and adjusts every weight; the worst pattern restarts from a seed and the best one gets a round cut, so the network learns to grow, hold its shape and heal. Saved every 50 steps; error chart on the Train tab.
- **Brain:** 48 senses per cell (each channel plus its left-right and up-down change) → 64 hidden → 16 changes, about 4,000 weights. Random half of cells update each tick.
- **Playing:** runs the trained brain in plain JavaScript, so it works on a phone without TensorFlow. Drag across the dish to cut, regrow from seed, 1×/2×/4× speed, small/medium/large cuts.
- **Brain tab:** copy, download, paste or load a brain to move it from the PC to a phone.

## Grimhall (`grimhall/`)
A 3D hallway game: pick one of five heroes and hold the line as skeletons, then monsters, march up the hall in time with the music, through seven worlds (four crypts, then the Overgrown Ruins, the Haunted Sanctum and the Dragon's Hoard), each ending in a boss.
- Upgrade picks from six themed schools with set bonuses, rune gates, a shop between worlds, and glowing floor pads that give short buffs.
- Every boss has a second phase at half health; the deep-world bosses have signature moves. Elite veterans, gold thieves, falling hazards and potions keep the halls unpredictable, and after the last boss you can descend deeper.
- Settings include battery saver (30 fps, lower resolution) and screen shake.
- Plays on a phone (drag) or a keyboard (←/→ or A/D, Space for the hero's skill). Settings include auto-aim (off by default).
- Built with three.js; characters and dungeon pieces by Kay Lousberg (KayKit, CC0). Files: `grimhall/index.html` with `charkit.js`, `pack.json` (characters and animations), `dungeon.json` (dungeon pieces), `monsters/` and `kit.json` (Quaternius monsters, Ultimate Modular Ruins, Fantasy Props MegaKit and Ultimate RPG Items, CC0) and `lib/` (three.js r128 and add-ons).
