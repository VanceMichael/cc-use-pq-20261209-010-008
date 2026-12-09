import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalogue, files, hero, notices, original, packet } from '../examples/stock.js';
import { ByteParts, ByteRange, checksum, EvidenceError } from '../src/media/bytes.js';
import { archiveIndex, collect, MAX_ARCHIVE_BYTES, openCollection } from '../src/media/collection.js';
import { drawFixture, readPpm, writePpm } from '../src/media/editor.js';
import { decodeImage, encodeImage, MAX_IMAGE_BYTES, sectionLengths } from '../src/media/image.js';
import { colourAt, createRaster, crop, expandRuns, packRuns, tileBox, tileCount } from '../src/media/raster.js';

function repair(data:Buffer):Buffer {
  const body=data.subarray(0,-32);
  return Buffer.concat([body,Buffer.from(checksum(body),'hex')]);
}

function edit(wire:Buffer,index:number,value:number):Buffer {
  const after=Buffer.from(wire);
  after[index]=value;
  return repair(after);
}

test('file metadata and raster survive independent encode and decode',()=>{
  const source=drawFixture(original);
  const wire=encodeImage(source);
  const {fingerprint,...decoded}=decodeImage(wire);
  assert.equal(fingerprint,wire.subarray(-32).toString('hex'));
  assert.deepEqual(decoded,source);
  assert.deepEqual(encodeImage(decoded),wire);
  assert.equal(decoded.raster.width,20);
  assert.equal(decoded.raster.height,17);
  assert.equal(tileCount(decoded.raster),4);
  assert.deepEqual(tileBox(decoded.raster,3),{x:16,y:16,width:4,height:1});
  assert.deepEqual(colourAt(decoded.raster,18,3),[81,52,13]);
  assert.deepEqual(colourAt(decoded.raster,17,14),[66,77,98]);
});

test('all proper prefixes and unexpected suffixes fail before the original verdict changes',()=>{
  const wire=packet(hero);
  for (let end=0;end<wire.length;end+=1) {
    assert.throws(()=>decodeImage(wire.subarray(0,end)),error=>error instanceof EvidenceError);
  }
  assert.throws(()=>decodeImage(Buffer.concat([wire,Buffer.of(0)])),/section lengths/);
  assert.throws(()=>decodeImage(Buffer.alloc(MAX_IMAGE_BYTES+1)),error=>
    error instanceof EvidenceError && error.fault==='capacity');
  assert.equal(decodeImage(wire).origin,'render');
});

test('bad outer magic, version, length, and integrity use distinct diagnostics',()=>{
  const wire=packet(hero);
  assert.throws(()=>decodeImage(edit(wire,0,0)),/magic/);
  assert.throws(()=>decodeImage(edit(wire,4,2)),/version/);
  assert.throws(()=>decodeImage(edit(wire,5,1)),/flags/);
  assert.throws(()=>decodeImage(edit(wire,6,250)),/section lengths/);
  const bad=Buffer.from(wire);
  bad[19]^=1;
  assert.throws(()=>decodeImage(bad),/checksum differs/);
  assert.equal(sectionLengths(wire).header,12);
  assert.equal(sectionLengths(wire).digest,32);
});

test('an internally invalid tile remains unusable even if the file checksum is internally consistent',()=>{
  const wire=packet(hero);
  const start=12+wire.readUInt16BE(6);
  const firstSize=wire.readUInt16BE(start+3);
  const second=start+5+firstSize;
  assert.equal(wire[start+2],1);
  assert.throws(()=>decodeImage(edit(wire,start+5,0)),/run exceeds/);
  assert.throws(()=>decodeImage(edit(wire,start+2,2)),/mode or length/);
  assert.throws(()=>decodeImage(edit(wire,second+1,0)),/tile index.*repeated/);
  const missing=Buffer.from(wire.subarray(0,second));
  missing.writeUInt32BE(second-start,8);
  const signed=Buffer.concat([missing,Buffer.from(checksum(missing),'hex')]);
  assert.throws(()=>decodeImage(signed),/tile is missing/);
  assert.equal(decodeImage(wire).raster.pixels.length,20*17*3);
});

test('run expansion is exact for the split at 255, truncated colour, and incompatible lengths',()=>{
  const rgb=Buffer.alloc(16*16*3);
  rgb.fill(Buffer.of(123,69,8));
  const bytes=packRuns(rgb);
  assert.deepEqual([...bytes],[255,123,69,8,1,123,69,8]);
  assert.deepEqual(expandRuns(new ByteRange(bytes),256),rgb);
  assert.throws(()=>expandRuns(new ByteRange(bytes.subarray(0,4)),256),/uncovered/);
  assert.throws(()=>expandRuns(new ByteRange(bytes.subarray(0,3)),256),/enclosing record/);
  assert.throws(()=>expandRuns(new ByteRange(bytes),255),/run exceeds/);
  assert.throws(()=>packRuns(Buffer.of(0)),/unsupported pixel count/);
});

test('nonsolid content uses raw tiles when runs would increase the file size',()=>{
  const source=drawFixture({...hero,width:16,height:16,rectangles:[]});
  source.raster.pixels.forEach((_,index,array)=>{array[index]=(index*37)%251});
  const wire=encodeImage(source);
  const start=12+wire.readUInt16BE(6);
  assert.equal(wire[start+2],0);
  assert.equal(wire.readUInt16BE(start+3),16*16*3);
  assert.deepEqual(decodeImage(wire).raster.pixels,source.raster.pixels);
  assert.throws(()=>decodeImage(edit(wire,start+3,4)),/tile mode or length|enclosing record/);
});

