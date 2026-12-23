// Plays whole floors in the real game: every room of many maps is entered, stepped, cleared and left.
const {chromium}=require('playwright');(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:960,height:640}});p.on('pageerror',e=>console.log('PAGEERR',e.stack||e.message));
await p.goto('file://' + require('path').join(__dirname, '..') + '/index.html',{waitUntil:'domcontentloaded'});await p.waitForTimeout(500);const t0=Date.now();const res={rooms:0,hz:0,hurt:0,inBlock:0,vault:0,vaultTry:0,cache:0,errs:new Set(),names:{}};let gen=0;
for(let s=0;s<9&&Date.now()-t0<45000;s++){const r=await p.evaluate(s=>{const d=G._dbg,o={rooms:0,hz:0,hurt:0,inBlock:0,vault:0,vaultTry:0,cache:0,names:[],gen:0};d.S.coop=s%2===1;d.newRun();const f=s%3;const t=performance.now();d.startFloor(f);o.gen=performance.now()-t;d.S.screen='play';
 for(const r of d.run.map.rooms.values()){if(r.type==='boss')continue;d.enterRoom(r,'s');o.rooms++;o.names.push(r.type+':'+r.name);o.cache+=r.pickups.length;
  for(const e of d.enemies)if(G.inObstacle(e.x,e.y,e.r-4))o.inBlock++;o.hz+=(r.hazards||[]).length?1:0;
  const h=(r.hazards||[])[0];d.players.forEach((q,i)=>{q.hp=q.maxHp=1e6;if(h){q.x=h.x+20;q.y=h.y+30+i*20;}});const hp=d.players[0].hp;
  for(let k=0;k<(h?240:50);k++){d.S.screen='play';d.step(1/60);}o.hurt+=d.players[0].hp<hp?1:0;
  const q=d.players[0],low=r.obstacles.find(o=>o.level===1&&o.w<200&&o.h<200&&!G.inObstacle(o.x+o.w/2,o.y+o.h+24,10)&&!G.inObstacle(o.x+o.w/2,o.y-24,10));
  if(low){o.vaultTry++;q.x=low.x+low.w/2;q.y=low.y+low.h+20;q.vault=null;q.dashDx=0;q.dashDy=-1;q.dashT=.18;let v=0;for(let k=0;k<50;k++){d.step(1/60);if(q.vault)v=1;}if(v&&!G.inObstacle(q.x,q.y,8))o.vault++;}
  d.render();d.enemies.length=0;}
 o.errs=[...d.errs];return o;},s);for(const k of['rooms','hz','hurt','inBlock','vault','vaultTry','cache'])res[k]+=r[k];r.errs.forEach(e=>res.errs.add(e.slice(0,200)));r.names.forEach(n=>res.names[n]=(res.names[n]||0)+1);gen=Math.max(gen,r.gen);}
const {names,...o}=res;console.log(JSON.stringify({...o,errs:[...res.errs],genMs:Math.round(gen),sec:(Date.now()-t0)/1000}));console.log(Object.keys(names).length+' different rooms seen');await b.close();})();
