// all battles on given cells (comma list of substrings). usage: <run_dir> <cells>
const fs=require('fs');const [d,c]=process.argv.slice(2);const C=c.split(',');
for(const l of fs.readFileSync(d+'/weekly_report.jsonl','utf8').split('\n')){if(!l.trim())continue;const r=JSON.parse(l);
for(const b of r.battles||[])if(C.some(x=>(b.target_osid||'').includes(x)))console.log('t'+b.battle_id.split(':')[0],b.target_osid,b.operation_name,(b.attacker_brigades||[b.attacker_brigade]).join('+'),'vs',b.defender_brigade,b.power_ratio,b.outcome);}
