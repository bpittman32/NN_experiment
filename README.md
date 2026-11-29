# Race Lab

Small neural networks learn to drive race cars by evolution. Each car sees the track only through distance "eye" rays plus its speed, turn rate and sideways slip; no map.

**Play:** https://bpittman32.github.io/NN_experiment/

On a phone or tablet, use the browser's Share → Add to Home Screen to get an app icon.

## What you can change
- **Brain:** 1–3 hidden layers, neurons per layer, neuron type (tanh, ReLU, leaky ReLU, sigmoid, sine, step), memory neurons, one combined gas/brake output or separate pedals, optional handbrake output. Live view of the leader's neurons firing.
- **Car and conditions:** simple or drift physics (separate front and rear tire grip, rear-wheel drive, weight transfer), engine, brakes, drag, steering speed and lock, tire grip, dry/wet/ice, track width, oil patches, random road conditions every generation or every 5.
- **Training and scoring:** reward for speed, penalties for twitchy steering and wall brushes, tournament/roulette/top-25% selection, crossover type, mutation rate and size, shrinking mutations, elites, time limit, laps.
- **Maps:** nine hand-built circuits plus a random track generator, with optional rotation on a timer.

Controls are grouped into tabs: Charts, Live, Track, Car, Brain, Training, Drivers and Records. Turn on any number of charts at once (distance, best lap, cars finishing, score, how runs ended, brain diversity, leader speed) over the last 50, 200, 1,000 generations or all.

Best times are kept per named map (stock and any setup), with the record-holding brain so you can watch it.

Progress, settings and best times save in the browser on each device. To move a trained car between devices, use **Copy best brain** and **Load pasted brain**.

## Files
- `index.html`: the whole app in one file.
- `src/sim.js`: simulation, physics, network and evolution. Runs in the browser and in Node.
- `src/template.html` + `src/build.py`: the page source; `python3 build.py` inlines `sim.js` and the trained drivers into `index.html`.
- `src/train.js`, `src/train_rot.js`, `src/test*.js`, `src/exp.js`: headless training and experiments with Node, e.g. `node train.js kidney 80 2 brain.json`.
- `src/brain_*.json`: the four pretrained drivers.
