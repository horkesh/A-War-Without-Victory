## 2026-11-30 — F1i-1/2: the generic enclave-integrity detector is retired (hash-moving, behaviour-neutral)

Authority: orchestrator rulings §6 (RETIRE `updateEnclaveIntegrity` / `political.enclaves`) and §134.2a (lane A; the pair queues behind HVO-1993, the war cards and P2-F3, §134.6).

**Why.** The step `update-enclave-integrity` wrote `political.enclaves` every turn, and its only reader was itself (the previous turn's record).
- F1i-1: an entry's identity was keyed on `settlement_ids[0]`, so siege duration and integrity reset when that OSID fell.
- F1i-2: the supply component was a constant 0.
- IVP's enclave term has one source, the hand-curated `enclave_resilience` map (§6 F1i, 2026-11-16).

**Change.**
- `src/state/enclave_integrity.ts` keeps only `SARAJEVO_CITY_CORE_MUN_IDS`, `SARAJEVO_PRESSURE_MULTIPLIER`, the two multipliers and `computeEnclaveResilienceFallbackPressure`.
- The detector, its weights, its helpers and the pipeline step are removed (`war_phases.ts`), with the `enclave_integrity` turn-report field.
- `political.enclaves` stays an optional save field until THE RETIRED-FIELD SWEEP; nothing writes or reads it. On a resumed old save it is left as loaded.
- `sarajevo_overrides.integrity_floor` is still accepted and now has no effect (sweep candidate).
- Systems Manual System 5, PLAYER_TURN_GUIDE and PIPELINE_ENTRYPOINTS are updated. Engine Invariants §12.2 is unchanged: F1i-3 owns that gap.

**Tests (written first; `tests/enclave_integrity_retired.test.ts`, 3 red before, 3 green after):**
- the step is not registered;
- the detector export is gone, and the kept exports remain;
- no src write of `political.enclaves` remains.

The detector's own unit tests (`enclave_integrity.test.ts`, the integrity-floor case, the BFS cursor check) are removed with it. The Sarajevo constant inventory is regenerated.

**Measured (§142.4, the shared behaviour-neutral pair with D1-5 and B5-9a; one pair proves all three).** Full saves at w39, w104, w156 and the in-loop t188, in both modes, were leaf-diffed against a control run on the same main. They differ ONLY at `political.enclaves`, `military.political_leaders` and `military.sector_intel.*.*.posture_observed`. No leaf outside those paths differs at any week in either mode.
- **On f14537449 (row B):** 2-22 differing leaves per save, against SEAL-RETIRE's in-loop saves (equal to main's by construction).
- **On ce520ec09 + #937 + SEAL-RETIRE (branch 09d980c2e; the re-pair the orchestrator ruled, SEAL first):** 2-15 differing leaves per save. Pins hist `dd3baf2d1050f91c`, emer `c5580fd26016999b`. `final_save.json` equals the in-loop t188 save byte for byte.
- Checkpoints equal the control's: 688/688/686/655 hist, 688/688/686/657 emer. Consistency 0, strict health 0 in both modes.
- The startup snapshot rebuilt byte-equal on both bases. The hist baseline manifest is re-pinned.
