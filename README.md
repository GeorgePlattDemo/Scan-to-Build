# D-001 laboratory cell twin

Modeled, not measured. `physicalRelease` is false. This is not a machine release, not controller code, and not a claim that a time was measured on a saw.

The question this repository answers is what the registered D-001 cell can produce, how accurately, and where it fails, using only the numbers the source repositories actually published. If a value was not registered, it stays null. Nothing in `src/` is tuned to hit a published second.

## Run it

Node 22 or newer.

```bash
npm ci
npm test
npm run calibrate
./sim run brace-16 --boards 20 --seed 1
./sim run alcove --boards 1 --seed 1
./sim run brace-16 --boards 40 --seed 11 --variation config/sensitivity.json
./sim run brace-16 --boards 1 --seed 1 --fault slip
```

`sim run <job> --boards N --seed S` is deterministic for a given seed. Jobs are `brace-16`, `brace-18`, `alcove`, and `brace-16-store-zero-parent` (a conflict study, not a Store One offering).

Each run writes `out/<job>-seed<S>.json` and a one-page `out/<job>-seed<S>.html` report. The same JSON replays in [index.html](index.html). GitHub Pages stays on `/` because that page replaced the old placeholder instead of being deleted. Open the site, or any static server on this folder. A `file://` open cannot fetch the samples; use the file picker.

Faults: `slip`, `lost-contact`, `saw-stall`, `missing-board`, `operator-stop`. Each one ends in `FEED_HALTED_TOOLS_RETRACTED_SPINDLE_OFF` with an operation id, a machine pose, and a stop reason. A lost Datum C is rejected. Automatic travel back to the saw after that loss is not registered, so the twin does not invent the move.

## Calibration

Variation off, one board, seed 1. Time comes from the trapezoid in Store One `core.mjs` (`d = 0 → 0`; `d ≥ v²/a → d/v + v/a`; otherwise `2√(d/a)`) and the registered velocities, accelerations, allowances, and the saw feed `rpm · teeth · chipLoad · finishFactor / 60`. Jerk is null, so the profile stays trapezoidal. There is no hidden constant aimed at the published second.

| Job | Derived | Cited | Delta | Gate (±0.5 s) |
| --- | ---: | ---: | ---: | --- |
| brace-16 | 86.519087 s | 86.51908661063948 s (published 86.52 s) | 0.000000 s | pass |
| brace-18 | 86.469536 s | 86.46953628299116 s (published 86.47 s) | 0.000000 s | pass |

Citations live in [config/calibration-targets.json](config/calibration-targets.json). The simulator does not read those seconds back as its answer. CI runs the tests and both cases on every push.

With the unregistered sensitivity file on, seed 11, 40 boards, the occupied time is no longer that nominal cycle. The 16 in run occupied 1820.740 s and the 18 in run occupied 1816.283 s, because most boards stop early. Yield on both was 3/80. That shift is a sensitivity result. It is not a measurement of a built cell.

## What is modeled, what is known, what is unknown

**Modeled.** Station positions, stock, kerf, motion, allowances, saw feed, spot plunge, router feed, and the nominal cycle are copied from Store One `14-manufacturing-core/core.mjs`, with the same statements in `store-zero/STORE-ZERO-MASTER.md` §6.2 and §8.2. Every number in [config/cell.json](config/cell.json) carries the file it came from. The catalog in [config/catalog.json](config/catalog.json) is the Store One base boards plus SELECT-1. Cherry in that file is `offered: false` and is not planned.

**Known as a document, not as a measurement of this cell.** The Charlotte brace table states 86.52 s and 86.47 s. Those are predicted processing cycles in that report. This twin reproduces them from the motion inputs. It does not turn them into measured times.

**Unknown, and left unknown.**

- Cleanup allowance beyond the 0.125 in reference kerf. Null.
- The retained-face versus kerf transform. Unregistered. Datum capture is the nominal event the core already had. It is not an inspected face.
- Jerk. Unregistered (§5.6). An S-curve runs only if a finite jerk is passed in. The registered cell does not pass one.
- Bow, crook, width scatter, and slip rate. Not registered. They run only from [config/sensitivity.json](config/sensitivity.json), which is marked `UNREGISTERED_SENSITIVITY`.
- A commissioned wheel-versus-encoder stop threshold. The twin uses the registered linear target of 1/32 in as a model policy. That is not a commissioned interlock.
- Second saw X, and the second and third router X. The trial allows them. The adopted core does not give them a position. They are not drawn at zero and they are not assigned.
- Wheel X = 30, 200 mm, 3600 steps (§6.9). Historical nominal station. Not an adopted timing input.
- The 1755 rpm nameplate in §6.9 is not substituted for the modeled 1800 rpm.

## Conflicts, and which side won

The repos win when they disagree with a summary.

- The trial describes two miter saws and up to three routers. `core.mjs` registers one saw at X = 0 and one tool station at X = 36, shared by the spot drill and the router. Rollers are at 24 and 48. SAW-1, ROUTER-2, and ROUTER-3 stay unassigned.
- Store Zero's brace parents are 60 in and 72 in. Store One's executable catalog selects SPF-2X4-8, 96 in. Unused parent length does not change brace occupancy when the parent is not routed, so both stories produce the same 86.519 s. The remnant does change. `brace-16-store-zero-parent` keeps the 60 in specimen as a conflict, not as catalog stock.
- `store-one/C3-FOLLOW-ONE-JOB.md` says the 18 in cycle is 86.7691 s. Current `core.mjs` returns 86.46953628299116 s. This twin follows the executable model and records C3 as stale.
- The face convention `NOMINAL_C_REBASE_AFTER_LONGITUDINAL_KERF_ALLOWANCE` is what the core runs. The physical retained face is still unregistered.
- Square ends use finished length because the angle is zero. The only registered nonzero datum is `long-point-to-short-point`, which consumes `L + W·tan(θ)`. `long-long-outer-edge` consumes finished L. No other datum is interpreted. Longitudinal kerf is 0.125 in, not `kerf/cos(θ)`.

