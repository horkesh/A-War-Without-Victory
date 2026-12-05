// brigades of a corps (prefix) at turn T: location, personnel, op. usage: <run_dir> <corps-prefix> <T>
const fs=require('fs');const [d,c,T]=process.argv.slice(2);
for(const l of fs.readFileSync(d+'/brigade_temporal_log.jsonl','utf8').split('\n')){if(!l.includes(c))continue;const r=JSON.parse(l);
if(r.turn!==+T||!(r.corps_id||'').startsWith(c))continue;console.log(r.brigade_id.padEnd(36),r.location_osid,'pers',r.personnel,'coh',Math.round(r.cohesion),r.active_op_id||'-',r.sector_id||'-');}
