// brigade track over turns (location, op, status, personnel), printing on change. usage: <run_dir> <brigade_id> [t0] [t1]
const fs=require('fs');const [d,id,a,b]=process.argv.slice(2);let last='';
for(const l of fs.readFileSync(d+'/brigade_temporal_log.jsonl','utf8').split('\n')){if(!l.includes(id))continue;const r=JSON.parse(l);if(r.brigade_id!==id)continue;
if(a&&r.turn<+a)continue;if(b&&r.turn>+b)continue;const k=[r.location_osid,r.active_op_id,r.current_op_phase,r.status,r.sector_id,r.mv_state].join(' | ');
if(k!==last){console.log('t'+r.turn,k,'pers',r.personnel);last=k;}}
