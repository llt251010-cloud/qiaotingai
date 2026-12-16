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
const stats = {cases:0, stamped:0, premarked:0, resized:0, copied:0};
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
async function marks(w,h){
  const width = Math.round(Math.min(w*.265,h*.49));
  if(!memo.has(width))memo.set(width,sharp(stampFile).resize({width}).png().toBuffer({resolveWithObject:true}));
  const {data,info} = await memo.get(width);
  const rows = Math.max(1,Math.round(h/w));
  const layers = [];
  for(let r=0;r<rows;r++){
    const points=w/h>1.65?[[.23,.35],[.5,.54],[.77,.72]]:[[.23,.27],[.50,.50],[.77,.73]];
    for(const [x,y] of points)layers.push({input:data,left:Math.round(w*x-width/2),top:Math.round(h*(r+y)/rows-info.height/2)});
  }
  return layers;
}
async function render(file){
  const original=path.join(source,file), out=path.join(dest,file);
  const isCase=portfolio.has(file);
  const existing=/^qt-(103|104)-0[1-7]\.webp$/.test(file);
  const image=sharp(original);
  let {width:w,height:h}=await image.metadata();
  const rescale=w===1254 && h===1254;
  if(rescale){w=h=1000;image.resize(1000,1000);stats.resized++}
  if(existing)stats.premarked++;
  const add=isCase&&!existing;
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
      const marked=await panel.composite(await marks(width,height)).webp({quality:93,effort:3}).toBuffer();
      xml=xml.replace(m[0],'data:image/webp;base64,'+marked.toString('base64'));
    }
    fs.writeFileSync(out,xml);
  }else{
    if(add)image.composite(await marks(w,h));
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
 if(stats.cases!==stats.premarked+stats.stamped) throw Error('Incomplete portfolio');
 console.log(JSON.stringify(stats));
})().catch(e=>{console.error(e);process.exitCode=1});

