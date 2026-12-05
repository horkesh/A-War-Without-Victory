// print JSON paths whose string value contains a needle (first N). usage: <json> <needle> [N]
const fs=require('fs');const [f,n,N]=process.argv.slice(2);const lim=+N||10;let c=0;
function walk(o,p){if(c>=lim)return;if(typeof o==='string'){if(o.includes(n)){c++;console.log(p);}return;}
if(o&&typeof o==='object')for(const k of Object.keys(o))walk(o[k],p+'.'+k);}
walk(JSON.parse(fs.readFileSync(f,'utf8')),'$');
