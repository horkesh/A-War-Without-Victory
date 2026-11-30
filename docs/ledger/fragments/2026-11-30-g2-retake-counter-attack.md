## 2026-11-30 — G2-RETAKE: the Farz ownership gate reads the canon retake counter-attack as RETAKE, never green (hash-neutral, tools only)

Authority: orchestrator ruling §138, on lane C s48's trace (AWWV-coordination `evidence/lanec_s48_20261130/lanec48_g2_maglaj_trace.md`).

**Why.** HVO-1993's pair hv2 failed G2 on hist `op:maglaj:gornja_bocinja`. Operation Farz 95 takes it at t180; `rs_1st_armored` retakes it at t182 and `arbih_329th_mountain` at t183, both with no operation.
- Both are the engine's retake-only counter-attack (`evaluateRetakeCounterAttack`, dispatcher `first_handler: "retake"`), which Engine Invariants §6.3 permits: "Counter-attacks to retake a just-lost position are permitted at brigade level".
- The battle record attributes execution-phase operations only, so the retake carries no operation id. G2 (`classifyCombatCapture`) read every operationless capture as a gate.
- Main shows the same exchange on rs2 (Trnovo t72/t73, both modes). G2 does not look at it there only because it is not a Farz cell and it is before t160.

**Change.**
- `tools/lib/capture_provenance.cjs` gains `classifyCaptureWithRetake` and `RETAKE_WINDOW_TURNS` = 2, mirroring `COUNTER_ATTACK_RETREAT_WINDOW`. An operationless capture is `retake_counter_attack` (non-gating) when the cell's previous control event is a COMBAT loss of that cell by the attacker's faction at most 2 turns earlier.
- On a guarded cell (`requireOperationOrigin`), the faction must also have held the lost cell by an operation-owned capture, reached back through any earlier retakes. A cell held from the start or taken without an operation gives `retake_without_operation_origin`, which gates.
- `operationOwnershipGate` uses it, guarded on Farz cells. Each row carries `red`. `verify_checkpoints.cjs` prints a retake as `RETAKE … NOT green`, does not count it as a breach, and adds a `G2 RETAKE` note to the RESULT line. `classifyCombatCapture` and every other caller are unchanged; the §6 eastern provenance block stays fail-closed.

**Tests (written first, 13 red before the code):** `tests/capture_provenance.test.ts` (10) and `tests/farz_receipt_tiers.test.ts` (3, plus `red` on the existing ownership test). hv2's t182 and t183 pass; rs2's Trnovo t72 and t73 pass; a retake outside the window FAILs; an operationless capture with no prior loss FAILs; a non-combat or other-faction loss FAILs; a guarded retake with no operation-owned origin FAILs; a chain through an earlier retake reaches Farz; every other kind is unchanged.

**Measured.** No `src/` change, so no hash moves. Main's verify and the new verify on four runs:
- main rs2 hist and emer (lane B s53 control on main's pins): byte-identical output;
- hv2 emer: byte-identical;
- hv2 hist: only the G2 line changes, from `*** … operationless_or_unattributed (Farz cell) ***` to `RETAKE t183 … lost t182, held by arbih_3rd_corps:Operation Farz 95:t178 from t180 (Farz cell); NOT green`. hv2 still breaches on its G1 rows, which go to the §6 panel (§137.3).
