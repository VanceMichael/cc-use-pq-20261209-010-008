import { timingSafeEqual } from 'node:crypto';
import { ByteParts, ByteRange, checkNumber, checksum, decodeText, EvidenceError } from './bytes.js';
import { decodeBrowse, MAX_BROWSE_BYTES } from './browse.js';
import { decodeImage, MAX_IMAGE_BYTES } from './image.js';

export const MAX_ARCHIVE_BYTES=24*1024*1024;
export const MAX_FORM_BYTES=512*1024;
const magic=Buffer.from('SWPK');
const overhead=32;
interface PutImage {
  digest:string;
  bytes:Buffer;
}

interface ArchiveMember {
  images:PutImage[];
  browses:PutImage[];
}

function json(value:unknown,label:string):Buffer {
  const text=Buffer.from(JSON.stringify(value));
  checkNumber(text.length,label+' bytes',1,MAX_FORM_BYTES);
  return text;
}

function uniqueMembers(packets:Buffer[]):PutImage[] {
  const members:PutImage[]=[];
  const seen=new Set<string>();
  for (const bytes of packets) {
    const digest=checksum(bytes);
    if (!seen.has(digest)) {
      members.push({digest,bytes});
      seen.add(digest);
    }
  }
  return members.sort((a,b)=>a.digest.localeCompare(b.digest));
}

function originalPackets(packets:Buffer[]):PutImage[] {
  const images=uniqueMembers(packets);
  for (const member of images) {
    decodeImage(member.bytes);
  }
  return images;
}

function browseMembers(packets:Buffer[]):PutImage[] {
  const browses=uniqueMembers(packets);
  for (const member of browses) {
    decodeBrowse(member.bytes);
  }
  return browses;
}

function splitInputs(inputs:Buffer[]):ArchiveMember {
  const imageFiles:Buffer[]=[];
  const browseFiles:Buffer[]=[];
  for (const bytes of inputs) {
    if (bytes.subarray(0,4).equals(Buffer.from('SWBR'))) {
      browseFiles.push(bytes);
    } else {
      imageFiles.push(bytes);
    }
  }
  return {images:originalPackets(imageFiles),browses:browseMembers(browseFiles)};
}

export function collect(catalogue:unknown,notices:unknown,inputs:Buffer[]):Buffer {
  checkNumber(inputs.length,'archive file count',0,192);
  const config=json(catalogue,'catalogue');
  const labels=json(notices,'notices');
  const {images,browses}=splitInputs(inputs);
  const out=new ByteParts(MAX_ARCHIVE_BYTES-overhead);
  out.add(magic);
  out.byte(browses.length?2:1);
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
  if (browses.length) {
    out.short(browses.length);
    for (const file of browses) {
      out.word(file.bytes.length);
      out.add(Buffer.from(file.digest,'hex'));
      out.add(file.bytes);
    }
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

function readMembers(body:ByteRange,count:number,limit:number,label:string):Buffer[] {
  const packets:Buffer[]=[];
  const seen=new Set<string>();
  for (let index=0;index<count;index+=1) {
    const size=checkNumber(body.word(),`${label} file length`,1,limit);
    const digest=body.take(32).toString('hex');
    const data=body.take(size);
    if (checksum(data)!==digest) {
      throw new EvidenceError('format',`${label} member checksum differs`,body.offset-size);
    }
    if (seen.has(digest)) {
      throw new EvidenceError('conflict',`archive repeats the same ${label} member`);
    }
    seen.add(digest);
    packets.push(data);
  }
  return packets;
}

export function openCollection(wire:Buffer) {
  if (wire.length>MAX_ARCHIVE_BYTES) {
    throw new EvidenceError('capacity','archive file exceeds read budget');
  }
  const header=new ByteRange(wire);
  if (!header.take(4).equals(magic)) {
    throw new EvidenceError('format','unrecognized archive',0);
  }
  const version=header.number();
  const flags=header.number();
  if (flags!==0 || (version!==1 && version!==2)) {
    throw new EvidenceError('format','archive flags or version are unsupported',4);
  }
  const count=checkNumber(header.short(),'archive image count',0,192);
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
  const packets=readMembers(body,count,MAX_IMAGE_BYTES,'image');
  let browsePackets:Buffer[]=[];
  if (version===2) {
    if (!body.available) {
      throw new EvidenceError('format','archive v2 is missing its browse section');
    }
    const browseCount=checkNumber(body.short(),'archive browse count',1,192);
    browsePackets=readMembers(body,browseCount,MAX_BROWSE_BYTES,'browse');
  }
  body.complete();
  return { catalogue,notices,packets,browsePackets,signature,version };
}

export function archiveIndex(data:Buffer) {
  const archive=openCollection(data);
  const images=archive.packets.map(bytes=>{
    const item=decodeImage(bytes);
    return {id:item.id,product:item.product,revision:item.revision,author:item.author,origin:item.origin,
      purpose:item.purpose,checksum:item.fingerprint,bytes:bytes.length};
  });
  const browses=archive.browsePackets.map(bytes=>{
    const item=decodeBrowse(bytes);
    return {id:item.id,product:item.product,revision:item.revision,source:item.source,
      factor:item.factor,view:item.view,checksum:item.fingerprint,bytes:bytes.length};
  });
  return { signature:archive.signature, version:archive.version, images, browses };
}
