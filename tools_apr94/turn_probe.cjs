// meta.turn of initial_save and min/hist of control_event turns in final_save (same run folder)
const fs=require('fs'),p=require('path');const d=process.argv[2];
const i=JSON.parse(fs.readFileSync(p.join(d,'initial_save.json'),'utf8'));const f=JSON.parse(fs.readFileSync(p.join(d,'final_save.json'),'utf8'));
const t=f.political.control_events.map(e=>e.turn);console.log('initial meta.turn',i.meta.turn,'min ev turn',Math.min(...t),'count t>=100',t.filter(x=>x>=100).length);
const L=fs.readFileSync(p.join(d,'weekly_report.jsonl'),'utf8').trim().split('\n');const a=JSON.parse(L[0]),b=JSON.parse(L[L.length-1]);console.log('weekly rows',L.length,'first week_index',a.week_index,'last',b.week_index,'last battles turns',[...new Set((b.battles||[]).map(x=>x.battle_id.split(':')[0]))]);
