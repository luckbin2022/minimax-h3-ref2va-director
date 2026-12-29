// node tests/pictures.cjs — generated test data only, no project files.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {spawnSync} = require('node:child_process');
const template = fs.readFileSync(path.join(__dirname,'../templates/report.html'),'utf8');
assert(template.includes('id="embedded-pictures"'), 'report needs persistent pictures, not just a file picker');
const {build} = require('../scripts/embed-images.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'ref2va-pictures-'));
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const file = '正面$&.PNG';
const base = {文件:file,修订:'r1',状态:'待出图'};
const row = (id,p)=>`- 图片 ${id}：${JSON.stringify(p)}`;
const make = (p=base)=>['# 测试 <&> @@PRODUCTION_MD@@','## 人物资产','### C001 · 甲',row('C001-V01',p),
  row('C001-V02',{文件:'侧面.png',修订:'r1',状态:'已有提示词'}),
  '## 场一','### 01','- 挂图顺序：["C001-V01"]','```text','<d>不要改 $& </d>','```',
  '### 02','- 挂图顺序：["C001-V01"]',''].join('\n');
try {
  assert.throws(()=>build(make(),dir),/未匹配/);
  fs.writeFileSync(path.join(dir,file),png);
  fs.writeFileSync(path.join(dir,'不属于项目.png'),png);
  const result=build(make(),dir);
  const records=JSON.parse(result.html.match(/<script id="embedded-pictures"[^>]*>(.*?)<\/script>/s)[1]);
  assert.deepEqual(Object.keys(records),['C001-V01']);
  assert.equal(records['C001-V01'].file,file);
  assert.deepEqual(Buffer.from(records['C001-V01'].base64,'base64'),png);
  assert.equal(result.html.split(png.toString('base64')).length,2);
  assert(result.md.includes('"状态":"已出图"') && result.md.includes('"状态":"已有提示词"'));
  assert(!result.md.includes('已核验')&&!result.md.includes('实传文件'));
  assert(!result.html.includes(dir)&&!result.md.includes('base64'));
  const text=result.html.match(/<textarea id="source" hidden>(.*?)<\/textarea>/s)[1];
  assert.equal(text.replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&'),result.md);
  assert.equal(build(result.md,dir).md,result.md);
  const code=template.split('<script>').at(-1).split('try {render(parse(source));}')[0];
  const {loadEmbedded,parse,auditProduction}=vm.runInNewContext(code+'\n({loadEmbedded,parse,auditProduction})',{
    document:{querySelector:()=>null,getElementById:()=>({value:''})},URL,Blob,atob
  });
  const data=records['C001-V01'],entry={p:base};
  assert(!loadEmbedded(entry,{...data,file:'错图.png'}));
  assert(!loadEmbedded(entry,{...data,revision:'r2'}));
  assert(!loadEmbedded(entry,{...data,mime:'image/svg+xml'}));
  assert(loadEmbedded(entry,data));
  URL.revokeObjectURL(entry.url);
  const example=fs.readFileSync(path.join(__dirname,'../examples/ensemble.md'),'utf8');
  const first=JSON.parse(example.match(/^- 图片 C001-V01：(.+)$/m)[1]);
  fs.writeFileSync(path.join(dir,first.文件),png);
  const {project,groups}=parse(build(example,dir).md);
  auditProduction(project,groups,false);
  const audit=groups.at(-1).items[0].audit;
  assert(audit.stale&&!audit.confirmed);
  assert.deepEqual(Array.from(audit.slots,s=>s.id),JSON.parse(example.match(/^- 挂图顺序：(.+)$/m)[1]));
  const input=path.join(dir,'input.md'),output=path.join(dir,'report.md');
  fs.writeFileSync(input,make());
  const cli=()=>spawnSync(process.execPath,[require.resolve('../scripts/embed-images.cjs'),input,dir,output],{encoding:'utf8'});
  assert.equal(cli().status,0);
  assert.equal(fs.readFileSync(output,'utf8'),result.md);
  assert.equal(fs.readFileSync(path.join(dir,'report.html'),'utf8'),result.html);
  assert.match(cli().stderr,/目标已存在/);
  assert(build(make({...base,状态:'已核验',核验:'已核正面与衣装'}),dir).md.includes('已核正面与衣装'));
  assert.throws(()=>build(make({...base,文件:'../x.png'}),dir),/文件名/);
  assert.throws(()=>build(make()+row('C002-V01',base),dir),/重复/);
  assert.throws(()=>build(make().replace('侧面.png','缺图.png').replace('已有提示词','已出图'),dir),/缺少/);
  assert.throws(()=>build(result.md.replace(/"原图摘要":"\w+"/,'"原图摘要":"旧摘要"'),dir),/原图内容已变/);
  fs.writeFileSync(path.join(dir,file),Buffer.from('<svg></svg>'));
  assert.throws(()=>build(make(),dir),/格式/);
  console.log('OK embedded originals, partial sets, exact names, duplicate slots, status and error paths');
} finally {
  fs.rmSync(dir,{recursive:true,force:true});
}
