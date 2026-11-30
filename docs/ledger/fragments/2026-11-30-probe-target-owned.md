## 2026-11-30 — PROBE-TARGET-OWNED: a preparation probe is aimed at the operation's first battle cell, and a resolved probe is always cleared (hash-neutral)

Authority: orchestrator rulings §44, §46, §102 addendum. Operations seat (lane C s42): GO with conditions, from the diff.

**Defect.** `getProbeTargetOsid` returned the first entry of axis 0's launch view. That view keeps every foreign-controlled objective, so the probe could land on an ally's cell or on an RBiH-HRHB cell where combat is blocked. Such a probe earns nothing. On main 5b3e1daaa, Operacija Sjena (RBiH) probed the HRHB-held, combat-blocked `op:busovaca:bare_2` at t99-101 in both modes. An operation without axes probed `objectives[0]` even when it already held it. Latent (c): a probe resolved with gain 0 was never cleared, so `tickPreparation` never ordered another one.

**Change (`src/sim/combat/operation_preparation.ts`).**
- The probe target is `firstContestedAxisObjective` on axis 0's launch view. That is the launch's own first-battle walk: from index 0 (launch resets axes to 0), it skips own, allied and uncontrolled cells, and a combat-blocked lead gives no target (the axis parks there). The walk is extracted as `firstContestedObjective`, and an operation without axes uses it on its objective list. One owner; the estimate and approach readers already use it.
- A resolved probe is cleared whatever its gain.
- No launch-blocking, delaying or cooling rule is added, and no attack path is removed (consult 9's structural test). With no target, no probe is ordered and the op stays on the existing intel_gathering path, which ends at `preparation_max_turns`.
- §44's wording ("at or after the axis's current index", "the capture-credit predicate") is met by the launch's walk. The seat ruled the index-0 walk correct, and the capture-credit test alone would still aim at `bare_2`.

**Tests.** `tests/probe_target_owned.test.ts` (8 cases: captured, allied, uncontrolled and blocked leads; axis and flat ops). `tests/probe_preparation.test.ts`: a gain-0 probe is cleared and re-ordered; no contested objective orders no probe; a failed subordinate probe is re-ordered the next tick. `tests/prim_raw_axis_launch_view_2.test.ts`: the flat-op case now skips its friendly lead.

**Measured.** Pair pto3 on main 33dde2986 reproduces main's pins in both modes (hist `675be331768c5de5`, emer `adc187a0d6850855`), so it is hash-neutral on today's main. With ALLIANCE-HOLDS's head (45cd353b7) underneath, it reproduces ah3's hashes too (`d0814b60130c51e6` / `3a2b390ae310ddb1`). No re-pin, fingerprint or parity change.
