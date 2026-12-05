// RBiH-HRHB alliance timeline: final rbih_hrhb_state + events fired matching alliance/ceasefire/war keywords per week
const fs=require('fs');const d=process.argv[2];const s=JSON.parse(fs.readFileSync(d+'/final_save.json','utf8'));
console.log('alliance',s.political.war_alliance_rbih_hrhb,'state',JSON.stringify(s.political.rbih_hrhb_state));
const K=/ceasefire|croat_bosniak|washington|alliance|hrhb_minority|zagreb|mostar|ahmici|vares|stupni|bilateral/i;
for(const l of fs.readFileSync(d+'/weekly_report.jsonl','utf8').split('\n')){if(!l.trim())continue;const r=JSON.parse(l);
const ev=(r.events_fired||[]).map(e=>typeof e==='string'?e:(e.id??e.event_id)).filter(x=>K.test(x||''));if(ev.length)console.log('w'+r.week_index,ev.join(' '));}
