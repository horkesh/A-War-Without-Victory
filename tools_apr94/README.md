# tools_apr94 — April 1994 (t104) calibration step tools (calib2 apr1994 prep)

Plan: `AWWV-coordination/handovers/calib2_apr1994_plan.md`. Run from a lane worktree with these files copied in.

- `bash tools_apr94/step104.sh <label> "$PWD"` (background, ~11 min): headless 104w, then 12 live saves
  (`run_live104.sh`: desktop_calibration_compare --turns 104, bot_equivalent, production autonomy,
  historical/emergent × RBiH/RS/HRHB, each run writes player + headless saves). Timings in runs/<label>.timing.
- `bash tools_apr94/score104.sh <label> "$PWD"`: scores, per-save diff vs headless, distinct sets, Jan 1993 on the
  same headless save, strict health (188w bars minus the two later checkpoints a 104w run cannot emit), battles.
- `cells_at.cjs <save> <painted> <turn> [--jan <painted_jan1993>]`: any-turn scorer with op attribution, region, kind.
- Diagnostics: op_diag, faction_ops, cell_battles, pair_battles, front_flips, brig_track, nbr_at, injwarn,
  alliance_tl, save_turn, turn_probe (each documents its usage on line 1-2).
Read-only on game state; nothing here is loaded by the sim.
