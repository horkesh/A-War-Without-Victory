## 2026-11-15 — RF-STRENGTH: corps strength against designed max_personnel (measured; held)

**Premise (main 188w).** Corps judgements divided brigade personnel by the fixed 3,000 cap. ARBiH brigades are designed at about 1,800 and VRS at about 2,000, so none could reach the 70% healthy line of 2,100. Healthy at t188, by cap against by design: RBiH 10 vs 117, HRHB 7 vs 16, RS 0 vs 0.
- Only one site is live on main, the stance matrix's `averagePersonnelFraction`.
- `countHealthyBrigades` feeds only `coordinateMultiCorpsOffensive`, and step 2 overwrites its pre-set.
- The `evaluateOperationProgress` replacement never runs: no general_offensive or strategic_defense op exists in 188w.

**Seats.** corps-army-commander and operations-expert both ruled go: one designed-strength fraction at all four sites (max_personnel when above 0, else 3,000, clamped at 1). Thresholds and absolute-strength measures (force_eval, frontage, attack floors) stay unchanged.

**Measured run.**
- Base: origin/main with #677 and the corps_plan trace, `518de17970af5914`.
- After: `65e12a7bc1453296`. A double run gave the same hash.
- Scores went from 709/709/708/681 to 709/702/698/665.
- `verify_checkpoints` guard BREACHED: Farz/Uragan 95 has 0 of 4 authored receipts, because Maglaj donja bočinja falls at t136.
- Cells: RBiH takes the HVO's Lašva core in t76-87 (Vitez, Busovača ×4, Novi Travnik, Travnik) and RS ground from t113.
- RBiH offensive stance in t1-98 rose from 45 to 151 corps-turns, and RBiH plans in t99-178 from 26 to 43 (3rd Corps 1 to 8, 4th Corps 0 to 8).

**Status.** Held, not merged, pending the orchestrator's disposition.

**Wording.** The retired emergency operation's "post-1.0 design item" wording is removed from the Systems Manual and code comments. Whether a real emergency defence is built waits on the freeze revision's disposition. The merged #683 fragment is unchanged.

Evidence: `C:/Pyrrhic/AWWV-worktrees/_logs/rf-strength-20261115/`.