test('deterministic changes fail in the framing or digest without changing the source buffer',()=>{
  let state=9127;
  const wire=packet(original);
  const copy=Buffer.from(wire);
  for (let pass=0;pass<170;pass+=1) {
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    const candidate=Buffer.from(wire);
    candidate[state%candidate.length]^=1<<((state>>>12)&7);
    assert.throws(()=>decodeImage(candidate),error=>error instanceof EvidenceError);
  }
  assert.deepEqual(wire,copy);
  assert.equal(decodeImage(wire).purpose,'reference');
});

test('binary range offsets and bounded construction agree across mixed field sizes',()=>{
  const parts=new ByteParts(20);
  parts.byte(7);
  parts.short(260);
  parts.word(890_010);
  parts.string('色','sample',8);
  const range=new ByteRange(parts.join(),15);
  assert.equal(range.number(),7);
  const inner=range.enclosed(2);
  assert.equal(inner.short(),260);
  assert.equal(inner.offset,18);
  assert.throws(()=>inner.number(),error=>error instanceof EvidenceError && error.position===18);
  assert.equal(range.word(),890_010);
  assert.equal(range.string('sample',5),'色');
  range.complete();
  assert.throws(()=>parts.add(Buffer.alloc(15)),/byte budget/);
});

test('editable rectangles enforce image dimensions and preserve deterministic order on overlap',()=>{
  const sample=drawFixture({...hero,rectangles:[
    {box:{x:0,y:0,width:3,height:3},colour:'#FF0000'},
    {box:{x:2,y:2,width:2,height:2},colour:'#0000FF'},
  ]});
  assert.deepEqual(colourAt(sample.raster,1,1),[255,0,0]);
  assert.deepEqual(colourAt(sample.raster,2,2),[0,0,255]);
  assert.deepEqual(colourAt(crop(sample.raster,{x:1,y:1,width:3,height:3}),1,1),[0,0,255]);
  assert.throws(()=>drawFixture({...hero,origin:'guess'}),/unknown image origin/);
  assert.throws(()=>drawFixture({...hero,background:'blue'}),/RRGGBB/);
  assert.throws(()=>drawFixture({...hero,rectangles:[{box:{x:20,y:1,width:1,height:1},colour:'#123444'}]}),/x must/);
  assert.throws(()=>createRaster(2,3,Buffer.alloc(2)),/dimensions/);
});

test('preview round trip reproduces pixel size instead of counting header bytes as data',()=>{
  const source=drawFixture(hero).raster;
  const bytes=writePpm(source);
  assert.deepEqual(readPpm(bytes),source);
  assert.throws(()=>readPpm(bytes.subarray(0,-1)),/pixel data/);
  assert.throws(()=>readPpm(Buffer.from('P3\n1 1\n255\n111')),/canonical header/);
  assert.throws(()=>readPpm(Buffer.from('P6\n1 q\n255\n111')),/dimensions/);
  assert.deepEqual(readPpm(writePpm(createRaster(1,1,Buffer.of(10,13,255)))).pixels,Buffer.of(10,13,255));
});

test('archive preserves original bytes and folds exact copies out of its member table',()=>{
  const input=files();
  const wire=collect(catalogue,notices,[...input,input[1]]);
  const opened=openCollection(wire);
  assert.deepEqual(opened.catalogue,catalogue);
  assert.deepEqual(opened.notices,notices);
  assert.deepEqual(opened.packets.map(checksum).sort(),input.map(checksum).sort());
  assert.equal(archiveIndex(wire).images.length,5);
  assert.equal(archiveIndex(wire).signature,opened.signature);
  assert.deepEqual(collect(catalogue,notices,[...input].reverse()),wire);
  assert.equal(openCollection(collect(catalogue,notices,[])).packets.length,0);
  assert.throws(()=>openCollection(Buffer.alloc(MAX_ARCHIVE_BYTES+1)),/read budget/);
});

test('archive validates inner members even when a newly calculated outer digest would pass',()=>{
  const wire=collect(catalogue,notices,[packet(hero)]);
  const start=16+wire.readUInt32BE(8)+wire.readUInt32BE(12);
  const altered=Buffer.from(wire);
  altered[start+36]^=2;
  assert.throws(()=>openCollection(repair(altered)),/member checksum differs/);
  const huge=Buffer.from(wire);
  huge.writeUInt32BE(MAX_IMAGE_BYTES+1,start);
  assert.throws(()=>openCollection(repair(huge)),/image file length/);
  assert.throws(()=>openCollection(wire.subarray(0,-1)),/archive checksum/);
  assert.throws(()=>collect(catalogue,notices,[packet(hero).subarray(0,-1)]),/lengths/);
});

test('arbitrary legal tile row order leaves decoded coordinates unchanged',()=>{
  const wire=packet(hero);
  const meta=12+wire.readUInt16BE(6);
  const end=wire.length-32;
  const tiles:Buffer[]=[];
  for (let cursor=meta;cursor<end;) {
    const length=wire.readUInt16BE(cursor+3)+5;
    tiles.push(wire.subarray(cursor,cursor+length));
    cursor+=length;
  }
  const rearranged=Buffer.concat([wire.subarray(0,meta),...tiles.reverse(),wire.subarray(end)]);
  const changed=decodeImage(repair(rearranged));
  assert.deepEqual(changed.raster,decodeImage(wire).raster);
  assert.notEqual(changed.fingerprint,decodeImage(wire).fingerprint);
  assert.deepEqual(encodeImage(changed),wire);
});
