## 2026-12-04 — R8 harness: the provisional turn archive waits out a pause-before-combat (tools-only, hash-neutral)

Lane B s87; evidence: `AWWV-coordination/evidence/laneb_s87_20261204/pause_proof.md`.

- **Why:** R8 run 1 (`r8-final2-run1-rbih`, package r8-final2-20261204 from eb31f900b) stopped at turn 12 with "Turn autosave snapshot turn mismatch: expected 12, observed 11". The harness archived the provisional turn-12 autosave right after the advance click.
- **The proof:** the turn-011 autosave from that run, advanced through the packaged `desktop_sim.cjs` with `onPlayerDecisionsPending`, pauses once, with working turn 12 and one RBiH decision (`rbih_minority_retention_1992`). During that pause the renderer reads the paused working state (turn 12) while the canonical autosave stays on turn 11 until the pause resolves (owner decision 2026-11-05). The app behaved as designed; the harness raced it.
- **The change:** `createProvisionalTurnArchiver` in `tools/ui/paradox_local_qa.cjs` defers the provisional archive while the autosave is behind the shown turn, and flushes it at the top of each turn-loop step and after each handled surface. It still fails closed: an autosave ahead of the pending turn, a new turn starting while one is pending, or a pending turn at settlement all throw the mismatch error.
- **Tests:** `tests/paradox_local_qa_harness.test.ts` covers the run-1 sequence (deferred at 11, archived at 12), an unpaused turn, a skipped snapshot, a stuck autosave, and the playTurns wiring.
- **Package bytes untouched:** `tools/` is not in the package. **No sim code changes.**
