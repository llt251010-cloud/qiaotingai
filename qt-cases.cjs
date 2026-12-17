'use strict';
// Render portfolio images from the original media archives, once per deployment.
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const source = process.argv[2] || 'qt-input';
const dest = process.argv[3] || 'public';
const sites = process.argv[4] || '.';
const stampFile = path.join(__dirname,'qt-stamp.png');
const memo = new Map();
const all = new Set(), portfolio = new Set();
const stats = {cases:0, stamped:0,  resized:0, copied:0};
sharp.cache({memory:48,files:8,items:48});
sharp.concurrency(2);
fs.mkdirSync(dest,{recursive:true});
for(const page of ['index.html','ai.html','premium.html','compare.html']){
  const html = fs.readFileSync(path.join(sites,page),'utf8');
  const match = html.match(/const works=(\[.*?\]);/s);
  if(!match) throw Error('Missing case list in '+page);
  for(const item of JSON.parse(match[1])){
    if(['ai','premium'].includes(item.collection)) for(const file of item.pics) portfolio.add(file);
  }
  for(const file of html.match(/qt-\d+-\d+\.(?:webp|jpg|svg)/g)||[]) all.add(file);
  fs.writeFileSync(path.join(dest,page),html);
}
for(const name of portfolio) if(!all.has(name)) throw Error('Unknown case asset '+name);
stats.cases=portfolio.size;
async function marks(w,h,sourceImage){
  // Evaluate a small greyscale proxy so that the signature avoids text and busy edges.
  const width=Math.round(Math.min(w*.218,h*.365));
  const rows=Math.max(1,Math.round(h/w));
  const sw=240,sh=Math.max(20,Math.round(sw*h/w));
  const pixels=await sourceImage.clone().resize(sw,sh,{fit:'fill'}).removeAlpha().greyscale().raw().toBuffer();
  const layers=[];
  for(let row=0;row<rows;row++){
    const height=Math.round(width*244/1176);
    const inset=Math.round(Math.min(w,h/rows)*.04);
    const right=w-inset-width;
    const base=Math.round((row+1)*h/rows)-height-inset;
    const top=Math.round(row*h/rows)+inset;
    const options=[[right,base,0],[inset,base,5],[right,top,13],[inset,top,16]];
    for (const dy of [0.065,0.13,0.195]){
      const y=base-Math.round(h/rows*dy);
      options.push([right,y,17+dy*43],[inset,y,21+dy*43]);
    }
    let best;
    for (const [x,y,bias] of options){
      const x0=Math.floor(x*sw/w),x1=Math.ceil((x+width)*sw/w);
      const y0=Math.floor(y*sh/h),y1=Math.ceil((y+height)*sh/h);
      let n=0,total=0,sq=0,edges=0;
      for(let j=y0;j<y1;j++)for(let i=x0;i<x1;i++){
        const k=j*sw+i, v=pixels[k];
        n++;total+=v;sq+=v*v;
        edges+=Math.abs(v-pixels[k-1])+Math.abs(v-pixels[k-sw]);
      }
      const avg=total/n;
      const score=bias+Math.sqrt(Math.max(0,sq/n-avg*avg))*.45+edges/n*.65;
      if(!best || score<best.score)best={left:x,top:y,avg,score};
    }
    const light=best.avg<141;
    const key=width+'-'+light;
    if(!memo.has(key))memo.set(key,(async()=>{
      const alpha=await sharp(stampFile).resize(width,height,{fit:'fill'}).extractChannel('alpha').raw().toBuffer();
      const opacity=light ? .48 : .37;
      for(let i=0;i<alpha.length;i++)alpha[i]=Math.round(alpha[i]*opacity);
      const background=light?'#fffefa':'#20232a';
      return sharp({create:{width,height,channels:3,background}}).joinChannel(alpha,{raw:{width,height,channels:1}}).png().toBuffer();
    })());
    layers.push({input:await memo.get(key),left:best.left,top:best.top});
  }
  return layers;
}
async function render(file){
  const original=path.join(source,file), out=path.join(dest,file);
  const isCase=portfolio.has(file);
  const image=sharp(original);
  let {width:w,height:h}=await image.metadata();
  const rescale=w===1254 && h===1254;
  if(rescale){w=h=1000;image.resize(1000,1000);stats.resized++}
  // This archive includes finished, watermarked copies of cases 103, 104 and 139.
  if (isCase && /^qt-(103|104|139)-0[1-7]\.webp$/.test(file)) {
    fs.copyFileSync(original,out);
    stats.stamped++;
    return;
  }
  const add=isCase;
  if(!add&&!rescale){fs.copyFileSync(original,out);stats.copied++;return}
  if(add)stats.stamped++;
  if(file.endsWith('.svg')){
    // Mark the embedded A+ panels, retaining the original seamless SVG layout.
    let xml=fs.readFileSync(original,'utf8');
    const chunks=[...xml.matchAll(/data:image\/webp;base64,([\w+/=]+)/g)];
    if(!chunks.length)throw Error('Missing panels in '+file);
    for(const m of chunks){
      const panel=sharp(Buffer.from(m[1],'base64'));
      const {width,height}=await panel.metadata();
      const marked=await panel.composite(await marks(width,height,panel)).webp({quality:93,effort:3}).toBuffer();
      xml=xml.replace(m[0],'data:image/webp;base64,'+marked.toString('base64'));
    }
    fs.writeFileSync(out,xml);
  }else{
    if(add)image.composite(await marks(w,h,image));
    if(file.endsWith('.jpg'))image.jpeg({quality:94,chromaSubsampling:'4:4:4'});
    else image.webp({quality:93,effort:3,smartSubsample:true});
    await image.toFile(out);
  }
  const check=await sharp(out).metadata();
  if(check.width!==w||check.height!==h)throw Error('Unexpected dimensions '+file);
}
(async()=>{
 const queue=[...all];
 async function work(){while(queue.length)await render(queue.shift())}
 await Promise.all([work(),work(),work()]);
 if(stats.cases!==stats.stamped) throw Error('Incomplete portfolio');
 console.log(JSON.stringify(stats));
})().catch(e=>{console.error(e);process.exitCode=1});

