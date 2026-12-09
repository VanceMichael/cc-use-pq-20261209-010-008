import assert from 'node:assert/strict';
import { test,type TestContext } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { catalogue, faded, hero, notices, files, packet } from '../examples/stock.js';
import { readPpm } from '../src/media/editor.js';
import { boundedFile, outputFile, readJson } from '../src/desk/files.js';

async function folder(t:TestContext) {
  const root=await mkdtemp(join(tmpdir(),'swatch-test-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const paths=Object.fromEntries(['catalogue','notices','archive','other','saved','editable','release','preview','temp']
    .map(name=>[name,join(root,name)]));
  await writeFile(paths.catalogue,JSON.stringify(catalogue));
  await writeFile(paths.notices,JSON.stringify(notices));
  const originals=[];
  for (const [index,data] of files().entries()) {
    const name=join(root,'image-'+index);
    await writeFile(name,data);
    originals.push(name);
  }
  return {root,paths,originals};
}

function cli(command:string[],expected=0) {
  const result=spawnSync(process.execPath,['dist/src/main.js',...command],{encoding:'utf8',timeout:6000});
  if (result.error) {
    throw result.error;
  }
  assert.equal(result.status,expected,result.stdout+'\n'+result.stderr);
  return JSON.parse(result.stdout);
}

test('normal commands create an archival record and verify the issued report',async t=>{
  const {paths,originals}=await folder(t);
  const help=cli(['--help']);
  assert.ok(help.commands.includes('audit EVIDENCE REPORT'));
  assert.equal(cli(['inspect'],1).fault,'input');
  const built=cli(['archive',paths.catalogue,paths.notices,paths.archive,...originals]);
  assert.equal(built.output,paths.archive);
  assert.equal(built.bytes,(await readFile(paths.archive)).length);
  const indexed=cli(['index',paths.archive]);
  assert.equal(indexed.images.length,5);
  const released=cli(['audit',paths.archive,paths.saved]);
  assert.deepEqual(released.ready,['coat','scarf']);
  assert.equal(cli(['verify',paths.archive,paths.saved]).source,released.source);
  assert.equal(cli(['summary',paths.archive]).counts.ready,2);
  assert.equal(cli(['trace',paths.archive,'coat-hero']).purpose,'hero');
  assert.equal(cli(['product',paths.archive,'scarf']).reference.id,'scarf-proof');
});

test('an invalid nested packet cannot replace an earlier good collection',async t=>{
  const {root,paths,originals}=await folder(t);
  cli(['archive',paths.catalogue,paths.notices,paths.archive,...originals]);
  const all=await readFile(paths.archive);
  await writeFile(paths.temp,packet(hero).subarray(0,-4));
  const damaged=cli(['archive',paths.catalogue,paths.notices,paths.archive,paths.temp],1);
  assert.equal(damaged.fault,'format');
  assert.match(damaged.error,/section lengths/);
  assert.deepEqual(await readFile(paths.archive),all);
  assert.equal(cli(['summary',paths.archive]).counts.ready,2);
  assert.ok((await readdir(root)).every(name=>!name.endsWith('.tmp')));
});

test('a positive release cannot be reused with changed original evidence or facts',async t=>{
  const {paths,originals}=await folder(t);
  cli(['archive',paths.catalogue,paths.notices,paths.archive,...originals]);
  const data=cli(['issue',paths.archive,paths.release,'coat']);
  assert.equal(data.count,1);
  assert.equal(cli(['recheck',paths.archive,paths.release]).ok,true);
  const receipt=JSON.parse(await readFile(paths.release,'utf8'));
  receipt.entries[0].label='错件';
  await writeFile(paths.release,JSON.stringify(receipt));
  const revised=cli(['recheck',paths.archive,paths.release],2);
  assert.equal(revised.difference,'release.entries[0].label');
  assert.equal(cli(['issue',paths.archive,paths.release,'coat','coat'],1).fault,'conflict');
  assert.equal(JSON.parse(await readFile(paths.release,'utf8')).entries[0].label,'错件');
});

test('display and difference commands retain product readiness for an unrelated variant',async t=>{
  const {paths,originals}=await folder(t);
  cli(['archive',paths.catalogue,paths.notices,paths.archive,...originals]);
  await writeFile(paths.temp,packet(faded));
  originals[1]=paths.temp;
  cli(['archive',paths.catalogue,paths.notices,paths.other,...originals]);
  const report=cli(['compare',paths.archive,paths.other]);
  assert.deepEqual(report.changes.map((x:{id:string})=>x.id),['coat']);
  assert.equal(report.changes[0].current,'hold');
  assert.equal(cli(['equivalent',paths.archive,paths.other]).equal,false);
  assert.deepEqual(cli(['display',paths.other]).map((r:{product:string})=>r.product),['scarf']);
  const area=cli(['area',paths.other,'coat','coat-hero','body']);
  assert.equal(area.area.peak,174);
  assert.equal(area.disclosure,'present');
  assert.equal(cli(['issues',paths.other]).areas.violations[0].image,'coat-hero');
});

test('operator preview, sample and editable packing retain a local bounded crop',async t=>{
  const {paths,originals}=await folder(t);
  await writeFile(paths.editable,JSON.stringify(hero));
  const stored=cli(['pack',paths.editable,paths.temp]);
  assert.equal(stored.bytes,packet(hero).length);
  assert.deepEqual(await readFile(paths.temp),await readFile(originals[1]));
  const view=cli(['preview',paths.temp,paths.preview,'16','4','4','3']);
  assert.equal(view.id,'coat-hero');
  const pixels=readPpm(await readFile(paths.preview));
  assert.equal(pixels.width,4);
  assert.equal(pixels.height,3);
  assert.deepEqual([...pixels.pixels.subarray(3,6)],[81,52,13]);
  assert.deepEqual(cli(['sample',paths.temp,'17','4']).samples[0].colour,[81,52,13]);
  const diagnostic=cli(['layout',paths.temp]);
  assert.equal(diagnostic.metadata+diagnostic.tiles+diagnostic.header+diagnostic.digest,stored.bytes);
  assert.equal(cli(['preview',paths.temp,paths.preview,'16','4','6','3'],1).fault,'input');
  assert.equal(cli(['inspect',paths.temp]).width,20);
});

test('a generated patch preview is bounded and has the same residual as pixel evaluation',async t=>{
  const {paths,originals}=await folder(t);
  await writeFile(paths.temp,packet(faded));
  const result=cli(['patch',originals[0],paths.temp,paths.preview,'10','6','3','2']);
  assert.equal(result.candidate,'coat-hero');
  assert.equal(result.reference,'coat-proof');
  const values=readPpm(await readFile(paths.preview));
  assert.deepEqual([...values.pixels],[174,3,31,174,3,31,174,3,31,174,3,31,174,3,31,174,3,31]);
  assert.equal(cli(['patch',originals[3],paths.temp,paths.preview,'1','1','2','2'],1).fault,'conflict');
  assert.equal(readPpm(await readFile(paths.preview)).width,3);
});

test('a browser-free shelf decision validates channel assignment through saved inputs',async t=>{
  const {paths,originals}=await folder(t);
  cli(['archive',paths.catalogue,paths.notices,paths.archive,...originals]);
  const setting={outlet:'print',permitsRender:false,needsDetail:false,heroLimit:1,products:['coat','scarf']};
  await writeFile(paths.editable,JSON.stringify(setting));
  const result=cli(['shelf',paths.archive,paths.editable]);
  assert.equal(result.outlet,'print');
  assert.equal(result.decisions[0].listed,false);
  assert.deepEqual(result.decisions[0].gaps,['no qualifying hero for this channel']);
  assert.equal(result.decisions[1].listed,true);
  await writeFile(paths.editable,JSON.stringify({...setting,permitsRender:true}));
  assert.deepEqual(cli(['shelf',paths.archive,paths.editable]).decisions[0].assets.map((x:{id:string})=>x.id),
    ['coat-hero','coat-detail']);
});

test('damaged report verification and filesystem limits preserve valid artifacts',async t=>{
  const {root,paths,originals}=await folder(t);
  cli(['archive',paths.catalogue,paths.notices,paths.archive,...originals]);
  cli(['audit',paths.archive,paths.saved]);
  const saved=JSON.parse(await readFile(paths.saved,'utf8'));
  saved.ready=[];
  await writeFile(paths.saved,JSON.stringify(saved));
  assert.equal(cli(['verify',paths.archive,paths.saved],2).difference,'review.ready');
  const source=await boundedFile(originals[0],packet(hero).length+20);
  assert.deepEqual(source,await readFile(originals[0]));
  await assert.rejects(boundedFile(originals[0],2),/byte limit/);
  await assert.rejects(boundedFile(root,99),/regular file/);
  await mkdir(paths.temp);
  await assert.rejects(outputFile(paths.temp,'bad'));
  assert.ok((await readdir(root)).every(x=>!x.endsWith('.tmp')));
  await writeFile(paths.preview,Buffer.of(255));
  await assert.rejects(readJson(paths.preview,64),/UTF-8/);
  await outputFile(paths.preview,'{"proof":true}');
  assert.deepEqual(await readJson(paths.preview,64),{proof:true});
});
