# Neural network experiments

Small neural networks learning to drive, sweep mines and land on eight worlds, live in the browser.

**Open:** https://bpittman32.github.io/NN_experiment/ (pick an experiment). On a phone or tablet, use Share → Add to Home Screen for an app icon.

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
- **Manager** (switch on or off): a coach that runs training for you. Gravity widens as a band from around the Moon's up to Earth's, wind strength and the starting push rise in small steps, every generation flies an even spread of the current range, and every 10 generations the best brain flies 64 set missions: that test decides when to move up (pass marks adjustable per stage), polish, shake things up (bigger population, more mutation) or restore the best brain. Fuel and soft-landing rewards wait for a final polish stage. In a side-by-side test from scratch it reached 90 % on fully random worlds, ground and wind, against 62 % for the first version and 83 % for the autopilot. Every decision is logged.
- A mini chart of how flights ended shows in full screen.
- **Compare** flies your best brain and a hand-written PID-style autopilot on the same missions. Claude's world-tour pilot (random world, terrain and wind) lands about 88 % against the autopilot's 83 %.

Every settings tab has a two-tap reset to defaults. Each experiment saves its progress in the browser on each device. Copy a brain to move it between devices.

## Files
- `index.html`: the experiment picker. `race/index.html`, `mines/index.html`, `landers/index.html`: the apps, each a single file.
- `src/race/`: Race Lab simulation (`sim.js`), page source and build script, headless trainers and experiments, pretrained drivers.
- `src/mines/`: Mine Lab engine and learners (`ms.js`), page source and build script, training scripts, Claude's trained brain.
- `src/landers/`: Lander Lab physics, evolution and autopilot (`lander.js`), page source and build script, training script, Claude's three pilots.
