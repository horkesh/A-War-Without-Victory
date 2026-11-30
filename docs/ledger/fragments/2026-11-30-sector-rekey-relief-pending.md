## 2026-11-30 — SECTOR-REKEY-RELIEF-PENDING: the consistency validator credits a fresh same-corps relief in two more checks (hash-neutral, tools only)

Authority: orchestrator ruling §129, on lane B s52's per-turn probe (AWWV-coordination `evidence/laneb_s52_20261130/laneb_s52_refill_probe.md`). The engine row DESTROYED-HOLDER-REFILL (§125.2) is retired.

**Why.** RESERVE-AS-SPENT's pair rsv1 failed consistency (an engine gate, §117 A) on its final save only. A per-turn probe from W156 reproduces it exactly (`c1ff92e20534dc38`).
- No 1st Krajina sector is empty at t181-187. At t188, `rs_1st_banja_luka` reconstitutes at banja_luka_2. The isolated-pocket guard then keeps a 17-edge Sanski Most / Una pocket with the 1st Krajina; at t187 it had been handed to the 2nd Krajina. The result is a NEW empty sector, `vrs_1st_krajina:0`.
- The 1st Krajina orders two `empty_sector_relief` columns into that sector the same turn. The run ends at t188, so they never execute.
- Engine Invariant 14.9 (T1 intent -> T2 column order -> T3 movement) means no holder can arrive in the turn a sector appears, so the engine acts as designed. It is not §113's class: nobody left the ground; it changed corps.
- The Empty Contested check already credits such a relief (SE7E-h). Undefended Front Subsegments and Adjacent Uncontested did not, so the same sector failed twice.

**Change (`tools/validate_run_consistency.cjs`).**
- **The two checks now apply SE7E-h's test** to the sector's front OSIDs (`getSectorFrontOsids`), narrowed three ways:
  1. the relieving brigade belongs to the sector's own corps;
  2. its movement order or transit into that front is live in the save;
  3. it was ordered no more than `RELIEF_PENDING_MAX_AGE_TURNS` = 2 turns before the save's turn (14.9's latency).
- **The order's age** is read from `brigade_temporal_log.jsonl`: the unbroken run of rows whose `mv_destinations` head into the front, ending at the save's turn. `loadVacateEvidence` now also keeps the last 4 turns of rows (`recent_turn_rows`).
- **A credited relief** prints a non-failing `relief pending by its own corps … (§129)` line.
- **No credit is given in three cases,** and the FAIL stands with a `not credited` line saying why:
  - a stale order (3 or more turns);
  - no log row for the save's turn (age unknown, or a bare save);
  - another corps's order.

**Tests (`tests/validate_run_consistency.test.ts`, written first):**
- rsv1's t188 shape passes both checks;
- with no order, it still FAILs;
- a march ordered 2 turns ago is credited, and one ordered 3 turns ago FAILs as stale;
- another corps's order never exempts;
- a bare save (no evidence) exempts nothing;
- the loader keeps 4 turns of rows.

The six existing exact-shape expectations gain `relief_pending: []`.

**Measured.** No `src/` change, so no hash moves. Old and new validators were run on 22 run dirs:
- only rsv1 hist, its main-code cross-over from W156 (`xo_rsv1_156_hist`) and the probe change verdict, each from 2 FAILs to PASS with 2 `§129` lines;
- every other verdict is unchanged;
- main's pins ir3 and mxa3 (hist and emer) print byte-identical output.

**Registered, not built (§129):** the 2nd Krajina's donorless Una sector (unheld t184-187, passed as `~`) and the brittle isolated-pocket guard. Each opens only if it shows on a main pair or control and moves a checkpoint cell or guard.
