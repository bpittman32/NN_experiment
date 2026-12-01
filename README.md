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
- **Setup:** one card to choose who trains (the manager or you), what to fly, the brain type (fixed or NEAT), where, and the touchdown, then Apply. Detailed mission, brain and training settings fold out below; the ones the manager is setting show locked. The manager's ladder, log and the realistic test live on the Coach tab.
- **Radar fan width** is adjustable (10°–180°).
- **Flight plans:** land (come in from the sky), hover (hold still at a marked point for 3 s), or a round trip (take off from the pad, hover at a point, return and land). Brains sense their current target, so the same brain can fly all three. A small reward for pausing above the pad before the final drop.
- **Touchdown:** realistic by default (straight down: under 2.5 m/s falling, 0.3 m/s sideways and 4° tilt), or the standard looser limits.
- **Training methods:** fixed-shape brains, or NEAT, where brains grow their own neurons and wiring.
- **Manager** (switch on or off): a coach that runs training for you, aiming at everything random or at your Mission settings. It climbs a ladder of stages (Moon landing practice, then hover practice, then gravity widening as a band, wind, starting push and touchdown strictness rising in small steps, with review missions from earlier stages), and every 10 generations tests the best brain on 128 set missions to decide when to move up. When progress stalls it runs a trial of one change (missions per brain, population, mutation rate and size, elites, parent pickiness, a bigger brain or a memory neuron, reward weights, weak-spot practice, replaying failed missions, a narrower practice pad, small random changes to the physics, less fuel and time, scoring on steadiness, a tune-up around the champion, separate groups, or NEAT's growth, species and patience), keeps it only if the tests rise by more than their usual noise (and takes it back later if the gain fades), and learns which change helps in which situation: a small neural network trained on every trial it has run, saved in the browser between runs and exportable. Goal champions are re-scored on fresh missions so their scores aren't flattered. From scratch, 20 minutes reached about 93 % on fresh fully random missions (standard touchdown). Every decision is logged.
- **Realistic test:** every world and ground, wind only on worlds with air, realistic touchdown. Run it any time with a breakdown by world, wind and ground; the manager also shows it alongside its own test, so you can train harder than real use and see how it carries over.
- A mini chart of how flights ended shows in full screen.
- **Compare** flies your best brain and a hand-written PID-style autopilot on the same missions. Under standard touchdown, Claude's world-tour pilot (random world, terrain and wind) lands about 88 % against the autopilot's 95 %; under realistic touchdown the autopilot lands about 61 %.

Every settings tab has a two-tap reset to defaults. Each experiment saves its progress in the browser on each device. Copy a brain to move it between devices.

## Files
- `index.html`: the experiment picker. `race/index.html`, `mines/index.html`, `landers/index.html`: the apps, each a single file.
- `src/race/`: Race Lab simulation (`sim.js`), page source and build script, headless trainers and experiments, pretrained drivers.
- `src/mines/`: Mine Lab engine and learners (`ms.js`), page source and build script, training scripts, Claude's trained brain.
- `src/landers/`: Lander Lab physics, evolution and autopilot (`lander.js`), page source and build script, training script, Claude's three pilots.

## Arena Lab (`arena/`)

A squad of ships learns tactics with **NEAT** (NeuroEvolution of Augmenting Topologies): each brain starts with a few wires, and mutations add connections or split them with new neurons, so the networks grow as they learn. Similar brains form species that compete mostly among themselves, which protects new structures while they tune up.

- The whole population flies together each round against roaming sentry turrets, collecting energy orbs.
- **Goals** sliders set what the squad is rewarded for: collecting, fighting, staying safe, sticking together.
- Four arenas, adjustable sentries, orbs and round length; NEAT settings (population, target species, mutation rates, crossover, stagnation).
- **Brain** tab: the leader's network drawn live, with every species listed. **Charts**: species over time, score, what the squad does, brain size.
- Full screen with keep-screen-on, and progress saved on the device.
