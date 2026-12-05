#!/usr/bin/env bash
# usage: score104.sh <label> [worktree] : Apr 1994 (t104) score of headless 104w + 12 live branches,
# mismatch sets, live==headless check, strict health at 104w, battle counts (without repeat probes).
L=$1; WT=${2:-C:/Pyrrhic/AWWV-worktrees/calib2-apr1994-prep}; cd "$WT" || exit 2
C=tools_apr94/cells_at.cjs; P=data/source/calibration/painted_control_apr1994.json; J=data/source/calibration/painted_control_jan1993.json
H=$(ls -d runs/calib2_h104_$L/*/ | head -1)
node $C $H/final_save.json $P 104 --jan $J > runs/${L}_h104.cells; echo "headless $(head -1 runs/${L}_h104.cells)"
tail -n +2 runs/${L}_h104.cells | cut -f1 | sort > runs/${L}_h104.ids

for f in $(find runs/calib2_live104_$L -name 'final_save*.json' | sort); do
  node $C $f $P 104 > $f.cells; echo "$f $(head -1 $f.cells)"; tail -n +2 $f.cells | cut -f1 | sort > $f.ids
  if diff -q runs/${L}_h104.ids $f.ids > /dev/null; then echo "   == headless set"; else echo "   DIFFERS:"; diff runs/${L}_h104.ids $f.ids | grep '^[<>]' | sed 's/^/     /'; fi
done
echo "distinct mismatch sets (live + headless): $( (md5sum < runs/${L}_h104.ids; for f in $(find runs/calib2_live104_$L -name '*.ids'); do md5sum < $f; done) | sort -u | wc -l)"
echo "jan1993 on headless: $(node $C $H/final_save.json $J 39 | head -1)"
# No 104w thresholds exist: use the 188w bars. On a 104w run only the two "no apr1995/oct1995 checkpoint" lines may fail.
node tools/engine_health_gate.cjs $H --horizon 188w --strict > runs/${L}_health104.txt 2>&1
grep '\[FAIL\]' runs/${L}_health104.txt | grep -v -E 'checkpoint_(apr1995|oct1995) run emitted no' > runs/${L}_health104.fails
if [ -s runs/${L}_health104.fails ]; then echo "health: FAIL"; cat runs/${L}_health104.fails; else echo "health: strict 188w bars PASS (bar the two unemitted later checkpoints)"; fi
node - $H <<'NODE'
const fs=require('fs');const d=process.argv[2];let b=0,bnp=0;
for(const l of fs.readFileSync(d+'/weekly_report.jsonl','utf8').trim().split('\n')){const r=JSON.parse(l);for(const x of r.battles||[]){b++;if(!/^probe_/.test(x.operation_name||''))bnp++;}}
const s=JSON.parse(fs.readFileSync(d+'/final_save.json','utf8'));let f=0;for(const e of s.political.control_events)if(e.turn<=104&&e.mechanism==='combat')f++;
console.log('battles',b,'without probes',bnp,'combat flips',f);
NODE
