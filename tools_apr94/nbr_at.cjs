// neighbours of a cell with controller at turn T and the apr1994 paint. usage: <final_save> <osid> [T=104]
const fs=require('fs');const [sv,cell,T]=process.argv.slice(2);const t=+T||104;
const g=JSON.parse(fs.readFileSync('data/derived/operational/operational_contact_graph.json','utf8'));
const nb=new Set();for(const e of g.edges){const a=e.a??e.source??e.from,b=e.b??e.target??e.to;if(a===cell)nb.add(b);if(b===cell)nb.add(a);}
const s=JSON.parse(fs.readFileSync(sv,'utf8'));const st={...s.political.initial_political_controllers};
for(const e of [...s.political.control_events].sort((x,y)=>x.turn-y.turn))if(e.turn<=t)st[e.settlement_id]=e.to;
const ref=JSON.parse(fs.readFileSync('data/source/calibration/painted_control_apr1994.json','utf8')).by_settlement_id;
for(const c of [cell,...[...nb].sort()])console.log((c===cell?'*':' ')+c.padEnd(34),'t0',s.political.initial_political_controllers[c],'t'+t,st[c],'paint',ref[c]);
