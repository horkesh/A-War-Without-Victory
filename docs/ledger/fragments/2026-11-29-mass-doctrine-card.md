## 2026-11-29 — MASS-DOCTRINE-CARD: the player-facing operation forecast prices fire; the commander's recommendation stays by mass

Authority: orchestrator ruling §75 item 1, the player-facing site (Fable consult 14, memo `fable_consults/14_forecast_gap.md`, appendix B). It was split out of MASS-DOCTRINE (#910) and is not a freeze blocker.

**Change (headless byte-identical; `operation_prediction.ts` is read only by the desktop query functions in `desktop_sim.ts`).**
- `predictAxisOutcome` takes an explicit `firePricing` argument with no default.
- `computeOperationPrediction` returns PRICED numbers: the axis and overall force ratio, losses and predicted outcome, with the attacker's firepower deficit applied, as in the launch estimate and the battle. It also returns the by-mass ratio (`forceRatioByMass`) and the axis `firepowerDeficitMult` beside them.
- The commander's assessment and recommendation read the BY-MASS forecast, which is his doctrine. So `forced_over_objection` is set in exactly the same cases as before, and no played state moves.
- `tests/mass_doctrine_card.test.ts`: both forecasts are requested; the shown numbers are priced; the recommendation equals the by-mass one, and the fixture separates the two (pricing would turn "delay" into "abort"). `tests/mass_doctrine_contract.test.ts`: `operation_prediction.ts` is now the one priced caller on the allowlist. Every bot gate still forecasts by mass.

**What the player sees today.** On main, the live directive card reads only the commander's go/no-go and the rejection reason from `queryDirectiveObjection`; it renders neither the force ratio nor the losses. The numbers are rendered only by the operation planner (`ops_modal/*`), which is parked for the DLC and unmounted. So no mounted surface changes, and the planner shows priced numbers once it is mounted, with no engine change after 1.0.
