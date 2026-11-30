## 2026-11-30 — RESERVE-AS-SPENT: the strain ratio counts the faction reserve as available (hash-moving)

Authority: rulings §45 (the design and its unanimous canon panel: systems-programmer, formation-expert, historian), §73 (the orphan-drain metric), §117 (the bar), §119 (accepted as BUILT), §125, §126.3, §129, §131 and §132.

**Change (`src/sim/combat/cohesion_drift.ts`).**
- The faction strain ratio behind the manpower-exhaustion cohesion penalty was committed / (committed + available).
- It is now max(0, committed − `strategic_reserves[faction]`) / (committed + available).
- **Why:** overflow collected into the strategic reserve is booked to `committed` (right for the mobilization and population caps), but those men are not spent in the field until the reserve hands them to a brigade.
- **What it touches:**
  - only the numerator changes;
  - the thresholds (RS 0.92, RBiH 0.80, HRHB 0.85; critical 0.97), the reserve and the caps are unchanged;
  - the same ratio gates the reserve's idle-replacement route, so that gate moves with it;
  - it is faction-blind, it reads only saved state, and no GameState field is added.
- **Docs and receipts:**
  - Systems Manual line, per the panel;
  - default-off `[reserve_strain]` receipts (topic `corps_plan`, `reason_code_debug.ts`; the `strategic-reserve-collection` phase in `war_phases.ts`).

**Measured (§132).** Pair rs2 on main 1366d6f7a:
- **Hashes:** hist `f1d1b8b241fa7ef7`, emer `c67d4306bac606f8`.
- **A passes:**
  - consistency (validator #928);
  - strict health, 0 FAIL;
  - non-repeat battles 392 / 380;
  - G2 / G3 / G4 intact;
  - first divergence is the designed effect (HRHB penalty lifted at t16).
- **B is inside:**
  - checkpoints 688/685/680/655 hist and 688/685/681/656 emer;
  - idle raw 42 / 41, Krupa ATTRIBUTED 3, net 39 / 38.
- **C:**
  - hist G1 Lopare at t168 is RED-EXPECTED, inside its standing window;
  - Gojčin fires in neither mode.
- **The Gojčin per-step probe (§126.3, §117 C4)** runs RESERVE's code against main's code from rs2's W160:
  - the decisions are the same t161-165;
  - the first difference is a probe target at w166 hist / w167 emer;
  - neither tree takes Gojčin, so RESERVE does not buy it.
  - The G1 Gojčin standing entries this branch had added are dropped under §89, because no run fires them. The §6 S reading stays on record for freeze D3.
- **Receipts:**
  - orphan-drain inflow over 188 weeks: HRHB 1,955, RBiH 0, RS 0 (§73: men left in the reserve, 0; cleared);
  - RBiH penalty weeks: 148 / 146, against 188 on the committed-only ratio (first lift at t149).
- The readout is in AWWV-coordination `evidence/laneb_s53_20261130/laneb_s53_rs2_readout.md`.

Tests: `tests/reserve_as_spent.test.ts` (new).
