import { readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";

const SRC = "C:/Users/52452/AppData/Local/Temp/brain.glb";
const buf = readFileSync(SRC);
const jsonLen = buf.readUInt32LE(12);
const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8"));
const bin = buf.subarray(20 + jsonLen + 8);
const COMP={5120:1,5121:1,5122:2,5123:2,5125:4,5126:4}, NUM={SCALAR:1,VEC2:2,VEC3:3,VEC4:4};
function view(i){const a=json.accessors[i];const bv=json.bufferViews[a.bufferView];return{base:(bv.byteOffset??0)+(a.byteOffset??0),stride:bv.byteStride??NUM[a.type]*COMP[a.componentType],count:a.count,comps:NUM[a.type],ct:a.componentType};}
function readVec3(i,out,off){const v=view(i);const dv=new DataView(bin.buffer,bin.byteOffset,bin.byteLength);for(let e=0;e<v.count;e++){const p=v.base+e*v.stride;out[off++]=dv.getFloat32(p,true);out[off++]=dv.getFloat32(p+4,true);out[off++]=dv.getFloat32(p+8,true);}return off;}

let totalV=0;
for(const m of json.meshes)for(const p of m.primitives){if(p.attributes.POSITION!==undefined)totalV+=json.accessors[p.attributes.POSITION].count;}
const pos=new Float32Array(totalV*3);
let vo=0;
for(const m of json.meshes)for(const p of m.primitives){if(p.attributes.POSITION===undefined)continue;vo=readVec3(p.attributes.POSITION,pos,vo);}
const nV=vo/3;
let mn=[Infinity,Infinity,Infinity],mx=[-Infinity,-Infinity,-Infinity];
for(let i=0;i<pos.length;i+=3)for(let c=0;c<3;c++){const v=pos[i+c];if(v<mn[c])mn[c]=v;if(v>mx[c])mx[c]=v;}
const ctr=[(mn[0]+mx[0])/2,(mn[1]+mx[1])/2,(mn[2]+mx[2])/2];
const ext=Math.max(mx[0]-mn[0],mx[1]-mn[1],mx[2]-mn[2]);
for(let i=0;i<pos.length;i+=3)for(let c=0;c<3;c++)pos[i+c]=(pos[i+c]-ctr[c])/ext*2;

function subsample(minD){
  const cell=minD, grid=new Map(), kept=[];
  for(let i=0;i<nV;i++){
    const x=pos[i*3],y=pos[i*3+1],z=pos[i*3+2];
    const cx=Math.floor(x/cell),cy=Math.floor(y/cell),cz=Math.floor(z/cell);
    let ok=true;
    outer: for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(let dz=-1;dz<=1;dz++){
      const arr=grid.get(`${cx+dx},${cy+dy},${cz+dz}`); if(!arr)continue;
      for(const j of arr){const d2=(x-pos[j*3])**2+(y-pos[j*3+1])**2+(z-pos[j*3+2])**2;if(d2<minD*minD){ok=false;break outer;}}
    }
    if(ok){kept.push(i);const k=`${cx},${cy},${cz}`;if(!grid.has(k))grid.set(k,[]);grid.get(k).push(i);}
  }
  return kept;
}

const TARGET=7000;
let best=null;
for(let d=0.046; d<=0.075; d+=0.003){
  const kept=subsample(d);
  if(!best || Math.abs(kept.length-TARGET)<Math.abs(best.kept.length-TARGET)) best={d,kept};
  if(kept.length<TARGET*0.9) break;
}
console.log(`minD=${best.d.toFixed(3)} -> ${best.kept.length} puntos`);
const P=new Float32Array(best.kept.length*3);
for(let k=0;k<best.kept.length;k++){const s=best.kept[k]*3;P[k*3]=pos[s];P[k*3+1]=pos[s+1];P[k*3+2]=pos[s+2];}

// proximity edges: k nearest within radius, deduped
const N=P.length/3;
const R=best.d*1.85, R2=R*R, K=3, cell=R, g=new Map();
for(let i=0;i<N;i++){const k=`${Math.floor(P[i*3]/cell)},${Math.floor(P[i*3+1]/cell)},${Math.floor(P[i*3+2]/cell)}`;if(!g.has(k))g.set(k,[]);g.get(k).push(i);}
const pairs=new Set();
for(let i=0;i<N;i++){
  const x=P[i*3],y=P[i*3+1],z=P[i*3+2];
  const cx=Math.floor(x/cell),cy=Math.floor(y/cell),cz=Math.floor(z/cell);
  const cand=[];
  for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(let dz=-1;dz<=1;dz++){
    const arr=g.get(`${cx+dx},${cy+dy},${cz+dz}`); if(!arr)continue;
    for(const j of arr){if(j===i)continue;const d2=(x-P[j*3])**2+(y-P[j*3+1])**2+(z-P[j*3+2])**2;if(d2<R2)cand.push([d2,j]);}
  }
  cand.sort((a,b)=>a[0]-b[0]);
  for(let c=0;c<Math.min(K,cand.length);c++){const j=cand[c][1];pairs.add(i<j?`${i},${j}`:`${j},${i}`);}
}
console.log(`aristas de proximidad: ${pairs.size}  (promedio ${(pairs.size*2/N).toFixed(2)} por punto)`);

const E=new Uint32Array(pairs.size*2); let eo=0;
for(const s of pairs){const [a,b]=s.split(",").map(Number);E[eo++]=a;E[eo++]=b;}

const head=Buffer.alloc(16);
head.write("ABRN",0); head.writeUInt32LE(1,4); head.writeUInt32LE(N,8); head.writeUInt32LE(pairs.size,12);
const out=Buffer.concat([head, Buffer.from(P.buffer), Buffer.from(E.buffer)]);
writeFileSync("C:/Users/52452/Documents/Development/AliceAI/alice-oss-ui/src/ui/assets/brain-lattice.bin", out);
console.log(`archivo: ${(out.length/1024).toFixed(0)} KB`);

function render(proj,w,h,file,gain){
  const px=Buffer.alloc(w*h*3,12);
  const set=(x,y,v)=>{if(x<0||y<0||x>=w||y>=h)return;const o=(y*w+x)*3;px[o]=Math.min(255,px[o]+v);px[o+1]=Math.min(255,px[o+1]+v);px[o+2]=Math.min(255,px[o+2]+v*0.85);};
  const sc=Math.min(w,h)*0.42;
  const pp=(i)=>{const [ax,ay]=proj(P[i*3],P[i*3+1],P[i*3+2]);return [Math.round(w/2+ax*sc),Math.round(h/2-ay*sc)];};
  for(let k=0;k<E.length;k+=2){const [x1,y1]=pp(E[k]),[x2,y2]=pp(E[k+1]);const steps=Math.max(Math.abs(x2-x1),Math.abs(y2-y1));if(steps>400)continue;for(let s=0;s<=steps;s++){const t=steps?s/steps:0;set(Math.round(x1+(x2-x1)*t),Math.round(y1+(y2-y1)*t),16*gain);}}
  for(let i=0;i<N;i++){const [x,y]=pp(i);for(let ox=-1;ox<=1;ox++)for(let oy=-1;oy<=1;oy++)set(x+ox,y+oy,45*gain);}
  return sharp(px,{raw:{width:w,height:h,channels:3}}).png().toFile(file);
}
await render((x,y,z)=>[z,y],560,480,"C:/Users/52452/Documents/Development/AliceAI/alice-oss-ui/preview-side.png",1);
await render((x,y,z)=>[x,y],560,480,"C:/Users/52452/Documents/Development/AliceAI/alice-oss-ui/preview-front.png",1);
await render((x,y,z)=>[-z,y],560,480,"C:/Users/52452/Documents/Development/AliceAI/alice-oss-ui/preview-rear.png",1);
console.log("previews listos");
