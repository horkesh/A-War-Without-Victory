## 2026-11-29 — HOME-DISTANCE-FRESH: the home-distance cache is derived before its first reader in the turn and on load; a resumed save plays the uninterrupted war

Authority: orchestrator ruling §100 (lane B s45's root cause, coordination 45de5d1). The class is FRESH-COUNT's (§75): a transient field read stale or absent across a save.

**Defect.** `state.military.home_distance_cache` is transient (never saved). `distribute-brigades-to-front` reaches it through D3 contact relief (`relieveContactCells` → `defenderPowerAtCell` → `computeDefenderPower` → `getHomeDistanceMultFromCache`). That step runs before the turn's first `refreshHomeDistanceCache`, which is in `compute-sector-combat-ratings`. So an uninterrupted run read last turn's cache, and a run resumed from a save read none (multiplier 1.0). The desktop `loadStateFromPath` also rated sectors with no cache.

**Change.**
- `src/sim/combat/home_distance.ts`: `refreshHomeDistanceCacheOnState(state, adjacency)`, the one writer of the field (war phase only).
- `src/sim/turn_phases/war_phases.ts`: `refreshHomeDistanceCache` uses that writer, and `distribute-brigades-to-front` calls it before distributing.
- `src/desktop/desktop_sim.ts`: `loadStateFromPath` derives the cache from `buildOsidAdjacency(edges)` before its ratings. That is the map the pre-combat spatial context holds. A root with no edges leaves the cache absent.
- Tests:
  - `tests/home_distance_fresh.test.ts` (new).
  - `tests/desktop_load_sector_ratings.test.ts` derives and asserts the cache. It is red without the load change.

**Audit.** Every reader of every `TRANSIENT_MILITARY_STATE_FIELDS` entry was checked against that turn's first writer. The only in-turn early reader is the one above. The other fields' readers run after their writers. The `unresolved_sector_brigades` journal baseline in partition is captured consistently and has no effect on output. The UI readers are display-only.

**Measured** on main 4f9828c30.
- A run that drops every transient field at EVERY turn start (`stripprobe.mts`) ends on hist `49641359d001f0c7` against the pin `533f85e1030bab74`. Emergent matches the pin.
- With the fix:
  - The 188w pair ends on main's pins in both modes (hist `533f85e1030bab74`, emer `a1172a0ddf37ff0c`). On the uninterrupted path, the fresh cache equals last turn's, so nothing re-pins and the fingerprint is unchanged.
  - Saves at w20, w104 and w170, continued, equal the uninterrupted hash in both modes.
  - The strip probe equals the pins in both modes.
  - Consistency, strict health, Washington and verify pass in both modes.
- No history moves.