## What this tells the D-001 build

These five are what the runs actually did. They are not a punch list for a machine that is ready.

1. **One roller is already off the board in the nominal geometry.** The 16 in brace, variation off, records 1 one-roller screen: the first spot is indexed to C = 28, and the roller at 24 is behind Datum C. The 60 in conflict parent records 3. The alcove records 14. Slip is zero in that nominal model, so the cycle continues. Put the unregistered sensitivity file on (seed 11, 40 boards) and the same braces yield 3 conforming parts out of 80. Rejects were lost reference (37) and lost contact (40). Parts per 8 h fell from 665.7 (16 in) and 666.1 (18 in) to 47.45 and 47.57. The nominal model is not evidence that a one-roller state will hold the stick.

2. **The second saw and the extra routers do not make parts.** Their X is unresolved, so each is starved for the whole makespan (86.519 s on the brace, 1310.909 s on the alcove). The registered cycle is one board on one feed. Both rollers are that one feed. A second saw, even if someone later assigns it an X, is not a throughput result of this twin.

3. **On the alcove the saw is the quiet station.** Ten parents, 14 parts, 1310.909 s, yield 1.0 when variation is off. FEED is busy 744.393 s and idle 566.516 s. SAW-0 is busy 105.022 s. TOOL-36 is busy 461.494 s. Of the feed time, 600 s is the registered handling: 36 s to load and 24 s to release, ten times. The long tool occupancy is the router walking the remaining parent at the registered 48 in/min. Adding saw capacity does not move this job.

4. **A 72 in upright does not share a parent, and a 96 in parent would not hold it.** Usable length is parent − 0.125 in reference kerf − 24 in minimum retained length. On the 120 in select pine that Store One offers, that is 95.875 in. One 72 in upright plus its 0.125 in separating kerf is 72.125 in, so the planner puts each upright on its own parent and leaves a 47.75 in remnant. Two do not fit. A 96 in parent would offer 71.875 in, which is short of 72.125 in. This catalog does not offer that 96 in select 1×8, and the twin does not invent it. The four uprights in the run are four separate 120 in boards.

5. **Most of the famous 86 seconds is not cutting, and the rest is not a measurement.** Load plus release is 60 s of the derived 86.519 s. The ±1/32 in screen, the spot depth, and the cycle time are model outputs under registered inputs. Cleanup length, jerk, the retained face, and the real slip rate are still open. `physicalRelease` stays false.

A spot in this cell is a 3/16 in, 118° cone at the registered full-diameter depth. It is not a finished hole. Definitions 2.0 is the vocabulary: modeled is not measured, a refusal has a name, and a feature is not moved to make a job fit.

## How the model is put together

- [config/cell.json](config/cell.json) is the station registry. `src/model.ts` refuses a missing citation and refuses to assign a station whose X is null.
- [src/motion.ts](src/motion.ts) is the trapezoid, plus an S-curve only when jerk is finite.
- [src/cycle.ts](src/cycle.ts) follows Store One `boardCycle`: load, reference cut, nominal Datum C, edge preparation, spots, separating cuts, release. Pose Y/A/Z carries from one parent to the next, the way that engine does. A new stick reseats C.
- [src/plan.ts](src/plan.ts) nests a package onto the cheapest, then shortest, offered SKU that can hold it. Parts keep their length. An unknown operation is refused.
- [src/run.ts](src/run.ts) is the discrete-event pass. One event charges one resource. The other registered resources are idle during that event, not busy in parallel. Unassigned stations are starved for the makespan. Slip, if a sensitivity file is loaded, moves the board relative to the roller. Disagreement past 1/32 in stops the board. Sub-threshold slip can add a correction move whose time is still the motion math. The disagreement itself is not wiped by that correction.
- Length identity, checked by the tests: part envelope + kerf + remnant + scrap = parent. Scrap is zero on these jobs. Uncut wood stays in the remnant. No part is marked conforming while Datum C is invalid.

Shift length is 28,800 s, a study definition for parts per shift. It is not Store's 600 productive hours per year.

## Dependencies

- `typescript` — strict checking, `noUncheckedIndexedAccess`, no `any`.
- `tsx` — runs the CLI and the tests without a separate emit step.
- `@types/node` — types for the file and path calls.

Three.js r170 is loaded by the replay page from a CDN. It is not a package dependency. The cell model does not import a graphics library. The page needs a browser, and a network on first load unless that script is saved beside it.

## Tests

`npm test` asserts the motion identities, the length datum, conservation, no conforming part after a lost Datum C, no resized part, the same seed twice, refusal of an unregistered operation or an angle past 45°, and that `src/` does not contain the published brace seconds. `npm run calibrate` is the gate above.

## Provenance

Built from `3d-solutions-program` (`docs/DEFINITIONS.md`, `SUPERVISED-LABORATORY-CELL-TRIAL.md`, the Charlotte brace table), `store-zero/STORE-ZERO-MASTER.md` §6.9 and §8.2, and the Store One core, catalog, and brace definition. Those repositories are not modified by this branch. Older Scan-to-Build commits stay on `main`. The previous README, `index.html`, and the two PDFs were the placeholder this branch replaces.
