## 2026-11-30 — D1-5 / SE11: observed "offensive prep" is local to the observing OG (hash-moving, behaviour-neutral)

Authority: orchestrator rulings §134.2c and §142.2 (pre-freeze, under §142.4's shared behaviour-neutral pair with F1i-1/2 and B5-9a).

**Why.** `computePosture` (`src/sim/combat/sector_intel.ts`) marked EVERY enemy sector `offensive_prep` whenever its corps ran any attack, feint or probe anywhere. rs2 showed 24 such labels at w104. `posture_observed` lives in `military.sector_intel`, which is not transient, so it is in the final hash, but no sim code reads it (UI only).

**Change.** `computePosture(friendlySector, enemySector, state, confidence)` returns `offensive_prep` only for an operation that `isOperationOppositeSector` finds opposite the observing OG. This is the same test SE4 gave `offensive_signs` on 2026-11-13.

**Tests (`tests/sector_intel_posture_local.test.ts`, written first; 3 red before, 3 green after):**
- an operation aimed elsewhere reads `defensive`;
- an operation aimed at the OG's ground reads `offensive_prep`;
- `entrenched` and `unknown` are unchanged.

**Measured:** pending, in the shared pair. It passes if final saves differ only at `political.enclaves`, `political_leaders` and `sector_intel[*][*].posture_observed` (§142.4).
