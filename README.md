# ARUS — The Tidal Delta Maze

[![make.fun · best-maze-game-20261212-1200](https://make.fun/badge/best-maze-game-20261212-1200.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![rank](https://make.fun/badge/best-maze-game-20261212-1200/Kamprett92/best-maze-game-20261212-1200/rank.svg)](https://make.fun/bounty/best-maze-game-20261212-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![reward](https://make.fun/badge/best-maze-game-20261212-1200/Kamprett92/best-maze-game-20261212-1200/reward.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)

Sail a little outrigger *jukung* through three mangrove deltas. The channels
are the maze and the banks are the walls — but the water will not sit still:
sluice gates swing open and shut with the tide in two alternating sets
(amber, then teal), currents carry your hull an extra stroke, and channel
crabs patrol their own stretches and snap you for +10 seconds. Your
parchment **Sailor's Chart** fills in only where you have actually sailed,
so the map is a record of your run, not a gift. Gather every brass conch to
unbar the lighthouse gate, then run for the rotating light. Every run is
timed and counted — seconds, strokes, pearls, chart percentage — across
three widening deltas (Muara Kecil, Muara Lebar, Muara Agung) with par times
and a final rank from Patient Fisher to Admiral of the Delta.

## How to play

- **WASD / arrow keys** — sail one channel at a time (hold to keep going).
- **Mouse click** — click any visible channel and the boat charts a course
  through water that is open *right now*; a turning tide cancels the course.
- **P** pause · **R** reset the delta · **M** mute · **H** help.
- The compass (top-left) always points at the lighthouse; the header counts
  time, strokes, conches, pearls and charted percentage, and the tide dial
  warns which sluice set is shut and when it swaps.
- Pearls are optional score. Conches are not: the lighthouse stays barred
  until you hold them all. A crab touch costs 10 seconds and your course.

## Run it

Static files, no build step, no network:

```sh
node serve.ts          # serves game/ at http://localhost:8080
```

Or open `game/index.html` in a desktop browser. Screenshot staging frames:
`?shot=start|play|map|end&seed=20261212` (see `shots.json`).

Hand in the entry (copies `game/` + `screenshots/` out and writes
`dossier.json` via the vendored make.fun library):

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

## How it is built

- `game/src/maze.js` — seeded braided-maze generation (extra loops so a shut
  sluice never makes a delta unsolvable), BFS pathfinding, item scatter.
- `game/src/main.js` — game state, tide-gate simulation, crab patrols,
  currents, canvas rendering (channels, mangrove banks, chart minimap that
  inks in explored water, lighthouse beam, compass), input, screenshot
  staging.
- `game/src/audio.js` — synthesized WebAudio: water lap, paddle knocks,
  pearl chimes, conch horn, sluice groans, fanfare. No audio files.
- `main.ts` / `serve.ts` — Node 22 standard library only.
- `vendor/makefun-game.ts` — copied from the competition kit unchanged.

Original idea, art, sounds and names; MIT licensed (see `LICENSE`).
