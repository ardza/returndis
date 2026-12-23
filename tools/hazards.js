// Hazard rules: telegraph length, hurts players and enemies, dash/vault/cover are safe, a runner can escape, bosses not dragged.
const fs=require('fs');global.window={G:{W:1600,H:1100,room:{obstacles:[],cleared:false},run:{diff:{dmg:1,hp:1}},players:[],enemies:[],sfx(){},shake(){},particles(){},hexA:()=>'#fff'}};const G=window.G;
G.inObstacle=(x,y,r=0)=>x<40+r||y<40+r||x>G.W-40-r||y>G.H-40-r||G.room.obstacles.some(o=>x>o.x-r&&x<o.x+o.w+r&&y>o.y-r&&y<o.y+o.h+r);
eval(fs.readFileSync(require('path').join(__dirname, '..') + '/src/rooms.js','utf8'));let bad=0;const ok=(c,m)=>{if(!c)bad++;console.log(c?'ok  ':'FAIL',m)};
const mk={press:s=>({x:800,y:550,cols:1,rows:1,size:130,seed:s}),sporepod:s=>({x:800,y:550,r:96,seed:s}),conduit:s=>({x:700,y:550,x2:900,y2:550,seed:s}),prism:s=>({x:800,y:550,r:430,seed:s}),glassplate:s=>({x:800,y:550,cols:4,rows:3,size:80,seed:s}),maelstrom:s=>({x:800,y:550,r:170,seed:s}),bell:s=>({x:800,y:550,r:270,seed:s})};
for(const t in mk){const Z=G.rooms.hazards[t];
 const run=(player,mode,seed,secs=14)=>{const h=Object.assign({type:t},mk[t](seed));Z.init(h);const p={x:player[0],y:player[1],r:10,dashT:mode==='dash'?1:0,vault:mode==='vault'?{}:null,downed:false},e={x:player[0],y:player[1],r:13,hp:1};G.players=[p];G.enemies=mode==='enemy'?[e]:[];if(mode==='enemy'){p.x=100;p.y=100;}
  let hurt=0,eh=0,warnAt=null,lead=null,min=99;G.hurtPlayer=()=>{hurt++;if(warnAt!=null)min=Math.min(min,T-warnAt)};G.damageEnemy=()=>{eh++};let T=0,prev='';
  for(;T<secs;T+=1/60){if(mode==='run'&&(h.s==='warn'||h.s==='pull'||h.s==='live')){let dx=p.x-h.x,dy=p.y-h.y;if(t==='conduit'){dx=0;dy=1;}if(t==='glassplate'){dx=0;}if(t==='prism'){let u=((Math.atan2(dy,dx)-h.a)*h.dir%6.2832+9.4248)%6.2832-3.1416;const g=(u<.9?-1:1)*h.dir;if(u<-.5||u>2.3){prev=h.s;Z.update(h,1/60);continue;}[dx,dy]=[-dy*g,dx*g];}const D=Math.hypot(dx,dy)||1;if(D<2)dy=1;const sp=h.s==='warn'&&h.t<.3?0:270;p.x+=dx/D*sp/60;p.y+=(t==='prism'?dy:dy||1)/D*sp/60;p.x=Math.max(60,Math.min(1540,p.x));p.y=Math.max(60,Math.min(1040,p.y));}
   if(mode==='run'&&h.s==='rest'){p.x=player[0];p.y=player[1];}
   Z.update(h,1/60);if(h.s==='warn'&&prev!=='warn')warnAt=T;prev=h.s;}
  return{hurt,eh,min};};
 const pts=[[800,551],[840,560],[770,590],[860,500],[800,470]];let H=0,E=0,m=99,D=0,V=0,Rn=0;for(const p of pts)for(let s=.05;s<1;s+=.2){const a=run(p,'',s);H+=a.hurt>0;m=Math.min(m,a.min);E+=run(p,'enemy',s).eh>0;D+=run(p,'dash',s).hurt;V+=run(p,'vault',s).hurt;{const q=run(p,'run',s).hurt;Rn+=q;if(q)console.log('   hit',t,p,s.toFixed(2),q);}}
 ok(m>=.8,`${t}: first hit ${m.toFixed(2)} s after the warning starts`);ok(H>0&&E>0,`${t}: hurts players (${H}/25) and enemies (${E}/25)`);ok(!D&&!V,`${t}: dash and vault are safe`);ok(!Rn,`${t}: a runner who reacts after 0.3 s is never hit (${Rn})`);}
// cover
G.room.obstacles=[{x:850,y:500,w:40,h:100,level:1}];for(const t of['bell','prism','sporepod']){const h=mk[t](.3);const Z=G.rooms.hazards[t];Z.init(h);G.players=[{x:910,y:550,r:10}];G.enemies=[{x:760,y:550,r:12}];let n=0,e=0;G.hurtPlayer=()=>n++;G.damageEnemy=()=>e++;if(t==='sporepod')h.r=130;for(let i=0;i<1500;i++)Z.update(h,1/60);ok(n===0&&e>0,`${t}: a block shields whoever stands behind it`);}
process.exit(bad?1:0);
