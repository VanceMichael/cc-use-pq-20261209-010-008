import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { catalogue, notices, files, faded, packet } from './stock.js';
import { encodeBrowse, makeBrowse } from '../src/media/browse.js';

const folder=await mkdtemp(join(tmpdir(),'swatch-check-'));
const paths=Object.fromEntries(['stock','notices','archive','report','bad','faded','second','release',
  'browse','browse-archive','triage','stale']
  .map(label=>[label,join(folder,label)]));
const argumentsFor=[];
for (const [index,wire] of files().entries()) {
  const path=join(folder,`image-${index}`);
  await writeFile(path,wire);
  argumentsFor.push(path);
}
const originalArguments=[...argumentsFor];
function call(args:string[],code=0) {
  const result=spawnSync(process.execPath,['dist/src/main.js',...args],{encoding:'utf8',timeout:6000});
  if (result.error) throw result.error;
  assert.equal(result.status,code,result.stdout+'\n'+result.stderr);
  return JSON.parse(result.stdout);
}
try {
  await writeFile(paths.stock,JSON.stringify(catalogue));
  await writeFile(paths.notices,JSON.stringify(notices));
  call(['archive',paths.stock,paths.notices,paths.archive,...argumentsFor]);
  assert.deepEqual(call(['audit',paths.archive,paths.report]).ready,['coat','scarf']);
  const before=await readFile(paths.archive);
  await writeFile(paths.bad,files()[1].subarray(0,-1));
  call(['archive',paths.stock,paths.notices,paths.archive,paths.bad],1);
  assert.deepEqual(await readFile(paths.archive),before);
  await writeFile(paths.faded,packet(faded));
  argumentsFor[1]=paths.faded;
  call(['archive',paths.stock,paths.notices,paths.second,...argumentsFor]);
  const difference=call(['compare',paths.archive,paths.second]);
  assert.deepEqual(difference.changes.map((x:{id:string})=>x.id),['coat']);
  const area=call(['area',paths.second,'coat','coat-hero','body']);
  assert.equal(area.disclosure,'present');
  assert.equal(area.area.misses,9);
  assert.equal(call(['issue',paths.second,paths.release]).count,1);
  assert.equal(call(['recheck',paths.second,paths.release]).ok,true);

  const browseWires=files().map(wire=>encodeBrowse(makeBrowse(wire,4)));
  const browsePaths:string[]=[];
  for (const [index,wire] of browseWires.entries()) {
    const path=join(folder,`browse-${index}`);
    await writeFile(path,wire);
    browsePaths.push(path);
  }
  call(['archive',paths.stock,paths.notices,paths.browseArchive,...originalArguments,...browsePaths]);
  const screened=call(['screen',paths.browseArchive,paths.triage]);
  assert.deepEqual(screened.shortlist,['coat','scarf']);
  assert.ok(screened.memory.increment<=48*1024*1024);
  assert.equal(call(['rescreen',paths.browseArchive,paths.triage]).ok,true);
  // Formal display is decided only by full-size evidence and is independent of the browse shortlist.
  assert.deepEqual(call(['display',paths.browseArchive]).map((row:{product:string})=>row.product),['coat','scarf']);

  // A browse-only archive can screen nothing without sources and can never issue a formal display list.
  const browseOnly=join(folder,'browse-only');
  call(['archive',paths.stock,paths.notices,browseOnly,...browsePaths]);
  const early=call(['screen',browseOnly,join(folder,'early-triage')]);
  assert.deepEqual(early.shortlist,[]);
  assert.deepEqual(call(['display',browseOnly]),[]);
  // A wrong-version thumbnail relabelled as coat evidence must hold the browse shortlist,
  // while the full-size formal conclusion for scarf stays independently available.
  const scarfBrowse=makeBrowse(files()[3],4);
  const stale=encodeBrowse({...scarfBrowse,id:'coat-stale',product:'coat',
    revision:'sample-b',source:'coat-hero'});
  await writeFile(paths.stale,stale);
  const staleArchive=join(folder,'stale-archive');
  call(['archive',paths.stock,paths.notices,staleArchive,...originalArguments,...browsePaths,paths.stale]);
  const triage=call(['screen',staleArchive,join(folder,'stale-triage')]);
  assert.deepEqual(triage.shortlist,['scarf']);
  assert.ok(triage.held.includes('coat'));
  assert.equal(call(['rescreen',staleArchive,join(folder,'stale-triage')]).ok,true);
  console.log(JSON.stringify({confirmed:true,altered:area.product,misses:area.area.misses,undamaged:'scarf',
    shortlist:screened.shortlist,staleShortlist:triage.shortlist,memoryBytes:screened.memory.increment}));
} finally {
  await rm(folder,{recursive:true,force:true});
}
