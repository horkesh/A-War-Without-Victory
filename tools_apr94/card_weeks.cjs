// first fire turn of named event/consequence cards per save. usage: <id,id,...> <save...>
const fs=require('fs');const ids=process.argv[2].split(',');const saves=process.argv.slice(3);
console.log(['save',...ids].join('\t'));
for(const p of saves){const s=JSON.parse(fs.readFileSync(p,'utf8'));const first={};
 const ts=s.turn_summaries||[];
 for(let i=0;i<ts.length;i++){const t=ts[i];const turn=t.turn??i+1;
  const all=JSON.stringify([t.events_fired||[],t.consequences_fired||[],t.consequences||[]]);
  for(const id of ids)if(first[id]===undefined&&all.includes('"'+id+'"'))first[id]=turn;}
 const txt=JSON.stringify(s);
 console.log([p.replace(/.*runs\//,''),...ids.map(id=>first[id]??(txt.includes('"'+id+'"')?'present?':'-'))].join('\t'));}
