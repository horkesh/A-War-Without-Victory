// A-held cells adjacent to B-held cells in given municipalities at turn T, with paint and B neighbours.
// usage: <final_save> <A> <B> <T> <mun,mun,...> [painted=apr1994]
const fs=require('fs');const [sv,A,B,T,ms,pp]=process.argv.slice(2);const M=new Set(ms.split(','));
const g=JSON.parse(fs.readFileSync('data/derived/operational/operational_contact_graph.json','utf8'));const adj={};
for(const e of g.edges){const a=e.a??e.source??e.from,b=e.b??e.target??e.to;(adj[a]??=[]).push(b);(adj[b]??=[]).push(a);}
const s=JSON.parse(fs.readFileSync(sv,'utf8'));const st={...s.political.initial_political_controllers};
for(const e of [...s.political.control_events].sort((x,y)=>x.turn-y.turn))if(e.turn<=+T)st[e.settlement_id]=e.to;
const ref=JSON.parse(fs.readFileSync(pp||'data/source/calibration/painted_control_apr1994.json','utf8')).by_settlement_id;
for(const c of Object.keys(st).sort()){if(st[c]!==A||!M.has(c.split(':')[1]))continue;const nb=(adj[c]||[]).filter(n=>st[n]===B);if(!nb.length)continue;
console.log(c.padEnd(34),'paint94',ref[c],' <-',nb.map(n=>n.replace('op:','')).join(' '));}
