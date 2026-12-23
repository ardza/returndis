// Layout checker for src/rooms.js. No dependencies, no browser.
//   node tools/check-rooms.js [seeds=4] [v]     e.g. node tools/check-rooms.js 6 v
// Builds every layout with many seeds, all 16 door combinations and random mirroring, then checks: blocks inside the
// room and not overlapping, gaps 0 or >= 60 px (boss rooms 110), nothing within 170 px of a door, >= 55 % open floor,
// flood fill (10 px grid, 16 px body) reaching every free cell and every door, 12 spawn spots, pedestal and boss
// keep-clear zones, caches on free floor, hazards >= 180 px from doors. Exits 1 on any violation. `v` adds open-floor stats.
const fs=require('fs'),path=require('path');const T=40;
global.window={G:{}};eval(fs.readFileSync(path.join(__dirname,'..','src','rooms.js'),'utf8'));
const R=window.G.rooms;
function mul(a){return()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
const SEEDS=+process.argv[2]||4, fails=new Map();let n=0,hz=0;const stat={};
const rd=(x,y,o)=>Math.hypot(Math.max(o.x-x,0,x-o.x-o.w),Math.max(o.y-y,0,y-o.y-o.h));
const rr=(a,b)=>Math.hypot(Math.max(a.x-b.x-b.w,0,b.x-a.x-a.w),Math.max(a.y-b.y-b.h,0,b.y-a.y-a.h));
const seg=(x,y,h)=>Math.hypot(Math.max(h.x-x,0,x-h.x2),y-h.y);
function check(r,type,doors,id){
  const bad=(m)=>{const k=id+' :: '+m.replace(/-?\d+(\.\d+)?/g,'#');if(!fails.has(k))fails.set(k,[0,m,JSON.stringify(doors)]);fails.get(k)[0]++;};
  const W=r.w,H=r.h,ob=r.obstacles;const D=[doors.n&&[W/2,T],doors.s&&[W/2,H-T],doors.w&&[T,H/2],doors.e&&[W-T,H/2]].filter(Boolean);
  let area=0;
  ob.forEach((o,i)=>{
    if(!(o.w>0&&o.h>0&&[1,2,3].includes(o.level))||![o.x,o.y,o.w,o.h].every(Number.isInteger))bad('malformed '+JSON.stringify(o));
    if(o.x<T||o.y<T||o.x+o.w>W-T||o.y+o.h>H-T)bad(`outside ${o.x-W/2},${o.y-H/2} ${o.w}x${o.h}`);
    area+=o.w*o.h;
    for(const[a,b]of D)if(rd(a,b,o)<170)bad(`door dist ${rd(a,b,o).toFixed(0)} block ${o.x-W/2},${o.y-H/2} ${o.w}x${o.h}`);
    const box=[[o.x-T,0],[W-T-o.x-o.w,0],[o.y-T,1],[H-T-o.y-o.h,2]];
    for(const[g,k]of box){if(g>0&&g<60)bad(`wall gap ${g} block ${o.x-W/2},${o.y-H/2} ${o.w}x${o.h}`);if(k===1&&g>0&&g<22*o.level+40)if(o.w>70&&!ob.some(q=>q!==o&&q.x<=o.x+o.w/2&&q.x+q.w>=o.x+o.w/2&&q.y+q.h<=o.y&&q.y+q.h>=o.y-2))bad(`hidden wall lane ${g} L${o.level} ${o.x-W/2},${o.y-H/2}`);}
    for(let j=0;j<i;j++){const p=ob[j];const dx=Math.max(o.x-p.x-p.w,p.x-o.x-o.w),dy=Math.max(o.y-p.y-p.h,p.y-o.y-o.h);
      const nm=`${p.x-W/2},${p.y-H/2} ${p.w}x${p.h} L${p.level} / ${o.x-W/2},${o.y-H/2} ${o.w}x${o.h} L${o.level}`;
      if(dx<0&&dy<0){bad('overlap '+nm);continue;}
      if(ob.some(q=>q!==o&&q!==p&&rr(q,o)===0&&rr(q,p)===0))continue; // joined by a third block
      const g=Math.hypot(Math.max(0,dx),Math.max(0,dy));if(g>0&&g<(type==='boss'?110:60))bad(`gap ${g.toFixed(0)} `+nm);
      if(dx===0&&dy===0)bad('corner touch '+nm);
      if(dx<-70&&dy>0&&!ob.some(q=>q!==o&&q!==p&&rr(q,o)===0&&rr(q,p)===0)){const s=o.y>p.y?o:p;if(dy<22*s.level+40)bad(`hidden lane ${dy} `+nm);}
      if(dx<-20&&dy===0){const s=o.y>p.y?o:p,m=o.y>p.y?p:o;const over=Math.min(s.x+s.w,m.x+m.w)-Math.max(s.x,m.x);if(over>m.w*.6&&s.level>m.level&&m.h+22*m.level-22*s.level<24)bad('hidden low block '+nm);}
    }});
  const open=1-area/((W-2*T)*(H-2*T)); if(open<.55)bad(`open ${(open*100).toFixed(0)}`);
  (stat[id]=stat[id]||[1,0]);stat[id][0]=Math.min(stat[id][0],open);stat[id][1]=Math.max(stat[id][1],open);
  // flood fill, 10 px grid, 16 px body; every free cell must be reached
  const gx=Math.floor(W/10),gy=Math.floor(H/10),f=new Uint8Array(gx*gy),free=(x,y)=>{if(x<T+16||x>W-T-16||y<T+16||y>H-T-16)return false;for(const o of ob)if(rd(x,y,o)<16)return false;return true;};
  let tot=0;for(let j=6;j*10+5<=H-T-16;j++)for(let i=6;i*10+5<=W-T-16;i++)f[j*gx+i]=1;
  for(const o of ob)for(let j=Math.max(0,Math.floor((o.y-20)/10));j*10+5<o.y+o.h+16&&j<gy;j++)for(let i=Math.max(0,Math.floor((o.x-20)/10));i*10+5<o.x+o.w+16&&i<gx;i++){const dx=Math.max(o.x-i*10-5,0,i*10+5-o.x-o.w),dy=Math.max(o.y-j*10-5,0,j*10+5-o.y-o.h);if(dx*dx+dy*dy<256)f[j*gx+i]=0;}
  for(let k=0;k<f.length;k++)tot+=f[k];
  const at=(x,y)=>Math.floor(y/10)*gx+Math.floor(x/10);const dp=D.map(([a,b])=>at(a===T?a+22:a===W-T?a-22:a,b===T?b+22:b===H-T?b-22:b));
  if(dp.length||tot){let s=dp.length?dp[0]:f.indexOf(1);if(!f[s])bad('door cell blocked');const q=[s];f[s]=2;let c=1;while(q.length){const k=q.pop();for(const m of[k-1,k+1,k-gx,k+gx])if(f[m]===1){f[m]=2;c++;q.push(m);}}
    if(c!==tot)bad(`unreachable cells ${tot-c}`);for(const k of dp)if(f[k]!==2)bad('door unreachable');}
  // enemies: 30px body spots
  let sp=0;const pts=[];for(let y=T+50;y<H-T-50;y+=60)for(let x=T+50;x<W-T-50&&pts.length<12;x+=60)if(!ob.some(o=>rd(x,y,o)<30)&&D.every(([a,b])=>Math.hypot(a-x,b-y)>260)&&!pts.some(p=>Math.hypot(p[0]-x,p[1]-y)<120))pts.push([x,y]);
  if(type==='combat'&&pts.length<12)bad('spawn spots '+pts.length);
  // machinery: inside the room, never on a block, not hidden behind a tall one, no loot on a belt
  for(const h of r.hazards)if(h.type==='belt'||h.type==='press'){const w=h.w||h.size,z=h.h||h.size,l=h.x-w/2,t=h.y-z/2,q={x:l,y:t,w,h:z},nm=`${h.type} ${h.x-W/2},${h.y-H/2} ${w}x${z}`;
    if(l<T||t<T||l+w>W-T||t+z>H-T)bad('outside '+nm);
    if(h.type==='belt'&&(Math.abs(h.dx)+Math.abs(h.dy)!==1||(w>z)!==!!h.dx||Math.max(w,z)<150||Math.min(w,z)<70))bad('belt shape '+nm+' '+h.dx+','+h.dy);
    for(const o of ob){const ox=Math.min(l+w,o.x+o.w)-Math.max(l,o.x),oy=Math.min(t+z,o.y+o.h)-Math.max(t,o.y);if(ox>0&&oy>0)bad('on block '+nm+` / ${o.x-W/2},${o.y-H/2} ${o.w}x${o.h}`);
      if(ox>30&&o.y>=t+z&&o.y-t-z<22*o.level-1&&!(h.dy&&o.y-t-z<1))bad('hidden '+nm+` / ${o.x-W/2},${o.y-H/2} ${o.w}x${o.h} L${o.level}`);}
    if(h.type==='belt')for(const c of r.caches)if(rd(c.x,c.y,q)<8)bad('cache on '+nm);
    for(const g of r.hazards)if(g!==h&&g.type===h.type){const gw=g.w||g.size,gz=g.h||g.size;if(Math.min(l+w,g.x+gw/2)-Math.max(l,g.x-gw/2)>1&&Math.min(t+z,g.y+gz/2)-Math.max(t,g.y-gz/2)>1)bad('overlaps its kind '+nm);}
    const pr=r.hazards.at(-1);if(pr.type==='props')for(const k of[...pr.list,...(pr.m?[pr.m]:[])])if(rd(k.x,k.y,q)<k.r)bad('prop on '+nm);}
  for(const c of r.caches){if(!(c.n>=3&&c.n<=6))bad('cache n');if(!free(c.x,c.y))bad(`cache blocked ${c.x-W/2},${c.y-H/2}`);}
  if(type!=='combat'&&type!=='boss')for(const o of ob){const l=W/2-330,t=H/2-(type==='start'?130:90);if(o.x<W/2+330&&o.x+o.w>l&&o.y<H/2+90&&o.y+o.h>t)bad(`pedestal strip ${o.x-W/2},${o.y-H/2} ${o.w}x${o.h}`);
    for(const s of[-240,-110,-80,0,80,110,240])if(rd(W/2+s,H/2,o)<90)bad('pedestal');}
  if(type==='boss')for(const o of ob){if(rd(W/2,H/2,o)<290)bad(`boss centre ${rd(W/2,H/2,o).toFixed(0)} ${o.x-W/2},${o.y-H/2}`);if(rd(W/2,H*.33,o)<140)bad('boss spawn');}
  for(const h of r.hazards){hz++;let d=Infinity;for(const[a,b]of D){if(h.type==='conduit')d=Math.min(d,seg(a,b,h)-13);else if(h.type==='belt')d=Math.min(d,rd(a,b,{x:h.x-h.w/2,y:h.y-h.h/2,w:h.w,h:h.h}));else if(h.cols)d=Math.min(d,rd(a,b,{x:h.x-h.cols*h.size/2,y:h.y-h.rows*h.size/2,w:h.cols*h.size,h:h.rows*h.size}));else d=Math.min(d,Math.hypot(a-h.x,b-h.y)-h.r);}
    if(d<180)bad(`hazard ${h.type} door ${d.toFixed(0)}`);if(h.type!=='conduit'&&h.type!=='glassplate'&&h.type!=='belt'&&ob.some(o=>rd(h.x,h.y,o)<38))bad('hazard in block');}
  n++;return pts.length;
}
const hzFail={};
for(let f=0;f<R.layouts.length;f++){
  for(const L of R.layouts[f])for(const size of L.sizes)for(let m=0;m<16;m++)for(let s=0;s<SEEDS;s++){
    const doors={n:!!(m&1),s:!!(m&2),w:!!(m&4),e:!!(m&8)},rng=mul(s*7919+m*31+f);
    const room={type:'combat',doors,dist:3},hzT=s%3?null:R.hazardPool[f][(s/3)&1],r=R.make(L,room,f,rng,{size,hazard:hzT});
    check(r,'combat',doors,f+' '+L.name); if(hzT){const k=L.name+' '+hzT;hzFail[k]=hzFail[k]||[0,0];hzFail[k][0]++;if(!r.hazards.some(h=>h.type===hzT))hzFail[k][1]++;}
  }
  for(const t of['start','treasure','graft','shop','malign','boss'])for(let m=0;m<16;m++)for(let s=0;s<SEEDS/2;s++){const doors={n:!!(m&1),s:!!(m&2),w:!!(m&4),e:!!(m&8)};check(R.pick({type:t,doors,dist:3},f,mul(s*77+m)),t,doors,f+' '+t);}
}
// as core will call it: whole floors through pick(); no repeats, hazard share
let combat=0,withH=0,rep=0;for(let s=0;s<3000;s++)for(let f=0;f<R.layouts.length;f++){const rng=mul(s*13+f),seen=new Set();for(let i=0;i<8;i++){const doors={n:rng()<.5,s:rng()<.5,w:true,e:rng()<.5},r=R.pick({type:'combat',doors,dist:1+i},f,rng);combat++;if(r.hazards.length)withH++;if(seen.has(r.name))rep++;seen.add(r.name);if(s<150)check(r,'combat',doors,f+' '+r.name);}}
const same=JSON.stringify(R.pick({type:'combat',doors:{n:1},dist:2},1,mul(5)))===JSON.stringify(R.pick({type:'combat',doors:{n:1},dist:2},1,mul(5)));if(!same)fails.set('not deterministic',[1,'']);
for(const[k,v]of fails)console.log(String(v[0]).padStart(6),k.split(' ::')[0],'|',v[1],v[2]||'');
console.log(`${n} rooms, ${hz} hazards checked; hazard share ${(withH/combat*100).toFixed(0)}%, repeats within 8 rooms ${rep}; ${fails.size} kinds of failure`);
if(process.argv[3]){for(const k in stat)console.log(k,stat[k].map(v=>(v*100).toFixed(0)+'%').join('-'));for(const k in hzFail)if(hzFail[k][1])console.log('no room for hazard:',k,hzFail[k][1]+'/'+hzFail[k][0]);}
process.exit(fails.size?1:0);
