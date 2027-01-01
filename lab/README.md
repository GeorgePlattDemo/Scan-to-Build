# D-001 laboratory

Offline machine-engineering experiment. It is not Store, not System, and not a release.

`physicalRelease` is false. A calculated safe stop is not verified physical safety. **NO BLOOD ON WOOD.**

The public files at the repository root are the demonstration Program already links to. This laboratory is `/lab/` and does not replace them.

## Sources read

| Repository | Revision | Role here |
| --- | --- | --- |
| 3d-solutions-program | `76088c6a0a8c8a026f3ae3729baf51484aa17f20` | Governing vocabulary (`docs/DEFINITIONS.md`, STB-DEFINITIONS-2.0) and the proposed supervised-cell trial. |
| new-system | `7a27f64eed0193327c3d6d54ca3085528de38aae` | Customer meaning. `SYSTEM-MASTER.md` is the technical reference. Its predecessor definitions are historical. |
| store-zero | `1d55f06d6998ce38be46f3bc572ec4f7787d9d98` | Adopted specification and manufacturing master. Historical parents and the published verification fixture live here in the record Store One still tests. |
| store-one | `aa56664fbdd90d3d7bfb3f659caf1361df3a2882` | Implemented catalog, `evaluateDefinition`, and the verification fixture. |

Governing requirements are Program definitions and the Store specification. Implemented behavior is `store-one` `core.mjs` at the revision above. The Charlotte brace table and the embedded October 2026 alcove receipt are historical evidence. The second saw and the extra routers in the supervised-cell trial are unresolved proposals.

## What this directory does

Baseline jobs replay a frozen Store parent assignment from [plans/](plans/). The laboratory does not choose those parents. `plan.ts` `planJob` remains only for an explicitly experimental allocation, including the 60-inch conflict study that is not a Store One offering.

The motion model can reproduce Store's predicted ledger. That is a calculation. It is not a measured cycle and it is not physical validation.

Feature error is taken at the operation that makes the feature. A later separating cut does not supply the spot error.

A roller whose X falls inside the board span is geometric overlap. Restraint, contact, and traction are unresolved. Sensitivity fractions are candidate assumptions, not production yield.

## Reproduce

From this directory, Node 22:

```
npm ci
npm test
npm run calibrate
./sim run brace-16 --boards 1 --seed 1
./sim run alcove --boards 1 --seed 1
./sim run brace-16 --boards 1 --seed 1 --candidate config/candidate-tool-x-48.json
./sim run critical-fit-alcove --boards 1 --seed 1
```

`npm run calibrate` prints `REPRODUCED` when the motion model is within 0.5 s of the cited predicted times. On this revision the deltas are numerical noise: 86.51908661063948 s and 86.46953628299116 s.

The browser page is [index.html](index.html). Three.js 0.160.0 is vendored at [vendor/three.min.js](vendor/three.min.js) because the page uses the global build and current Three no longer ships that file. Open it through a local server. After a future merge, `/lab/` would be served beside the public demonstration; the root page stays that demonstration. The page draws the stock from the run ledger, states Datum C on the readout, and keeps geometric roller overlap separate from restraint. Two presets are candidate layouts, not adopted machines: tool X = 48 in (derived time 3.000 s above the Store ledger) and SAW-1 X = 72 in (drawn, not scheduled, time unchanged).

## What the runs showed

These are simulated. None were measured.

The reference-catalog 16 in plan uses `STB-ZERO-SPF-2X4-60-001`. The same request on the store-one base catalog uses `SPF-2X4-8` at a different modeled Q ($10.31 versus $8.62). Machine seconds match. The 60 in parent produces 3 geometric one-roller overlaps. Restraint was not established.

The reference alcove plan is 8 parents and 1115.5446527777765 s, modeled Q $372.19. SELECT-1, same definition, is 10 parents of `S1-STUDY-PINE-1X8-120` and 1310.909097222219 s, modeled Q $379.04. The base catalog refuses that alcove. This laboratory replays whichever plan the job names. It does not pick one.

On the reference alcove, of 1115.545 s, the feed is busy 617.873 s, the tool station 401.494 s, and the saw 96.178 s. SAW-1 and the extra routers stay starved. A candidate X of 72 in on SAW-1 does not change the 16 in time, because no second process is registered.

Moving the tool from the registered 36 in to a candidate 48 in, not adopted, adds 3.000 s to the 16 in calculation. That is index math, not a measured move.

The critical-fit notes (bow, slope, opening) have no separate Store manufacturing request in `inquiries.json`. The laboratory does not invent part lengths for them.

Changing the 16 in part to 17 in and leaving the centered spot at 8 in is refused. The spot is not moved to fit. The 18 in specimen is a different declared angle and a different declared spot, not an automatic rewrite of the 16 in job.

## Still unresolved

Cleanup allowance, the retained-face transform, jerk, real slip, and any commissioned wheel-to-encoder interlock. The 1/32 in screen is the registered linear target used as model policy.

No controller, no Cycle Start, no inspection, no physical release.
