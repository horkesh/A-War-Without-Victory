// control-event history of cells across saves. usage: <cells comma list> <save...>
const fs=require('fs');const [c,...saves]=process.argv.slice(2);const C=c.split(',');
for(const sv of saves){const s=JSON.parse(fs.readFileSync(sv,'utf8'));const out=C.map(x=>x.split(':').pop()+'='+(s.political.control_events.filter(e=>e.settlement_id===x).map(e=>'t'+e.turn+'>'+e.to+'('+(e.attacker_brigade||e.mechanism).replace(/^arbih_|^rs_/,'')+')').join(',')||'-'));
console.log(sv.replace(/.*calib2_(live104_|h104_)/,'').replace('/final_save.json','').padEnd(40),out.join('  '));}
