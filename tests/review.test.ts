import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalogue, detail, faded, files, hero, notices, original, packet, scarf, scarfProof } from '../examples/stock.js';
import { parseCatalogue } from '../src/review/catalogue.js';
import { displayCards, productCard, reviewCatalogue } from '../src/review/decision.js';
import { compareReports, disclosureInventory, mismatchInventory } from '../src/review/changes.js';
import { arrangeShelf, releaseSummary, traceImage } from '../src/review/shelves.js';
import { comparisonCard, issueList, nextActions } from '../src/desk/diagnostic.js';
import { issueRelease, patchPreview, sampleImage, verifyRelease, verifyReview, verifySameEvidence } from '../src/desk/proof.js';

const source=()=>reviewCatalogue(catalogue,notices,files());

test('catalogue validation rejects duplicate product, reference, area, and contributor names',()=>{
  assert.throws(()=>parseCatalogue({...catalogue,variants:[catalogue.variants[0],catalogue.variants[0]]}),/duplicate product/);
  const [one,two]=catalogue.variants;
  assert.throws(()=>parseCatalogue({...catalogue,variants:[one,{...two,reference:one.reference}]}),/duplicate reference/);
  assert.throws(()=>parseCatalogue({...catalogue,variants:[{...one,areas:[...one.areas,one.areas[0]]}]}),/duplicate comparison/);
  assert.throws(()=>parseCatalogue({...catalogue,variants:[{...one,contributors:['desk','desk']}]}),/duplicate contributor/);
  assert.throws(()=>parseCatalogue({...catalogue,variants:[{...one,requireDetail:'yes'}]}),/must state/);
  assert.throws(()=>parseCatalogue({...catalogue,variants:[{...one,areas:[{...one.areas[0],maxMisses:999}]}]}),/allowed misses/);
});

test('two product variants can be independently reviewed, displayed and traced',()=>{
  const report=source();
  assert.deepEqual(report.ready,['coat','scarf']);
  assert.equal(report.products[0].reference?.id,'coat-proof');
  assert.deepEqual(displayCards(report).map(x=>[x.product,x.renderings]),[['coat',['coat-hero']],['scarf',[]]]);
  assert.deepEqual(traceImage(report,'coat-proof').usedAsReferenceBy,['coat-detail','coat-hero']);
  assert.equal(traceImage(report,'coat-hero').notice,'present');
  assert.equal(traceImage(report,'scarf-hero').notice,'optional');
  assert.throws(()=>traceImage(report,'missing'),/no accepted evidence/);
});

test('metadata authority uses product, revision, purpose, and assigned source jointly',()=>{
  const badRevision=packet({...hero,revision:'sample-a'});
  assert.throws(()=>reviewCatalogue(catalogue,notices,[badRevision]),/different product revision/);
  const badAuthor=packet({...hero,author:'vendor'});
  assert.throws(()=>reviewCatalogue(catalogue,notices,[badAuthor]),/unlisted contributor/);
  const wrongReference=packet({...hero,source:'scarf-proof'});
  assert.throws(()=>reviewCatalogue(catalogue,notices,[wrongReference]),/assigned original/);
  const cleaned=packet({...original,origin:'render'});
  assert.throws(()=>reviewCatalogue(catalogue,notices,[cleaned]),/cannot be the original/);
  const altered=packet({...detail,origin:'render'});
  assert.throws(()=>reviewCatalogue(catalogue,notices,[altered]),/detail photograph/);
  assert.throws(()=>reviewCatalogue(catalogue,[],[packet({...hero,product:'new-product'})]),/unregistered product/);
});

test('replay can return one accepted image but two different files cannot share its ID',()=>{
  const originals=files();
  const report=reviewCatalogue(catalogue,notices,[...originals,originals[0]]);
  assert.equal(report.duplicates,1);
  assert.deepEqual(report.ready,['coat','scarf']);
  assert.equal(report.source,source().source);
  assert.throws(()=>reviewCatalogue(catalogue,notices,[...originals,packet(faded)]),/two different files/);
  const reordered=reviewCatalogue({...catalogue,variants:[...catalogue.variants].reverse()},notices,[...originals].reverse());
  assert.deepEqual(reordered,source());
});

