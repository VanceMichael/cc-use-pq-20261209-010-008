import assert from 'node:assert/strict';
import { test,type TestContext } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { catalogue, files, notices, packet, scarf } from '../examples/stock.js';
import { decodeBrowse, encodeBrowse, makeBrowse } from '../src/media/browse.js';

async function folder(t:TestContext) {
  const root=await mkdtemp(join(tmpdir(),'swatch-browse-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const paths=Object.fromEntries(['catalogue','notices','archive','triage','browse','crop','preview']
    .map(name=>[name,join(root,name)]));
  await writeFile(paths.catalogue,JSON.stringify(catalogue));
  await writeFile(paths.notices,JSON.stringify(notices));
  const originals:string[]=[];
  for (const [index,data] of files().entries()) {
    const name=join(root,`image-${index}`);
    await writeFile(name,data);
    originals.push(name);
  }
  return {root,paths,originals};
}

function cli(command:string[],expected=0) {
  const result=spawnSync(process.execPath,['dist/src/main.js',...command],{encoding:'utf8',timeout:6000});
  if (result.error) throw result.error;
  assert.equal(result.status,expected,result.stdout+'\n'+result.stderr);
  return JSON.parse(result.stdout);
}

test('browse builds a low-resolution packet whose identity and range are inspectable',async t=>{
  const {paths,originals}=await folder(t);
  const made=cli(['browse',originals[1],paths.browse,'4']);
  assert.equal(made.id,'coat-hero-view');
  assert.equal(made.source,'coat-hero');
  assert.deepEqual(made.view,{x:0,y:0,width:20,height:17});
  assert.equal(made.width,5);
  const inspected=cli(['inspect-browse',paths.browse]);
  assert.equal(inspected.product,'coat');
  assert.equal(inspected.factor,4);
  assert.equal(inspected.fingerprint,decodeBrowse(await readFile(paths.browse)).fingerprint);
  const partial=cli(['browse',originals[1],paths.crop,'4','5','5','8','8','coat-crop']);
  assert.deepEqual(partial.view,{x:5,y:5,width:8,height:8});
  assert.equal(partial.width,2);
});

test('a mixed archive screens browse packets while the formal track keeps its own verdict',async t=>{
  const {root,paths,originals}=await folder(t);
  const heroView=join(root,'hero-view');
  const scarfView=join(root,'scarf-view');
  cli(['browse',originals[1],heroView,'4']);
  cli(['browse',originals[3],scarfView,'4']);
  cli(['archive',paths.catalogue,paths.notices,paths.archive,...originals,heroView,scarfView]);
  const indexed=cli(['index',paths.archive]);
  assert.equal(indexed.version,2);
  assert.equal(indexed.browses.length,2);
  assert.equal(indexed.images.length,5);
  const screened=cli(['screen',paths.archive,paths.triage]);
  assert.deepEqual(screened.shortlist,['coat','scarf']);
  assert.ok(screened.memory.increment>0);
  assert.equal(cli(['rescreen',paths.archive,paths.triage]).ok,true);
  const coat=cli(['triage',paths.archive,'coat']);
  assert.equal(coat.result,'screened');
  assert.equal(coat.findings[0].fullView,true);
  const display=cli(['display',paths.archive]);
  assert.deepEqual(display.map((row:{product:string})=>row.product),['coat','scarf']);
});

test('a damaged browse packet is refused by archive and cannot replace good evidence',async t=>{
  const {root,paths,originals}=await folder(t);
  const heroView=join(root,'hero-view');
  cli(['browse',originals[1],heroView,'4']);
  const good=Buffer.from(await readFile(paths.archive).catch(()=>Buffer.alloc(0)));
  await writeFile(heroView,(await readFile(heroView)).subarray(0,-4));
  const failed=cli(['archive',paths.catalogue,paths.notices,paths.archive,...originals,heroView],1);
  assert.equal(failed.fault,'format');
  assert.match(failed.error,/browse checksum differs/);
  assert.deepEqual(await readFile(paths.archive).catch(()=>good),good);
});

test('a stale thumbnail holds the product off the shortlist but leaves formal display intact',async t=>{
  const {root,paths,originals}=await folder(t);
  const stalePath=join(root,'stale-view');
  const stale=encodeBrowse({...makeBrowse(packet(scarf),4),
    id:'coat-stale',product:'coat',revision:'sample-b',source:'coat-hero'});
  await writeFile(stalePath,stale);
  cli(['archive',paths.catalogue,paths.notices,paths.archive,...originals,stalePath]);
  const screened=cli(['screen',paths.archive,paths.triage]);
  assert.deepEqual(screened.shortlist,[]);
  assert.deepEqual(screened.held,['coat','scarf']);
  const coat=cli(['triage',paths.archive,'coat']);
  assert.equal(coat.result,'held');
  assert.ok(coat.reasons.some((message:string)=>message.includes('stale')));
  const saved=JSON.parse(await readFile(paths.triage,'utf8'));
  saved.shortlist=['coat'];
  await writeFile(paths.triage,JSON.stringify(saved));
  assert.equal(cli(['rescreen',paths.archive,paths.triage],2).difference,'triage.shortlist');
  assert.deepEqual(cli(['display',paths.archive]).map((row:{product:string})=>row.product),['coat','scarf']);
});

test('a partial browse records its limited range and still reaches manual preview',async t=>{
  const {root,paths,originals}=await folder(t);
  const full=join(root,'full-view');
  const cropPath=join(root,'crop-view');
  const scarfView=join(root,'scarf-view');
  cli(['browse',originals[1],full,'4']);
  cli(['browse',originals[1],cropPath,'4','5','5','8','8','coat-crop']);
  cli(['browse',originals[3],scarfView,'4']);
  cli(['archive',paths.catalogue,paths.notices,paths.archive,...originals,full,cropPath,scarfView]);
  cli(['screen',paths.archive,paths.triage]);
  const coat=cli(['triage',paths.archive,'coat']);
  const partial=coat.findings.find((item:{id:string})=>item.id==='coat-crop');
  assert.equal(partial.fullView,false);
  assert.match(partial.notes[0],/part of the image/);
  assert.equal(coat.result,'screened');
});

test('browse-only evidence cannot issue a formal display list',async t=>{
  const {root,paths,originals}=await folder(t);
  const heroView=join(root,'hero-view');
  const scarfView=join(root,'scarf-view');
  cli(['browse',originals[1],heroView,'4']);
  cli(['browse',originals[3],scarfView,'4']);
  cli(['archive',paths.catalogue,paths.notices,paths.archive,heroView,scarfView]);
  const screened=cli(['screen',paths.archive,paths.triage]);
  assert.deepEqual(screened.shortlist,[]);
  assert.deepEqual(cli(['display',paths.archive]),[]);
  cli(['issue',paths.archive,paths.preview,'coat'],1);
});

test('screening a 64-product batch stays within the 48 MiB resident-memory increment',async t=>{
  const root=await mkdtemp(join(tmpdir(),'swatch-memory-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const cataloguePath=join(root,'catalogue');
  const noticesPath=join(root,'notices');
  const evidencePath=join(root,'evidence');
  const triagePath=join(root,'triage');
  const variants=[];
  const imageArgs:string[]=[];
  const browseArgs:string[]=[];
  for (let index=0;index<64;index+=1) {
    const id=`p${String(index).padStart(2,'0')}`;
    const reference=`${id}-proof`;
    variants.push({id,revision:'r1',title:`产品 ${id}`,reference,requireDetail:false,
      contributors:['desk'],areas:[{id:'body',box:{x:0,y:0,width:16,height:16},maxDelta:8,maxMisses:0}]});
    const base={width:64,height:64,product:id,revision:'r1',author:'desk',background:'#335577',
      rectangles:[{box:{x:40,y:40,width:20,height:20},colour:'#99AABB'}]};
    const referenceWire=packet({...base,id:reference,origin:'photograph',purpose:'reference',source:''});
    const heroWire=packet({...base,id:`${id}-hero`,origin:'photograph',purpose:'hero',source:reference});
    const browseWire=encodeBrowse(makeBrowse(heroWire,4));
    const referencePath=join(root,reference);
    const heroPath=join(root,`${id}-hero`);
    const browsePath=join(root,`${id}-view`);
    await writeFile(referencePath,referenceWire);
    await writeFile(heroPath,heroWire);
    await writeFile(browsePath,browseWire);
    imageArgs.push(referencePath,heroPath);
    browseArgs.push(browsePath);
  }
  await writeFile(cataloguePath,JSON.stringify({collection:'mem-batch',variants}));
  await writeFile(noticesPath,JSON.stringify([]));
  cli(['archive',cataloguePath,noticesPath,evidencePath,...imageArgs,...browseArgs]);
  const result=cli(['screen',evidencePath,triagePath]);
  assert.equal(result.shortlist.length,64);
  assert.ok(result.memory.increment<=48*1024*1024,
    `memory increment ${result.memory.increment} exceeds 48 MiB`);
});

test('bad factors and malformed browse packets are rejected as faults',async t=>{
  const {root,paths,originals}=await folder(t);
  assert.equal(cli(['browse',originals[1],paths.browse,'1'],1).fault,'input');
  const malformed=join(root,'malformed');
  await writeFile(malformed,Buffer.from('SWBRnot-a-real-packet'));
  assert.equal(cli(['inspect-browse',malformed],1).fault,'format');
});
