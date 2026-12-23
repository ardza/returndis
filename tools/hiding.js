// one monster type at a time: spawned in one part of a room, the player stands still behind a tall block with no line to them. 25 s. Do they come, get a line, or hit?
const { chromium } = require('playwright');const fl=+process.argv[2],N=+process.argv[3]||8;(async()=>{const b=await chromium.launch(),p=await b.newPage({viewport:{width:1136,height:640}});p.on('pageerror',e=>console.log('ERR',e.message));await p.goto('file://'+require('path').join(__dirname,'../index.html')+'');await p.waitForTimeout(500);
const r=await p.evaluate(([fl,N])=>{window.requestAnimationFrame=()=>0;const d=G._dbg,out={};d.S.coop=false;
const clear=(ax,ay,bx,by)=>{const n=Math.ceil(Math.hypot(bx-ax,by-ay)/6);for(let i=1;i<n;i++)if(G.inObstacle(ax+(bx-ax)*i/n,ay+(by-ay)*i/n,2))return false;return true};
const types=Object.keys(G.ENEMIES).filter(t=>{const D=G.ENEMIES[t];return D&&D.update});
for(const ty of types){const o=out[ty]={n:0,startD:0,minD:0,first:0,never:0,sight:0,hurt:0,moved:0,endD:0};
 for(let k=0;k<N;k++){d.newRun();d.S.screen='play';d.startFloor(fl);const R=[...d.run.map.rooms.values()].filter(r=>r.type==='combat');const rm=R[k%R.length];d.enterRoom(rm,'s');d.S.screen='play';const q=d.players[0];
  const big=rm.obstacles.filter(o=>o.level>1&&o.w>=40&&o.h>=40);if(!big.length)continue;
  // hiding place: beside a tall block, on the side away from the monsters' spot
  let best=null;for(const c of big)for(const [sx,sy]of[[-1,0],[1,0],[0,-1],[0,1]]){const x=c.x+c.w/2+sx*(c.w/2+18),y=c.y+c.h/2+sy*(c.h/2+18);if(x<60||y<60||x>rm.w-60||y>rm.h-60||G.inObstacle(x,y,11))continue;for(const [mx,my]of[[.15,.15],[.85,.15],[.15,.85],[.85,.85]]){let X=rm.w*mx,Y=rm.h*my;if(G.inObstacle(X,Y,24))continue;const D=Math.hypot(X-x,Y-y);if(D<450||clear(X,Y,x,y))continue;if(!best||D>best.D)best={x,y,X,Y,D};}}
  if(!best)continue;G.enemies.length=0;G.ebul.length=0;rm.waves=[[]];rm.waveIdx=0;rm.waveWait=1e9;rm.hazards&&(rm.hazards.length=0);
  const e=G.spawnEnemy?G.spawnEnemy(ty,best.X,best.Y):null;if(!e){o.err='no spawn';break;}
  q.x=best.x;q.y=best.y;q.maxHp=1e6;q.hp=1e6;let min=1e9,first=null,see=0,mv=0,px=e.x,py=e.y;
  for(let i=0;i<60*25;i++){q.x=best.x;q.y=best.y;q.vx=q.vy=0;q.dashT=0;d.step(1/60);if(d.S.screen!=='play')d.S.screen='play';const L=G.enemies.filter(z=>!z.dead);if(!L.length){const z=G.spawnEnemy(ty,best.X,best.Y);continue;}let s=false;for(const z of L){min=Math.min(min,Math.hypot(z.x-q.x,z.y-q.y));if(!s&&clear(z.x,z.y,q.x,q.y))s=true;}if(s){see++;if(first==null&&i>40)first=i/60;}const z=L[0];mv+=Math.min(20,Math.hypot(z.x-px,z.y-py));px=z.x;py=z.y;}
  o.n++;o.startD+=best.D;o.minD+=min;if(first==null)o.never++;else o.first+=first;o.sight+=see/1500;o.hurt+=1e6-q.hp;o.moved+=mv;const z=G.enemies.find(z=>!z.dead);o.endD+=z?Math.hypot(z.x-q.x,z.y-q.y):0;}
 const m=o.n||1;out[ty]=o.err||`n${o.n} start ${o.startD/m|0} closest ${o.minD/m|0} end ${o.endD/m|0} | first line ${(o.first/Math.max(1,o.n-o.never)).toFixed(1)}s, never ${o.never}/${o.n}, in sight ${(100*o.sight/m)|0}% | walked ${o.moved/m|0} | hurt ${o.hurt/m|0}`;}
return out},[fl,N]);console.log('floor',fl+1);for(const k in r)console.log(' ',k.padEnd(12),r[k]);await b.close()})()
