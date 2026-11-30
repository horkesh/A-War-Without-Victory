## 2026-11-30 — LEDGER: CHECKPOINT_ATTRIBUTED in the engine-health gate, and Operation Donji Vakuf on IDLE_ATTRIBUTED (hash-neutral, tools only)

Authority: orchestrator ruling §133, adopting Fable consult 18 (AWWV-coordination `fable_consults/18_bar_drift_hvo.md`), appendix A, B7. It also rests on §117, §120 and §126.1.

**Why.** §117 B's nets were derived on a main that held five cells and four idle weeks only through a defect.
- The cells are the four 1992 Donji Vakuf cells and Veliki Badić.
- All were ruled defect-bought (§117 / Fable 17 item 1, §120, §126.1).
- When DIGIN and MULTI-AXIS A fixed those defects inside the band, nothing took the cells and weeks out of the nets.
- So main walked to the edges: jan1993 693 → 688 (the floor), and idle net 36 → 40 (the ceiling).
- B7: readings main gave up to a fix are listed, not scored, whether or not their PR needed B4 to pass. No number in the bar changes.

**Change.**
- **`tools/lib/checkpoint_attributed.cjs` (new):** the dated `CHECKPOINT_ATTRIBUTED` list, shaped like `IDLE_ATTRIBUTED`: `{ cell, mode, checkpoints, controller, ruling, pr, mechanism, recorded }`.
  - `splitCheckpointAttributed` adds one to a checkpoint's reading for each listed cell the run misses there with the listed controller.
  - A listed cell that the run matches adds nothing and is reported unused (§89).
  - A miss with another controller, or a cell the reference does not score, adds nothing and is reported.
  - Unlisted cells are never examined.
  - `controllersAt` replays the flip log exactly as `verify_checkpoints.cjs` does.
- **The entries:** the four Donji Vakuf cells (`donji_vakuf_2`, `jemanlici`, `korenici`, `oborci_2`) and `bosanska_krupa:veliki_badic`.
  - They apply at jan1993, apr1994 and apr1995, both modes, where the run shows RBiH.
  - Čardak is jitter (§131) and is never listed.
- **`tools/lib/idle_attributed.cjs`:** adds Operation Donji Vakuf (`vrs_1st_krajina`), weeks 37, 39, 40 and 41, both modes (§120: one cause with its cells, B5).
- **`tools/engine_health_gate.cjs`:** each gated checkpoint, and `matched_osids` (the October checkpoint), is checked on its NET.
  - It prints raw, ATTRIBUTED (never green) and net, and lists each attributed, unused, other-controller or unscored cell.
  - Attribution applies only to checkpoints the band gates, so the 40w band has none.

**Tests (first).** `tests/checkpoint_attributed_contract.test.ts` (new):
- a listed miss adds one;
- a match adds nothing and is flagged;
- an unlisted miss adds nothing;
- a net of 687 still fails;
- main's jan1993 reads raw 688, attributed 5, net 693;
- the flip-log replay, malformed entries, the Donji Vakuf idle rows (net 36 on main's path), and the gate wiring.

`tests/idle_attributed_contract.test.ts` now lists both ops.

**Measured, on real runs (no `src/` change; hashes unchanged):**
- **Main's pair sp2** (lane C s47, main 1366d6f7a):
  - jan1993 net 693, apr1994 690, apr1995 685 / 686 (each raw + 5);
  - idle raw 43, attributed 7, net 36, both modes.
- **Row B's rb1:**
  - jan1993 net 692 / 692, apr1994 692 / 690, apr1995 688 / 685;
  - idle net 31 / 29.
- **RESERVE's rs2:** jan1993 693 / 693; idle net 35 / 34.
- A 40w run attributes nothing.
- CI's 188w fast-skips this tools-only change; its pin stays main's.
