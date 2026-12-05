#!/usr/bin/env bash
# Live Apr 1994 (t104) measurement, November method: live-equivalent-desktop-v1 (pause before combat,
# peace plans answered), bot_equivalent events, production autonomy, historical ops accept;
# 3 factions x historical/emergent = 12 branches (3 at a time, two waves).
# Usage: run_live104.sh <worktree> <label>
WT=$1; LBL=$2; cd "$WT" || exit 2
OUT=runs/calib2_live104_$LBL; mkdir -p $OUT
SHA=$(git rev-parse HEAD); echo "source $SHA" > $OUT/source.txt
for DM in historical emergent; do
  for F in RBiH RS HRHB; do
    D=$OUT/${DM}_$F
    ( node node_modules/tsx/dist/cli.mjs tools/ai_play/desktop_calibration_compare.ts --faction $F --turns 104 \
        --event-policy bot_equivalent --historical-operation-policy accept --autonomy-level production \
        --decision-mode $DM --final-save-dir $D --out $D.json > $D.log 2>&1; echo "exit $?" >> $D.log ) &
  done
  wait
done
echo ALLDONE > $OUT/ALLDONE
