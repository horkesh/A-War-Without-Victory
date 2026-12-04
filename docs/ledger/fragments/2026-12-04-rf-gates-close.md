## 2026-12-04 — RF-ENGINE-FREEZE and RF-CALIBRATION-RESIGNOFF close (docs only, hash-neutral)

- **Rulings:** §203.3 and §203.4. Lane B s82.
- **RF-ENGINE-FREEZE closes.** The engine froze at tag `engine-freeze-20261202` on aebd6c257 (§174), recorded in the roadmap §4.1 register. The 188-week hash on main is now final: a change that moves hist or emer needs the owner's OK.
- **RF-CALIBRATION-RESIGNOFF closes** at main 112fbf23b (#955, the calibration exit).
  - The 712-scale clause is superseded by raw scores (§170) and B (Fable consult 25 §5; #955).
  - The other clauses are met: guards, 0 consistency failures, strict health PASS, and pins and fingerprint recorded with the reason.
  - The last clause, live = headless for RS and HRHB, is measured here.
- **Live parity on 112fbf23b**, using lane B s78's RBiH a2 harness:
  - `tools/ai_play/desktop_calibration_compare.ts --turns 188 --autonomy-level 2 --reload-at 20,104,170 --historical-operation-policy accept`;
  - hist runs `--event-policy defer --decision-mode historical`; emer runs `--event-policy bot_equivalent --decision-mode emergent`;
  - each run is compared by `tools/ai_play/full_save_parity.cjs` against its own headless save and against the scenario runner's `save_w188`.
  - The runner pair on the same tree lands on the pins: hist `a0eb0cc6afa217b0`, emer `8fbae11e973f14f2`.

| Faction | Mode | Exit | Headless / player | Runner w188 / player |
|---|---|---|---|---|
| RS | hist | 0 | 0 paths | 0 paths |
| RS | emer | 0 | 0 paths | 0 paths |
| HRHB | hist | 0 | 0 paths | 0 paths |
| HRHB | emer | 0 | 0 paths | 0 paths |

- **Entrypoint check:** every run's `entrypoint_source_sha256` equals `git show 112fbf23b:<file>`:
  - `desktop_sim.ts` 8378eeba…
  - `turn_pipeline.ts` 8d1f5562…
  - `desktop_calibration_compare.ts` 03bd6b51…
  - `scenario_runner.ts` 30c70c4c…
- RBiH a2 was measured at s78 on the same sim tree (0 paths in both modes).
- **No code or data changes.** Only `docs/open_gates.yml` and this fragment.
