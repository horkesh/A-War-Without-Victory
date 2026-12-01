## 2026-12-01 — PLANNER-LOCKOUT with MISTRAL-STAGING-FEDERATION and ANCHOR-GARRISON; validator relief window follows the march ETA (hash-moving)

Authority: orchestrator rulings §158-§165; Fable consults 20 (the must-fix), 21 (ANCHOR-GARRISON) and 22 (the landing). Seats: corps-army-commander and operations-expert (lockout, ANCHOR-GARRISON); operations-expert and historian (Mistral staging); sector-expert and scenario-harness-engineer (the validator).

**Change.**
- **PLANNER-LOCKOUT** (§158): `createOpportunityPlan` no longer plans an objective under the corps planner's own lockout. Before this, a corps could re-plan the same locked cell every cycle and never attack it.
- **MISTRAL-STAGING-FEDERATION** (§159(a), §160.2): Mistral 1, Mistral 2 and Cincar Phase 2 accept a Federation-held staging cell (RBiH or HRHB) once `washington_signed` holds and the alliance is at least 0.50 (`src/sim/combat/federation_held_anchor.ts`).
- **ANCHOR-GARRISON** (§161): the operation roster draw defers a brigade standing on one of the operation's own `pocket_survival_osids` when it is the strongest deployed line brigade of its faction there. It uses the sole-defender gate's exemption and floor re-admission.
- **Validator** (`tools/validate_run_consistency.cjs`, §162 c3): a same-corps relief is credited while its order age is within the 2-turn latency plus the march ETA, capped at `RELIEF_MARCH_MAX_ETA_TURNS` = 30, the engine's relief reach bound. A moving own donor no longer denies the fresh-flip exemption.
- **Pins only** (§162.6, c2-iii): a relief whose cells left the corps's sectors is not renewed, and canonicalize's brigade-count arbitration.
- **Deferred to D4:** RELIEF-POOL-IN-TRANSIT (c1a, §165) and HOME-RECALL-DEAD-LETTER (c1b, §164).

**Measured (pair pl2, 2c6721143, against main 45e40fca7):**
- Checkpoints hist 688/687/684/641, emer 688/688/680/639.
- Idle net 39 / 35. Non-repeat battles 409 / 396.
- Verify intact in both modes. Bihać held every turn. Mistral 1/2 launch (t160 / t175). No G1.
- §135.2: 0 paths in both modes.
- The validator reads 0 consistency fails on pl2's t188 saves in both modes.

**Pins: hist `2b48fac182cd2797`, emer `5c4ad1a88a843b0a`.** The hist manifest is re-pinned; the structural fingerprint is unchanged (`26d410251c7fd879`).
