import { timingSafeEqual } from 'node:crypto';
import { ByteParts, ByteRange, checkKey, checkNumber, checksum, EvidenceError } from './bytes.js';
import { decodeImage } from './image.js';
import { bounds, createRaster, crop, dimensions, downscale, MAX_SIDE, type Box, type Raster } from './raster.js';

export const MAX_BROWSE_BYTES=64*1024;
const tag=Buffer.from('SWBR');
const proofBytes=32;

export interface Browse {
  id:string;
  product:string;
  revision:string;
  source:string;
  factor:number;
  view:Box;
  width:number;
  height:number;
  raster:Raster;
}

export interface FrozenBrowse extends Browse {
  fingerprint:string;
}

function viewBox(frame:Pick<Raster,'width'|'height'>,value:Box):Box {
  const requested={
    x:checkNumber(value.x,'view x',0,frame.width-1),
    y:checkNumber(value.y,'view y',0,frame.height-1),
    width:checkNumber(value.width,'view width',1,frame.width),
    height:checkNumber(value.height,'view height',1,frame.height),
  };
  return bounds(frame,requested);
}

export function coverageOf(view:Box,factor:number):Box {
  return {x:view.x,y:view.y,
    width:Math.min(view.width,Math.ceil(view.width/factor)*factor),
    height:Math.min(view.height,Math.ceil(view.height/factor)*factor)};
}

function frameFor(view:Box,factor:number):{width:number;height:number} {
  return {width:Math.ceil(view.width/factor),height:Math.ceil(view.height/factor)};
}

function checkView(value:Box):Box {
  const view={
    x:checkNumber(value.x,'view x',0,255),
    y:checkNumber(value.y,'view y',0,255),
    width:checkNumber(value.width,'view width',1,256),
    height:checkNumber(value.height,'view height',1,256),
  };
  if (view.x+view.width>MAX_SIDE || view.y+view.height>MAX_SIDE) {
    throw new EvidenceError('input','browse view extends beyond the 256 pixel image bound');
  }
  return view;
}

export function makeBrowse(wire:Buffer,factor:number,requested?:Box,browseId?:string):Browse {
  const source=decodeImage(wire);
  checkNumber(factor,'downscale factor',2,16);
  const view=viewBox(source.raster,requested ?? {x:0,y:0,width:source.raster.width,height:source.raster.height});
  const raster=downscale(crop(source.raster,view),factor);
  return {id:browseId ?? `${source.id}-view`,product:source.product,revision:source.revision,
    source:source.id,factor,view,width:raster.width,height:raster.height,raster};
}

export function encodeBrowse(browse:Browse):Buffer {
  dimensions(browse.width,browse.height);
  checkNumber(browse.factor,'downscale factor',2,16);
  const view=checkView(browse.view);
  const frame=frameFor(view,browse.factor);
  if (frame.width!==browse.width || frame.height!==browse.height) {
    throw new EvidenceError('input','browse dimensions overstate or understate its declared view');
  }
  if (browse.raster.width!==browse.width || browse.raster.height!==browse.height ||
      browse.raster.pixels.length!==browse.width*browse.height*3) {
    throw new EvidenceError('input','browse raster does not match its declared dimensions');
  }
  const data=new ByteParts(MAX_BROWSE_BYTES-proofBytes);
  data.add(tag);
  data.byte(1);
  data.byte(0);
  for (const [label,value] of [['browse',browse.id],['product',browse.product],
      ['revision',browse.revision],['source',browse.source]]) {
    data.string(checkKey(value,label),label,40);
  }
  data.byte(browse.factor);
  data.short(browse.view.x);
  data.short(browse.view.y);
  data.short(browse.view.width);
  data.short(browse.view.height);
  data.short(browse.width);
  data.short(browse.height);
  data.add(browse.raster.pixels);
  const framed=data.join();
  return Buffer.concat([framed,Buffer.from(checksum(framed),'hex')]);
}

export function decodeBrowse(wire:Buffer):FrozenBrowse {
  if (wire.length>MAX_BROWSE_BYTES) {
    throw new EvidenceError('capacity','browse packet exceeds the byte budget');
  }
  const data=new ByteRange(wire);
  if (!data.take(4).equals(tag)) {
    throw new EvidenceError('format','bad browse magic',0);
  }
  if (data.number()!==1 || data.number()!==0) {
    throw new EvidenceError('format','unsupported browse version or flags',4);
  }
  const expected=checksum(wire.subarray(0,-proofBytes));
  if (!timingSafeEqual(wire.subarray(-proofBytes),Buffer.from(expected,'hex'))) {
    throw new EvidenceError('format','browse checksum differs',wire.length-proofBytes);
  }
  const id=checkKey(data.string('browse',40),'browse');
  const product=checkKey(data.string('product',40),'product');
  const revision=checkKey(data.string('revision',40),'revision');
  const source=checkKey(data.string('source',40),'source');
  const factor=checkNumber(data.number(),'downscale factor',2,16);
  const view=checkView({x:data.short(),y:data.short(),width:data.short(),height:data.short()});
  const width=checkNumber(data.short(),'browse width',1,256);
  const height=checkNumber(data.short(),'browse height',1,256);
  const frame=frameFor(view,factor);
  if (frame.width!==width || frame.height!==height) {
    throw new EvidenceError('format','browse coverage does not match its raster dimensions');
  }
  const pixels=data.take(width*height*3);
  data.take(proofBytes);
  data.complete();
  const raster=createRaster(width,height,pixels);
  return {id,product,revision,source,factor,view,width,height,raster,fingerprint:expected};
}

/** Re-derive the low-resolution view from a full-size packet and compare it with the stored browse. */
export function alignBrowse(browse:FrozenBrowse,wires:Map<string,Buffer>):{state:'aligned'|'stale'|'unsourced'|'overclaimed';recomputed:Raster|null} {
  const wire=wires.get(browse.source);
  if (!wire) {
    return {state:'unsourced',recomputed:null};
  }
  const source=decodeImage(wire);
  if (browse.view.x+browse.view.width>source.raster.width ||
      browse.view.y+browse.view.height>source.raster.height) {
    return {state:'overclaimed',recomputed:null};
  }
  const recomputed=downscale(crop(source.raster,browse.view),browse.factor);
  return {state:recomputed.pixels.equals(browse.raster.pixels)?'aligned':'stale',recomputed};
}
