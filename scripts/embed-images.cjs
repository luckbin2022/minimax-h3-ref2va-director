// Node 18+, no dependencies. Only local, explicitly registered originals are read.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');

function mimeOf(file,bytes) {
  const ext=path.extname(file).toLowerCase();
  if (ext==='.png' && bytes.length>=45 &&
      bytes.toString('hex',0,8)==='89504e470d0a1a0a' &&
      bytes.toString('latin1',12,16)==='IHDR' &&
      bytes.toString('hex',bytes.length-12)==='0000000049454e44ae426082') return 'image/png';
  if (['.jpg','.jpeg'].includes(ext) && bytes.length>4 &&
      bytes.toString('hex',0,3)==='ffd8ff' && bytes.toString('hex',bytes.length-2)==='ffd9') return 'image/jpeg';
  if (ext==='.webp' && bytes.length>20 && bytes.toString('latin1',0,4)==='RIFF' &&
      bytes.toString('latin1',8,12)==='WEBP' && bytes.readUInt32LE(4)===bytes.length-8) return 'image/webp';
  throw Error('图片格式与扩展名不符或不完整：'+file);
}

function build(source,dir,cardPaths=[]) {
  const names=new Set(fs.readdirSync(dir,{withFileTypes:true}).filter(e=>e.isFile()).map(e=>e.name));
  const files=new Set(), ids=new Set(), missing=[], images={};
  let inPrompt=false;
  const md=source.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').split('\n').map(line=>{
    if (line==='```text') inPrompt=true;
    if (line==='```') inPrompt=false;
    if (inPrompt || !line.startsWith('- 图片 ')) return line;
    const match=line.match(/^- 图片 ([CSPT]\d{3,}-V\d{2,})：(.*)$/);
    if (!match) throw Error('图片字段格式错误：'+line.slice(0,32));
    const [,id,json]=match, p=JSON.parse(json), file=p.文件;
    if (typeof file!=='string'||!/^[^<>:"/\\|?*\x00-\x1f]+\.(png|jpe?g|webp)$/i.test(file))
      throw Error(id+' 文件名须为单个图片名称');
    if (ids.has(id)||files.has(file.toLowerCase())) throw Error('重复图号或文件名：'+id);
    ids.add(id); files.add(file.toLowerCase());
    if (!/^r[1-9]\d*$/.test(p.修订)||!['已有提示词','待出图','已出图','已核验'].includes(p.状态))
      throw Error(id+' 修订或状态无效');
    if (!names.has(file)) {
      if (['已出图','已核验'].includes(p.状态)) throw Error(id+' 缺少已登记原图：'+file);
      missing.push(id);
      return line;
    }
    const bytes=fs.readFileSync(path.join(dir,file));
    const mime=mimeOf(file,bytes);
    const hash=createHash('sha256').update(bytes).digest('hex');
    if (p.原图摘要 && p.原图摘要!==hash)
      throw Error(id+' 原图内容已变，请先换修订、撤回旧核验及原图摘要，重查基准和引用段');
    p.原图摘要=hash;
    if (p.状态!=='已核验') p.状态='已出图';
    images[id]={file,revision:p.修订,mime,base64:bytes.toString('base64')};
    return `- 图片 ${id}：${JSON.stringify(p)}`;
  }).join('\n');
  const count=Object.keys(images).length;
  if (!count) throw Error('未匹配任何台账原图，请检查文件名和原图目录');
  const template=fs.readFileSync(path.join(__dirname,'../templates/report.html'),'utf8');
  const marker='<script id="embedded-pictures" type="application/json">{}</script>';
  if (!template.includes(marker)||template.split('@@PRODUCTION_MD@@').length!==2) throw Error('报告模板不匹配');
  const escaped=md.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const data=JSON.stringify(images).replaceAll('<','\\u003c');
  const cardNames=new Set();
  const cards=cardPaths.map(filename=>{
    const file=path.basename(filename);
    if (!fs.lstatSync(filename).isFile() || cardNames.has(file.toLowerCase()) ||
        !/^[^<>:"/\\|?*\x00-\x1f]+\.(png|jpe?g|webp)$/i.test(file)) throw Error('设定卡无效或重名：'+file);
    cardNames.add(file.toLowerCase());
    const bytes=fs.readFileSync(filename);
    return {file,mime:mimeOf(file,bytes),base64:bytes.toString('base64')};
  });
  const cardMarker='<script id="source-cards" type="application/json">[]</script>';
  if (!template.includes(cardMarker)) throw Error('缺少设定卡节点');
  const html=template.replace('@@PRODUCTION_MD@@',()=>escaped)
    .replace(marker,()=>marker.replace('{}',()=>data))
    .replace(cardMarker,()=>cardMarker.replace('[]',()=>JSON.stringify(cards).replaceAll('<','\\u003c')));
  return {md,html,count,missing};
}

module.exports={build};
if (require.main===module) {
  const [input,dir,output,...cards]=process.argv.slice(2);
  if (!input||!dir||!output?.endsWith('.md'))
    throw Error('用法：node scripts/embed-images.cjs 制作单.md 原图目录 新版制作单.md');
  const report=output.slice(0,-3)+'.html';
  if ([output,report].some(f=>fs.existsSync(f))) throw Error('目标已存在，请递增版本，不覆盖历史');
  const {md,html,count,missing}=build(fs.readFileSync(input,'utf8'),dir,cards);
  fs.writeFileSync(output,md,{flag:'wx'});
  try { fs.writeFileSync(report,html,{flag:'wx'}); }
  catch (error) { fs.unlinkSync(output); throw error; }
  console.log(`已内嵌 ${count} 张；待补：${missing.join('、')||'无'}。请核图并复审，未自动确认上传。`);
}