test('a perfectly fitting image still requires a rendering notice and vice versa',()=>{
  const unsaid=reviewCatalogue(catalogue,[],files());
  assert.deepEqual(unsaid.ready,['scarf']);
  const card=comparisonCard(unsaid,'coat','coat-hero','body');
  assert.equal(card.area.outcome,'match');
  assert.equal(card.disclosure,'missing');
  const different=reviewCatalogue(catalogue,notices,[packet(original),packet(faded),packet(detail)]);
  const graded=comparisonCard(different,'coat','coat-hero','body');
  assert.equal(graded.disclosure,'present');
  assert.equal(graded.area.outcome,'mismatch');
  assert.equal(graded.area.misses,9);
  assert.equal(graded.area.examples.length,8);
  assert.equal(graded.area.peak,174);
  assert.equal(graded.area.median,0);
  assert.equal(different.ready.length,0);
});

test('a candidate image with insufficient coverage cannot get a match for a missing region',()=>{
  const smaller=packet({...hero,width:17,rectangles:[]});
  const report=reviewCatalogue(catalogue,notices,[packet(original),smaller,packet(detail)]);
  const trim=comparisonCard(report,'coat','coat-hero','trim');
  assert.equal(trim.area.outcome,'missing');
  assert.equal(trim.area.peak,null);
  assert.equal(trim.area.misses,0);
  assert.equal(trim.area.pixelCount,0);
  assert.equal(trim.state,'hold');
  assert.equal(mismatchInventory(report).violations.find(row=>row.area==='trim')?.reason,'missing');
});

test('catalogue keeps unresolved evidence when an original or detail is absent',()=>{
  const report=reviewCatalogue(catalogue,notices,[packet(hero),packet(scarf),packet(scarfProof)]);
  const coat=productCard(report,'coat');
  assert.deepEqual(coat.reasons,['reference image not received','detail photograph not received','candidate images require review']);
  assert.deepEqual(coat.images[0].areas,[]);
  assert.deepEqual(report.ready,['scarf']);
  assert.equal(issueList(report).waiting[0],'coat');
  assert.equal(nextActions(report)[0].task,'supply original reference');
  assert.equal(releaseSummary(report).counts.noReference,1);
});

test('notice lists distinguish forged origin wording from orphan and missing cases',()=>{
  const report=reviewCatalogue(catalogue,[
    {image:'coat-hero',label:'实拍',origin:'photograph'},
    {image:'orphan',label:'未对应资料',origin:'render'},
  ],files());
  const result=disclosureInventory(report);
  assert.equal(result.count.inconsistent,1);
  assert.deepEqual(result.unmatched,['orphan']);
  assert.deepEqual(report.ready,['scarf']);
  assert.equal(result.blocked[0].image,'coat-hero');
  assert.equal(nextActions(report)[0].task,'review display notices');
  assert.throws(()=>reviewCatalogue(catalogue,[notices[0],notices[0]],files()),/duplicate notice/);
});

test('an exact per-channel threshold and allowed miss count have independent meanings',()=>{
  const base=structuredClone(catalogue);
  const spec=base.variants[0].areas[0];
  spec.maxDelta=174;
  const inputs=[packet(original),packet(faded),packet(detail)];
  assert.equal(comparisonCard(reviewCatalogue(base,notices,inputs),'coat','coat-hero','body').area.outcome,'match');
  spec.maxDelta=173;
  spec.maxMisses=9;
  const passing=comparisonCard(reviewCatalogue(base,notices,inputs),'coat','coat-hero','body').area;
  assert.equal(passing.misses,9);
  assert.equal(passing.outcome,'match');
  spec.maxMisses=8;
  assert.equal(comparisonCard(reviewCatalogue(base,notices,inputs),'coat','coat-hero','body').area.outcome,'mismatch');
});

