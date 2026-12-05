// distinct operations of a faction's corps in a turn range with phase/end rule. usage: <run_dir> <corps-prefix> [t0] [t1]
const fs=require('fs');const [d,c,a,b]=process.argv.slice(2);const seen={};
for(const l of fs.readFileSync(d+'/weekly_report.jsonl','utf8').split('\n')){if(!l.trim())continue;const r=JSON.parse(l);const t=r.week_index;if(a&&t<+a)continue;if(b&&t>+b)continue;
for(const o of r.operation_diagnostics||[]){if(!(o.corps_id||'').startsWith(c))continue;const k=o.corps_id+' '+o.operation_name;const s=seen[k]??={first:t,last:t,phases:new Set(),end:'',obj:new Set(),batt:0};
s.last=t;s.phases.add(o.operation_phase);if(o.end_rule)s.end=o.end_rule;for(const x of o.current_objectives||[])s.obj.add(x);s.batt=Math.max(s.batt,o.battle_count||0);}}
for(const [k,s] of Object.entries(seen))console.log(k,'w'+s.first+'-w'+s.last,[...s.phases].join('/'),s.end,'battles',s.batt,[...s.obj].slice(0,4).join(','));
