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
for (const name of fs.readdirSync(path.join(__dirname, '../examples')).filter(n=>n.endsWith('.md'))) {
  const md = read('examples/'+name);
  const issues = audit(md);
  assert.equal(issues.length, 0, name + ': ' + issues.join('; '));
  const escaped = md.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  assert(read('examples/'+name.replace(/md$/, 'html'))===template.replace('@@PRODUCTION_MD@@',()=>escaped), name+' HTML drift');
  console.log('OK',name);
}
