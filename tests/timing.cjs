// Optional maintainer check: node tests/timing.cjs (no packages required).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n?/g, '\n');
const template = read('templates/report.html');
const script = template.split('<script>').at(-1).split('try {render(parse(source));}')[0];
const api = vm.runInNewContext(script + '\n({parse, promptErrors, auditProduction})', {
  document: {querySelector: () => null, getElementById: () => ({value: ''})}
});
const example = read('examples/ensemble.md');
const sample = api.parse(example).groups.at(-1).items[0].prompt;
const prompt = shots => sample.replace(/^\[Shot 1\].*$/m, shots.map((range,i) =>
  `[Shot ${i+1}] ${range}在 <Subject 1>，<Subject 2> 望向 <Subject 3> 和 <Subject 4>。`).join('\n'));
const cases = [
  [false, ''], [false, '', 'At 00:03.500, '],
  [true, '0.00s-9.00s '], [true, '0.00s-4.00s ', '4.00s-9.00s '],
  [false, '0.00s-3.50s ', '3.50s-9.00s '], [false, '1.00s-9.00s '],
  [false, '0.00s-0.00s ', '0.00s-9.00s '], [false, '0.00s-8.00s '],
  [false, '0.00s-10.00s '], [false, '0.00s-4.00s ', '5.00s-9.00s '],
  [false, '0.00s-5.00s ', '4.00s-9.00s '], [false, '0.00s-0.1.2s ']
];
for (const [expected,...ranges] of cases) {
  const errors = api.promptErrors(prompt(ranges));
  assert.equal(!errors.length, expected, JSON.stringify(ranges) + ': ' + errors.join('; '));
}
function audit(md) {
  const {project,groups} = api.parse(md);
  const issues = api.auditProduction(project,groups,false);
  return [...issues, ...groups.flatMap(g=>g.items.flatMap(i=>i.audit?.errors || []))];
}
assert(audit(example.replace('时长：9秒','时长：9.5秒')).some(e=>e.includes('整秒')));
const multi = read('examples/dialogue15.md');
assert(audit(multi.replace('[7,"B","B"', '[7.5,"B","B"')).some(e=>e.includes('整秒')));
assert(audit(multi.replace('0.00s-7.00s','0.00s-6.00s').replace('7.00s-15.00s','6.00s-15.00s'))
  .some(e=>e.includes('镜表')));
// Keep the ranges and the other shot intact. A stale review code alone is not a diagnosis.
const reverse = read('examples/reverse.md');
const editShot = (md,n,edit) => md.replace(new RegExp(`^\\[Shot ${n}\\].*$`,'m'),edit);
const faults = [
  [reverse,1,s=>s.replace('过肩中近景','过肩全景'), '景别'],
  [reverse,2,s=>s.replace('眼平','俯拍'), '角度'],
  [reverse,1,s=>s.replace('画左边缘','画右边缘'), '构图'],
  [example,1,s=>s.replace('摄影机固定','摄影机缓推'), '运镜'],
  [example,1,s=>s+'随后切至手部特写。', '另起'],
  [example,1,s=>s+'镜头切换到房门。', '另起'],
  [example,1,s=>s+'随后反打母亲近景。', '另起'],
  [example,1,s=>s+'第3秒切至手腕特写。', '另起'],
  [example,1,s=>s+'\n镜头继续拍摄。', '独占一行'],
  [example,1,s=>s.replace('眼平','').replace('谁先上台？','眼平'), '角度'],
  [multi,2,s=>s.replace('双人中近景','双人中景'), '景别'],
];
const missed=[];
for (const [md,n,edit,reason] of faults) {
  const changed=editShot(md,n,edit);
  assert.notEqual(changed,md);
  const errors=audit(changed);
  if (!errors.some(e=>e.includes(`镜${n} `)&&e.includes(reason))) missed.push([n,reason,errors]);
}
assert.deepEqual(missed,[]);
const changeRow = (md,fn) => md.replace(/^- 镜表：(.+)$/m,(_,json)=>{
  const rows=JSON.parse(json);
  fn(rows[0]);
  return '- 镜表：'+JSON.stringify(rows);
});
assert(audit(changeRow(example,row=>row.splice(7))).some(e=>e.includes('九列')));
assert(audit(changeRow(example,row=>row[8]='待核')).some(e=>e.includes('动机')));
assert(audit(changeRow(example,row=>row[4]='跟拍')).some(e=>e.includes('运镜与声画轴')));
assert(audit(changeRow(reverse,row=>row[3]='近景')).some(e=>e.includes('起幅景别')));
assert(audit(changeRow(example,row=>row[7]='胸高')).some(e=>e.includes('拍摄角度，机高')));
assert(audit(changeRow(example,row=>row[8]='保持同框看清递进反应')).some(e=>e.includes('分镜需复评')));
const wide=api.parse(example.replaceAll('三人中景','三人全景'));
api.auditProduction(wide.project,wide.groups,false);
assert([...wide.groups.at(-1).items[0].audit.warnings].some(e=>e.includes('留镜理由')));
assert(!audit(editShot(reverse,2,s=>s.replace('切至','反打，'))).some(e=>e.includes('另起')));
assert(!audit(editShot(example,1,s=>s.replace('谁先上台？','随后切到哪？')+'焦点移到画左，不切镜。'))
  .some(e=>e.includes('另起')));
for (const name of fs.readdirSync(path.join(__dirname, '../examples')).filter(n=>n.endsWith('.md'))) {
  const md = read('examples/'+name);
  const issues = audit(md);
  assert.equal(issues.length, 0, name + ': ' + issues.join('; '));
  const escaped = md.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  assert(read('examples/'+name.replace(/md$/, 'html'))===template.replace('@@PRODUCTION_MD@@',()=>escaped), name+' HTML drift');
  console.log('OK',name);
}
