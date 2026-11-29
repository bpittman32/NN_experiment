# Neural network experiments

Small neural networks learning to do things, live in the browser.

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

Each experiment saves its progress in the browser on each device. Copy a brain to move it between devices.

## Files
- `index.html`: the experiment picker. `race/index.html`, `mines/index.html`: the two apps, each a single file.
- `src/race/`: Race Lab simulation (`sim.js`), page source and build script, headless trainers and experiments, pretrained drivers.
- `src/mines/`: Mine Lab engine and learners (`ms.js`), page source and build script, training scripts, Claude's trained brain.
