// prints meta.turn and the max control_event turn of a save
const s=JSON.parse(require('fs').readFileSync(process.argv[2],'utf8'));const ev=s.political.control_events||[];
console.log('meta.turn',s.meta.turn,'max_event_turn',Math.max(...ev.map(e=>e.turn)),'events',ev.length);
