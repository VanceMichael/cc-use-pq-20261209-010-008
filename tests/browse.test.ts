import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalogue, files, hero, original, packet, scarf } from '../examples/stock.js';
import { checksum } from '../src/media/bytes.js';
import { alignBrowse, coverageOf, decodeBrowse, encodeBrowse, makeBrowse } from '../src/media/browse.js';
import { collect, openCollection } from '../src/media/collection.js';
import { decodeImage } from '../src/media/image.js';
import { colourAt, downscale } from '../src/media/raster.js';
import { screenBrowsing } from '../src/review/triage.js';
import { verifyTriage } from '../src/review/triage-proof.js';

const imageWires=()=>files();
const heroWire=()=>packet(hero);
const proofWire=()=>packet(original);

test('downscale averages each factor block and rounds to nearest integer',()=>{
  const image=decodeImage(packet({...hero,width:4,height:4,rectangles:[]}));
  image.raster.pixels.fill(0);
  image.raster.pixels[0]=10; image.raster.pixels[1]=20; image.raster.pixels[2]=30;
  image.raster.pixels[3]=20; image.raster.pixels[4]=30; image.raster.pixels[5]=40;
  const small=downscale(image.raster,2);
  assert.equal(small.width,2);
  assert.equal(small.height,2);
  assert.deepEqual([...small.pixels.subarray(0,3)],[8,13,18]);
});

test('a browse packet records its source identity, factor and explicit viewable range',()=>{
  const browse=makeBrowse(heroWire(),4);
  assert.equal(browse.id,'coat-hero-view');
  assert.equal(browse.source,'coat-hero');
  assert.equal(browse.product,'coat');
  assert.deepEqual(browse.view,{x:0,y:0,width:20,height:17});
  assert.equal(browse.width,5);
  assert.equal(browse.height,5);
  const wire=encodeBrowse(browse);
  const decoded=decodeBrowse(wire);
  assert.equal(decoded.fingerprint,checksum(wire.subarray(0,-32)));
  assert.deepEqual(decoded.raster.pixels,browse.raster.pixels);
  assert.deepEqual(coverageOf(browse.view,4),browse.view);
});

test('a partial browse keeps an explicit scope instead of claiming the whole image',()=>{
  const browse=makeBrowse(heroWire(),4,{x:5,y:5,width:8,height:8},'coat-crop');
  assert.equal(browse.width,2);
  assert.equal(browse.height,2);
  assert.deepEqual(browse.view,{x:5,y:5,width:8,height:8});
  const decoded=decodeBrowse(encodeBrowse(browse));
  assert.deepEqual(decoded.view,browse.view);
  assert.equal(decoded.id,'coat-crop');
});

test('damaged browse bytes fail their own checksum and never decode',()=>{
  const wire=encodeBrowse(makeBrowse(heroWire(),4));
  const broken=Buffer.from(wire);
  broken[20]^=7;
  assert.throws(()=>decodeBrowse(broken),/checksum differs/);
  assert.throws(()=>decodeBrowse(wire.subarray(0,-1)),/checksum differs/);
});

test('a view beyond the 256 pixel bound is rejected and cannot overstate coverage',()=>{
  const browse=makeBrowse(heroWire(),4);
  const dishonest={...browse,view:{x:1,y:0,width:256,height:20},width:64,height:5,
    raster:{width:64,height:5,pixels:Buffer.alloc(64*5*3)}};
  assert.throws(()=>encodeBrowse(dishonest),/image bound/);
  const mismatched={...browse,width:8,height:8,
    raster:{width:8,height:8,pixels:Buffer.alloc(8*8*3)}};
  assert.throws(()=>encodeBrowse(mismatched),/overstate or understate/);
});

test('alignment distinguishes a matching thumbnail from a stale or overclaimed one',()=>{
  const good=makeBrowse(heroWire(),4);
  const wires=new Map(imageWires().map(bytes=>{
    const item=decodeImage(bytes);
    return [item.id,bytes] as const;
  }));
  assert.equal(alignBrowse(decodeBrowse(encodeBrowse(good)),wires).state,'aligned');
  const stale={...good,raster:{...good.raster,pixels:Buffer.from(good.raster.pixels)}};
  stale.raster.pixels[0]^=255;
  assert.equal(alignBrowse(decodeBrowse(encodeBrowse(stale)),wires).state,'stale');
  const over={...good,id:'coat-over',view:{x:0,y:0,width:30,height:30},width:8,height:8,
    raster:{width:8,height:8,pixels:Buffer.alloc(8*8*3)}};
  assert.equal(alignBrowse(decodeBrowse(encodeBrowse(over)),wires).state,'overclaimed');
  const orphan={...good,id:'coat-orphan',source:'missing-image'};
  assert.equal(alignBrowse(decodeBrowse(encodeBrowse(orphan)),wires).state,'unsourced');
});

test('the archive stores browse packets in a separate section and keeps full-size bytes intact',()=>{
  const browse=encodeBrowse(makeBrowse(heroWire(),4));
  const wire=collect(catalogue,[],[...imageWires(),browse]);
  const opened=openCollection(wire);
  assert.equal(opened.version,2);
  assert.equal(opened.browsePackets.length,1);
  assert.equal(opened.packets.length,5);
  assert.deepEqual(decodeBrowse(opened.browsePackets[0]).raster.pixels,
    decodeBrowse(browse).raster.pixels);
});

test('an image-only archive stays on the v1 layout with an empty browse section',()=>{
  const wire=collect(catalogue,[],imageWires());
  const opened=openCollection(wire);
  assert.equal(opened.version,1);
  assert.deepEqual(opened.browsePackets,[]);
});

