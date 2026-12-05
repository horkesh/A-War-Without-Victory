// op injection warnings and a corps' queue at the end of a save. usage: <final_save> [corps]
const s=JSON.parse(require('fs').readFileSync(process.argv[2],'utf8'));const c=process.argv[3]||'arbih_3rd_corps';
for(const w of s.military.op_injection_warnings||[])console.log(JSON.stringify(w));
const cc=s.military.corps_command[c];console.log(c,'queued',JSON.stringify(cc.queued_operations),'active',JSON.stringify(cc.active_operation??cc.current_operation??null).slice(0,300));
