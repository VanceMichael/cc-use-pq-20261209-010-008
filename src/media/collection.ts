import { timingSafeEqual } from 'node:crypto';
import { ByteParts, ByteRange, checkNumber, checksum, decodeText, EvidenceError } from './bytes.js';
import { decodeImage, MAX_IMAGE_BYTES } from './image.js';

export const MAX_ARCHIVE_BYTES=24*1024*1024;
export const MAX_FORM_BYTES=512*1024;
const magic=Buffer.from('SWPK');
const overhead=32;

interface PutImage {
  digest:string;
  bytes:Buffer;
}

function json(value:unknown,label:string):Buffer {
  const text=Buffer.from(JSON.stringify(value));
  checkNumber(text.length,label+' bytes',1,MAX_FORM_BYTES);
  return text;
}

function originalPackets(packets:Buffer[]):PutImage[] {
  const images:PutImage[]=[];
  const seen=new Set<string>();
  for (const bytes of packets) {
    const digest=checksum(bytes);
    if (!seen.has(digest)) {
      decodeImage(bytes);
      images.push({digest,bytes});
      seen.add(digest);
    }
  }
  return images.sort((a,b)=>a.digest.localeCompare(b.digest));
}

export function collect(catalogue:unknown,notices:unknown,inputs:Buffer[]):Buffer {
  checkNumber(inputs.length,'archive file count',0,96);
  const config=json(catalogue,'catalogue');
  const labels=json(notices,'notices');
  const images=originalPackets(inputs);
  const out=new ByteParts(MAX_ARCHIVE_BYTES-overhead);
  out.add(magic);
  out.byte(1);
  out.byte(0);
  out.short(images.length);
  out.word(config.length);
  out.word(labels.length);
  out.add(config);
  out.add(labels);
  for (const file of images) {
    out.word(file.bytes.length);
    out.add(Buffer.from(file.digest,'hex'));
    out.add(file.bytes);
  }
  const framed=out.join();
  return Buffer.concat([framed,Buffer.from(checksum(framed),'hex')]);
}

function document(input:ByteRange,size:number,label:string):unknown {
  const source=decodeText(input.take(size),label);
  try {
    return JSON.parse(source);
  } catch {
    throw new EvidenceError('format', `${label} contains invalid JSON`);
  }
}

export function openCollection(wire:Buffer) {
  if (wire.length>MAX_ARCHIVE_BYTES) {
    throw new EvidenceError('capacity','archive file exceeds read budget');
  }
  const header=new ByteRange(wire);
  if (!header.take(4).equals(magic)) {
    throw new EvidenceError('format','unrecognized archive',0);
  }
  if (header.number()!==1 || header.number()!==0) {
    throw new EvidenceError('format','archive flags or version are unsupported',4);
  }
  const count=checkNumber(header.short(),'archive image count',0,96);
  const dataLength=checkNumber(header.word(),'catalogue length',1,MAX_FORM_BYTES);
  const labelLength=checkNumber(header.word(),'notice length',1,MAX_FORM_BYTES);
  const physical=wire.subarray(0,-overhead);
  const signature=checksum(physical);
  const body=header.enclosed(header.available-overhead);
  if (!timingSafeEqual(Buffer.from(signature,'hex'),header.take(overhead))) {
    throw new EvidenceError('format','archive checksum differs',header.offset-overhead);
  }
  const catalogue=document(body,dataLength,'archive catalogue');
  const notices=document(body,labelLength,'archive notices');
  const packets:Buffer[]=[];
  const seen=new Set<string>();
  for (let index=0;index<count;index+=1) {
    const size=checkNumber(body.word(),'image file length',1,MAX_IMAGE_BYTES);
    const digest=body.take(32).toString('hex');
    const data=body.take(size);
    if (checksum(data)!==digest) {
      throw new EvidenceError('format','archive member checksum differs',body.offset-size);
    }
    if (seen.has(digest)) {
      throw new EvidenceError('conflict','archive repeats same image member');
    }
    seen.add(digest);
    packets.push(data);
  }
  body.complete();
  return { catalogue,notices,packets,signature };
}

export function archiveIndex(data:Buffer) {
  const archive=openCollection(data);
  const images=archive.packets.map(bytes=>{
    const item=decodeImage(bytes);
    return {id:item.id,product:item.product,revision:item.revision,author:item.author,origin:item.origin,
      purpose:item.purpose,checksum:item.fingerprint,bytes:bytes.length};
  });
  return { signature:archive.signature, images };
}