test('audit comparison identifies the image and area whose independent decision changed',()=>{
  const ready=source();
  const damaged=reviewCatalogue(catalogue,notices,[packet(original),packet(faded),packet(detail),packet(scarf),packet(scarfProof)]);
  const delta=compareReports(ready,damaged);
  assert.equal(delta.changes.length,1);
  assert.equal(delta.changes[0].id,'coat');
  assert.equal(delta.changes[0].current,'hold');
  assert.equal(delta.changes[0].images[0].areas[0].id,'body');
  assert.equal(delta.changes[0].images[0].oldDisclosure,'present');
  assert.notEqual(delta.changes[0].images[0].oldChecksum,delta.changes[0].images[0].newChecksum);
  assert.deepEqual(verifySameEvidence(ready,ready),{equal:true,sameDecision:true,left:ready.source,right:ready.source});
  assert.equal(verifySameEvidence(ready,damaged).sameDecision,false);
  assert.throws(()=>compareReports(ready,{...damaged,collection:'other'}),/different collections/);
});

test('review and release can be reconstructed but changed facts cannot inherit their seal',()=>{
  const cleared=source();
  const release=issueRelease(cleared,['scarf','coat']);
  assert.deepEqual(release.entries.map(row=>row.product),['coat','scarf']);
  assert.equal(verifyRelease(cleared,release).ok,true);
  assert.equal(verifyRelease(reviewCatalogue(catalogue,notices,[]),{...release,entries:[]}).ok,false);
  assert.equal(verifyRelease(cleared,{...release,collection:'different'}).difference,'release.collection');
  assert.throws(()=>issueRelease(cleared,['coat','coat']),/once/);
  assert.throws(()=>issueRelease(reviewCatalogue(catalogue,[],files()),['coat']),/unresolved/);
  assert.equal(verifyReview(cleared,JSON.parse(JSON.stringify(cleared))).ok,true);
  const changed=structuredClone(cleared);
  changed.products[1].title='另一产品';
  assert.equal(verifyReview(cleared,changed).difference,'review.products[1].title');
});

test('the same verified product may qualify for one channel and fail another',()=>{
  const report=source();
  const display={outlet:'catalogue',permitsRender:true,needsDetail:false,heroLimit:1,products:[]};
  const allowed=arrangeShelf(report,display);
  assert.ok(allowed.decisions.every(row=>row.listed));
  const restricted=arrangeShelf(report,{...display,permitsRender:false});
  assert.equal(restricted.decisions[0].listed,false);
  assert.deepEqual(restricted.decisions[0].gaps,['no qualifying hero for this channel']);
  assert.equal(restricted.decisions[1].listed,true);
  assert.notEqual(allowed.selection,restricted.selection);
  const needing=arrangeShelf(report,{...display,needsDetail:true});
  assert.equal(needing.decisions[1].gaps[0],'channel requires a detail photograph');
  assert.throws(()=>arrangeShelf(report,{...display,products:['missing']}),/unknown product/);
});

test('patch and point evidence agree with independent image samples',()=>{
  const red=packet(faded);
  const result=patchPreview(packet(original),red,{x:9,y:5,width:6,height:6});
  assert.equal(result.reference,'coat-proof');
  assert.equal(result.candidate,'coat-hero');
  assert.deepEqual([...result.difference.pixels.subarray((1*6+1)*3,(1*6+2)*3)],[174,3,31]);
  const read=sampleImage(red,[{x:9,y:5},{x:10,y:6}]);
  assert.deepEqual(read.samples.map(x=>x.colour),[[66,77,98],[240,80,67]]);
  assert.throws(()=>patchPreview(red,packet(scarf),{x:0,y:0,width:1,height:1}),/one product revision/);
  assert.throws(()=>sampleImage(red,[]),/sample count/);
});
