// per-turn operation_diagnostics for ops whose name matches a regex. usage: <run_dir> <comma-separated name patterns>
const fs=require('fs');const [d,re]=process.argv.slice(2);const R=new RegExp(re.split(',').join('|'),'i');let last='';
for(const l of fs.readFileSync(d+'/weekly_report.jsonl','utf8').split('\n')){if(!l.trim())continue;const r=JSON.parse(l);
for(const o of r.operation_diagnostics||[]){if(!R.test(o.operation_name||''))continue;
const k=[o.operation_name,o.operation_phase,o.end_rule,(o.invalidation_reasons||[]).join(','),o.current_objective,o.objective_attempt_count,o.objective_capture_count,(o.participating_brigades||[]).length].join(' | ');
if(k!==last){console.log('w'+r.week_index,k);last=k;}}}
