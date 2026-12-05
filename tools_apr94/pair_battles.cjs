// battles where attacker faction A hits defender faction B. usage: <run_dir> <A> <B> [t0] [t1]
const fs=require('fs');const [d,A,B,a,b]=process.argv.slice(2);
for(const l of fs.readFileSync(d+'/weekly_report.jsonl','utf8').split('\n')){if(!l.trim())continue;const r=JSON.parse(l);
for(const x of r.battles||[]){const t=+x.battle_id.split(':')[0];if(a&&t<+a)continue;if(b&&t>+b)continue;
if(x.attacker_faction===A&&x.defender_faction===B)console.log('t'+t,x.target_osid,x.operation_name,(x.attacker_brigades||[]).join('+'),x.power_ratio,x.outcome);}}