test('screening admits aligned full views onto the shortlist but never marks a product formally ready',()=>{
  const browses=[encodeBrowse(makeBrowse(heroWire(),4)),
    encodeBrowse(makeBrowse(packet(scarf),4))];
  const triage=screenBrowsing(catalogue,browses,imageWires());
  assert.deepEqual(triage.shortlist,['coat','scarf']);
  assert.ok(triage.products.every(product=>product.result==='screened'));
  assert.ok(triage.products.every(product=>!('ready' in product)));
  assert.equal(verifyTriage(catalogue,browses,imageWires(),JSON.parse(JSON.stringify(triage))).ok,true);
});

test('partial coverage is recorded as a note and still allows manual preview',()=>{
  const full=encodeBrowse(makeBrowse(heroWire(),4));
  const crop=encodeBrowse(makeBrowse(heroWire(),4,{x:5,y:5,width:8,height:8},'coat-crop'));
  const scarfView=encodeBrowse(makeBrowse(packet(scarf),4));
  const triage=screenBrowsing(catalogue,[full,crop,scarfView],imageWires());
  const coat=triage.products.find(product=>product.id==='coat');
  const partial=coat?.findings.find(finding=>finding.id==='coat-crop');
  assert.equal(partial?.fullView,false);
  assert.match(partial?.notes[0] ?? '',/part of the image/);
  assert.deepEqual(partial?.blocking,[]);
  assert.equal(coat?.result,'screened');
});

test('stale, overclaimed and unsourced thumbnails hold the product off the shortlist',()=>{
  const staleBrowse=encodeBrowse({...makeBrowse(packet(scarf),4),
    id:'coat-stale',product:'coat',revision:'sample-b',source:'coat-hero'});
  const over=encodeBrowse({...makeBrowse(heroWire(),4),id:'coat-over',
    view:{x:0,y:0,width:30,height:30},width:8,height:8,
    raster:{width:8,height:8,pixels:Buffer.alloc(8*8*3)}});
  const triage=screenBrowsing(catalogue,[staleBrowse,over],imageWires());
  assert.deepEqual(triage.shortlist,[]);
  const coat=triage.products.find(product=>product.id==='coat');
  assert.equal(coat?.result,'held');
  assert.ok(coat?.reasons.some(message=>message.includes('stale')));
  assert.ok(coat?.reasons.some(message=>message.includes('overclaimed')));
});

test('browse packets without a full-size source cannot enter the shortlist',()=>{
  const browse=encodeBrowse(makeBrowse(heroWire(),4));
  const triage=screenBrowsing(catalogue,[browse],[]);
  assert.deepEqual(triage.shortlist,[]);
  const finding=triage.products.find(product=>product.id==='coat')?.findings[0];
  assert.equal(finding?.alignment,'unsourced');
  assert.ok(finding?.blocking[0].includes('cannot be admitted'));
});

test('damaged browse packets are listed and do not upgrade low-detail findings',()=>{
  const good=encodeBrowse(makeBrowse(packet(scarf),4));
  const broken=Buffer.from(encodeBrowse(makeBrowse(heroWire(),4)));
  broken[12]^=3;
  const triage=screenBrowsing(catalogue,[good,broken],imageWires());
  assert.equal(triage.damaged.length,1);
  assert.match(triage.damaged[0],/^bytes:/);
  assert.deepEqual(triage.shortlist,['scarf']);
});

test('a strong overall colour cast is detected at browse resolution and holds the product',()=>{
  const shifted=packet({...hero,background:'#C24D62'});
  const browse=encodeBrowse(makeBrowse(shifted,4));
  const triage=screenBrowsing(catalogue,[browse],[proofWire(),shifted,...imageWires().slice(2)]);
  const finding=triage.products.find(product=>product.id==='coat')?.findings[0];
  assert.equal(finding?.cast,'shifted');
  assert.ok((finding?.castPeak ?? 0)>triage.tolerance);
  assert.deepEqual(triage.shortlist,[]);
});

test('triage verification fails when the saved shortlist is tampered with',()=>{
  const browses=[encodeBrowse(makeBrowse(heroWire(),4)),encodeBrowse(makeBrowse(packet(scarf),4))];
  const triage=screenBrowsing(catalogue,browses,imageWires());
  const tampered=JSON.parse(JSON.stringify(triage));
  tampered.shortlist=['coat'];
  const verified=verifyTriage(catalogue,browses,imageWires(),tampered);
  assert.equal(verified.ok,false);
  assert.equal(verified.difference,'triage.shortlist');
});

test('a browse naming an unregistered product is rejected rather than silently orphaned',()=>{
  const browse=encodeBrowse({...makeBrowse(heroWire(),4),product:'unknown'});
  assert.throws(()=>screenBrowsing(catalogue,[browse],imageWires()),/unregistered product/);
});

test('two browse packets cannot share one identity',()=>{
  const first=encodeBrowse(makeBrowse(heroWire(),4));
  const second=encodeBrowse(makeBrowse(heroWire(),2,undefined,'coat-hero-view'));
  assert.throws(()=>screenBrowsing(catalogue,[first,second],imageWires()),/claim coat-hero-view/);
});

test('the colour shift hidden near a seam edge is invisible to the downscaled mean cast',()=>{
  const source=decodeImage(heroWire());
  const at=colourAt(source.raster,18,3);
  const browse=makeBrowse(heroWire(),4);
  const triage=screenBrowsing(catalogue,[encodeBrowse(browse)],imageWires());
  assert.equal(triage.products[0]?.findings[0]?.cast,'neutral');
  assert.ok(Array.isArray(at));
});
