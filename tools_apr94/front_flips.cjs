// control flips between two factions in a turn range, with op attribution. usage: <save> <A> <B> <t0> <t1>
const fs=require('fs'),p=require('path');const [sv,A,B,t0,t1]=process.argv.slice(2);
const s=JSON.parse(fs.readFileSync(sv,'utf8'));const ops={};
for(const l of fs.readFileSync(p.join(p.dirname(sv),'weekly_report.jsonl'),'utf8').split('\n')){if(!l.trim())continue;for(const b of JSON.parse(l).battles||[])ops[b.battle_id]=b;}
for(const e of s.political.control_events){if(e.turn<+t0||e.turn>+t1)continue;const pr=new Set([e.from,e.to]);if(!(pr.has(A)&&pr.has(B)))continue;
const b=ops[e.battle_id];console.log(`t${e.turn}\t${e.settlement_id}\t${e.from}->${e.to}\t${e.mechanism}\t${b?b.operation_name:'-'}\t${e.attacker_brigade??'-'}\t${b?b.power_ratio:'-'}`);}
