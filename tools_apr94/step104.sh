#!/usr/bin/env bash
# usage: step104.sh <label> [worktree] : headless 104w first (2-3 min), then 12 live branches to t104,
# with wall-clock timings in runs/<label>.timing and a .done marker. Score with score104.sh <label>.
L=$1; WT=${2:-C:/Pyrrhic/AWWV-worktrees/calib2-apr1994-prep}; cd "$WT" || exit 2
T=runs/$L.timing; echo "start $(date -u +%FT%TZ)" > $T
node node_modules/tsx/dist/cli.mjs tools/scenario_runner/run_scenario_with_preflight.ts --scenario data/scenarios/apr1992_definitive_188w.json --weeks 104 --unique --out runs/calib2_h104_$L > runs/calib2_h104_$L.log 2>&1; echo "h104 exit $?" >> runs/calib2_h104_$L.log
echo "h104_done $(date -u +%FT%TZ)" >> $T
bash tools_apr94/run_live104.sh "$PWD" $L > runs/live104_$L.out 2>&1
echo "live_done $(date -u +%FT%TZ)" >> $T
echo STEPDONE > runs/$L.done
