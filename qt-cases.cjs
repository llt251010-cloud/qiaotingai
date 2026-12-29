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
// Scene boundaries from each original A+ layout, in relative units.
const cuts={
  'qt-106-10.webp':[0,1,2,3,4,5,6],
  'qt-75-08.webp':[26,99,171,249,340,406],
  'qt-77-08.webp':[0,70,140,209,279,349,418],
  'qt-105-08.webp':[0,72,142,222,304,385,466,547,628,710],
  'qt-137-08.webp':[0,83,126,203,273,351,414,488],
  'qt-139-07.webp':[0,502,737,1064,1365,1682,1966],
  'qt-125-09.webp':Array.from({length:14},(_,i)=>i),
  'qt-125-10.webp':Array.from({length:14},(_,i)=>i)
};
// Keep logos clear of prominent lettering in the featured layouts.
const positions={
  'qt-139-03.webp':[[.095,.289],null,[.565,.694]],
  'qt-139-04.webp':[null,[.318,.423],null],
  'qt-139-05.webp':[[.09,.286]],
  'qt-139-07.webp':[null,null,[.022,.389],null,null,[.024,.869]],
  'qt-62-03.webp':[[.415,.147]],
  'qt-62-04.webp':[[.061,.021]],
  'qt-79-06.webp':[null,null,[.735,.863]],
  'qt-34-07.webp':[[.012,.064]],
  'qt-34-03.webp':[null,null,[.723,.736]]
};
async function marks(w,h,sourceImage,file){
  const width=Math.round(w*.205), height=Math.round(width*244/1176);
  const sw=288,sh=Math.max(24,Math.round(sw*h/w));
  const pixels=await sourceImage.clone().resize(sw,sh,{fit:'fill'}).removeAlpha().greyscale().raw().toBuffer();
  const layers=[];
  const scenes=cuts[file] || (w>1.6*h || /^qt-125-1[2-6]\./.test(file) || file.endsWith('.svg') ? [0,1] : null);
  if(!scenes && h>1.65*w)throw Error('Missing A+ scene boundaries: '+file);
  const zones=scenes ? scenes.slice(1).map((end,i)=>[scenes[i]/scenes.at(-1),end/scenes.at(-1),i%2 ? .16:.84])
    : [[.008,.336,.17],[.35,.65,.5],[.685,.975,.83]];
  for(const [index,[start,end,anchor]] of zones.entries()){
    const center=!scenes && index===1;
    const xs=scenes?[.15,.21,.29,.71,.79,.85]:center?[.365,.41,.455,.5,.545,.59,.635]:
      index===0?[.137,.17,.21,.25,.29,.33,.38,.43]:[.57,.62,.67,.71,.75,.79,.83,.863];
    const minY=Math.ceil(h*start+Math.min((end-start)*h*.06,w*.024));
    const maxY=Math.floor(h*end-height-Math.min((end-start)*h*.06,w*.024));
    const target=scenes ? .79:center ? .5:index===0 ? .21:.79;
    let best;
    for(const cx of xs)for(let t=0;t<=12;t++){
      const fixed=positions[file]?.[index];
      const x=Math.round(fixed ? fixed[0]*w : w*cx-width/2);
      const y=Math.round(fixed ? fixed[1]*h : minY+(maxY-minY)*t/12);
      const x0=Math.floor(x*sw/w)-1,x1=Math.ceil((x+width)*sw/w)+1;
      const y0=Math.max(1,Math.floor(y*sh/h)-1),y1=Math.min(sh,Math.ceil((y+height)*sh/h)+1);
      let n=0,total=0,sq=0,edges=0,strong=0;
      for(let j=y0;j<y1;j++)for(let i=x0;i<x1;i++){
        const k=j*sw+i,v=pixels[k];
        const d=Math.abs(v-pixels[k-1])+Math.abs(v-pixels[k-sw]);
        n++;total+=v;sq+=v*v;edges+=d;if(d>55)strong++;
      }
      const avg=total/n;
      const bias=(scenes?8:50)*Math.abs(cx-anchor)+Math.abs(t/12-target)*(scenes?9:13);
      const score=bias+Math.sqrt(Math.max(0,sq/n-avg*avg))*.32+edges/n*.78+strong/n*45;
      if(!best||score<best.score)best={left:x,top:y,avg,score};
    }
    const light=best.avg<136;
    const opacity=light?(center ? .30:.35):(center ? .25:best.avg>220 ? .27:.32);
    const key=[width,light,opacity].join('-');
    if(!memo.has(key))memo.set(key,(async()=>{
      const alpha=await sharp(stampFile).resize(width,height,{fit:'fill'}).extractChannel('alpha').raw().toBuffer();
      for(let i=0;i<alpha.length;i++)alpha[i]=Math.round(alpha[i]*opacity);
      const background=light?'#ffffff':'#101114';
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
  // qt-media-22, qt-media-25, qt-media-26 and qt-media-32 through qt-media-35 contain pre-watermarked portfolio images.
  if (isCase && /^qt-(?:(103|104|139)-0[1-7]|123-07|14[0-6]-0[1-9]|147-(?:0[1-9]|1[0-3])|15[3-9]-(?:0[1-9]|1[0-5]))\.webp$/.test(file)) {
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
      const marked=await panel.composite(await marks(width,height,panel,file)).webp({quality:93,effort:3}).toBuffer();
      xml=xml.replace(m[0],'data:image/webp;base64,'+marked.toString('base64'));
    }
    fs.writeFileSync(out,xml);
  }else{
    if(add)image.composite(await marks(w,h,image,file));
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

