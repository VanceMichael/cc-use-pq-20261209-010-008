import { timingSafeEqual } from 'node:crypto';
import { ByteParts, ByteRange, checkKey, checksum, checkNumber, EvidenceError } from './bytes.js';
import { crop, createRaster, dimensions, expandRuns, packRuns, pasteTile, tileBox, tileCount, type Raster } from './raster.js';

export const MAX_IMAGE_BYTES=384*1024;
const tag=Buffer.from('SWCH');
const proofBytes=32;
const framing=12;

export const origins=['photograph','render'] as const;
export type Origin=typeof origins[number];
export const purposes=['reference','detail','hero'] as const;
export type Purpose=typeof purposes[number];

export interface Image {
  id:string;
  product:string;
  revision:string;
  author:string;
  origin:Origin;
  purpose:Purpose;
  source:string;
  raster:Raster;
}

export interface FrozenImage extends Image {
  fingerprint:string;
}

function typeValue<T extends string>(values:readonly T[],value:unknown,label:string):T {
  if (!values.includes(value as T)) {
    throw new EvidenceError('input', `unsupported ${label}`);
  }
  return value as T;
}

function formatItem<T extends string>(values:readonly T[],key:number,label:string,offset:number):T {
  const value=values[key];
  if (!value) {
    throw new EvidenceError('format', `unsupported ${label}`,offset);
  }
  return value;
}

function writeMetadata(image:Image):Buffer {
  const data=new ByteParts(300);
  const frame=dimensions(image.raster.width,image.raster.height);
  data.short(frame.width);
  data.short(frame.height);
  data.byte(origins.indexOf(typeValue(origins,image.origin,'origin')));
  data.byte(purposes.indexOf(typeValue(purposes,image.purpose,'purpose')));
  for (const [label,value] of [['image',image.id],['product',image.product],['revision',image.revision],['author',image.author]]) {
    data.string(checkKey(value,label),label,40);
  }
  if (image.source) {
    data.string(checkKey(image.source,'reference image'), 'reference image',40);
  } else {
    data.byte(0);
  }
  return data.join();
}

function readMetadata(data:ByteRange): Omit<Image,'raster'> & {width:number;height:number} {
  const frame=dimensions(data.short(),data.short());
  const origin=formatItem(origins,data.number(),'origin',data.offset-1);
  const purpose=formatItem(purposes,data.number(),'purpose',data.offset-1);
  const id=checkKey(data.string('image',40),'image');
  const product=checkKey(data.string('product',40),'product');
  const revision=checkKey(data.string('revision',40),'revision');
  const author=checkKey(data.string('author',40),'author');
  const size=data.number();
  if (size>40) {
    throw new EvidenceError('format','reference name exceeds byte budget',data.offset-1);
  }
  const source=size ? checkKey(data.take(size).toString('latin1'),'reference image') : '';
  data.complete();
  return { ...frame,id,product,revision,author,source,origin,purpose };
}

function makeTiles(raster:Raster) {
  const count=tileCount(raster);
  const data=new ByteParts(MAX_IMAGE_BYTES);
  for (let index=0; index<count; index+=1) {
    const rasterBytes=crop(raster,tileBox(raster,index)).pixels;
    const encoded=packRuns(rasterBytes);
    const plain=encoded.length>=rasterBytes.length;
    const body=plain ? rasterBytes : encoded;
    data.short(index);
    data.byte(plain ? 0 : 1);
    data.short(body.length);
    data.add(body);
  }
  return data.join();
}

export function encodeImage(image:Image):Buffer {
  const metadata=writeMetadata(image);
  const raster=createRaster(image.raster.width,image.raster.height,image.raster.pixels);
  const records=makeTiles(raster);
  const envelope=new ByteParts(MAX_IMAGE_BYTES-proofBytes);
  envelope.add(tag);
  envelope.byte(1);
  envelope.byte(0);
  envelope.short(metadata.length);
  envelope.word(records.length);
  envelope.add(metadata);
  envelope.add(records);
  const wire=envelope.join();
  return Buffer.concat([wire,Buffer.from(checksum(wire),'hex')]);
}

function materialize(data:ByteRange,raster:Raster) {
  const seen=new Set<number>();
  const count=tileCount(raster);
  while (data.available) {
    const start=data.offset;
    const index=data.short();
    if (index>=count || seen.has(index)) {
      throw new EvidenceError('format','tile index is outside the image or repeated',start);
    }
    const mode=data.number();
    const length=data.short();
    const {width,height}=tileBox(raster,index);
    const pixels=width*height;
    if (!length || length>pixels*4 || mode>1) {
      throw new EvidenceError('format','tile mode or length is invalid',start);
    }
    const payload=data.enclosed(length);
    const rgb=mode===0 ? payload.take(pixels*3) : expandRuns(payload,pixels);
    payload.complete();
    pasteTile(raster,index,rgb);
    seen.add(index);
  }
  if (seen.size!==count) {
    throw new EvidenceError('format','at least one tile is missing');
  }
}

export function decodeImage(wire:Buffer):FrozenImage {
  if (wire.length>MAX_IMAGE_BYTES) {
    throw new EvidenceError('capacity','image exceeds the byte budget');
  }
  const data=new ByteRange(wire);
  if (!data.take(4).equals(tag)) {
    throw new EvidenceError('format','bad image magic',0);
  }
  if (data.number()!==1 || data.number()!==0) {
    throw new EvidenceError('format','unsupported image version or flags',4);
  }
  const metadata=data.short();
  const records=data.word();
  if (metadata<15 || metadata>300 || metadata+records+proofBytes!==data.available) {
    throw new EvidenceError('format','inconsistent image section lengths',6);
  }
  const expected=checksum(wire.subarray(0,-proofBytes));
  if (!timingSafeEqual(wire.subarray(-proofBytes),Buffer.from(expected,'hex'))) {
    throw new EvidenceError('format','image checksum differs',wire.length-proofBytes);
  }
  const {width,height,...image}=readMetadata(data.enclosed(metadata));
  const raster=createRaster(width,height);
  materialize(data.enclosed(records),raster);
  data.take(proofBytes);
  data.complete();
  return { ...image,raster,fingerprint:expected };
}

export function sectionLengths(bytes: Buffer) {
  const image=decodeImage(bytes);
  return { id:image.id,header:framing,metadata:bytes.readUInt16BE(6),tiles:bytes.readUInt32BE(8),
    digest:proofBytes,width:image.raster.width,height:image.raster.height };
}
