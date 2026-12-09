import { ByteParts, ByteRange, checkNumber, EvidenceError } from './bytes.js';

export type RGB = readonly [number,number,number];
export const TILE_SIDE = 16;
export const MAX_SIDE = 256;

export interface Raster {
  width: number;
  height: number;
  pixels: Buffer;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function dimensions(width: unknown, height: unknown) {
  return {
    width: checkNumber(width,'raster width',1,MAX_SIDE),
    height: checkNumber(height,'raster height',1,MAX_SIDE),
  };
}

export function createRaster(width: number,height: number,pixels?: Uint8Array): Raster {
  dimensions(width,height);
  const bytes = width * height * 3;
  if (pixels && pixels.length !== bytes) {
    throw new EvidenceError('input','pixel data does not match image dimensions');
  }
  return { width,height,pixels:pixels ? Buffer.from(pixels) : Buffer.alloc(bytes) };
}

export function bounds(raster: Pick<Raster,'width'|'height'>, value: Box): Box {
  const x = checkNumber(value.x,'left coordinate',0,raster.width - 1);
  const y = checkNumber(value.y,'top coordinate',0,raster.height - 1);
  const width = checkNumber(value.width,'box width',1,raster.width - x);
  const height = checkNumber(value.height,'box height',1,raster.height - y);
  return { x,y,width,height };
}

export function tileCount(frame: Pick<Raster,'width'|'height'>) {
  return Math.ceil(frame.width / TILE_SIDE) * Math.ceil(frame.height / TILE_SIDE);
}

export function tileBox(frame: Pick<Raster,'width'|'height'>, index: number): Box {
  checkNumber(index,'tile index',0,tileCount(frame)-1);
  const across = Math.ceil(frame.width / TILE_SIDE);
  const x = (index % across) * TILE_SIDE;
  const y = Math.floor(index / across) * TILE_SIDE;
  return { x,y,width:Math.min(TILE_SIDE,frame.width-x),height:Math.min(TILE_SIDE,frame.height-y) };
}

export function crop(raster: Raster, requested: Box): Raster {
  const box = bounds(raster,requested);
  const copy = createRaster(box.width,box.height);
  const stride = box.width*3;
  for (let row=0; row<box.height; row+=1) {
    const start = ((box.y+row)*raster.width+box.x)*3;
    raster.pixels.copy(copy.pixels,row*stride,start,start+stride);
  }
  return copy;
}

export function downscale(raster: Raster, factor: number): Raster {
  checkNumber(factor,'downscale factor',2,16);
  const width=Math.ceil(raster.width/factor);
  const height=Math.ceil(raster.height/factor);
  const reduced=createRaster(width,height);
  for (let outY=0; outY<height; outY+=1) {
    for (let outX=0; outX<width; outX+=1) {
      const fromX=outX*factor;
      const fromY=outY*factor;
      const cellW=Math.min(factor,raster.width-fromX);
      const cellH=Math.min(factor,raster.height-fromY);
      let red=0; let green=0; let blue=0;
      for (let y=0; y<cellH; y+=1) {
        for (let x=0; x<cellW; x+=1) {
          const start=((fromY+y)*raster.width+(fromX+x))*3;
          red+=raster.pixels[start];
          green+=raster.pixels[start+1];
          blue+=raster.pixels[start+2];
        }
      }
      const cells=cellW*cellH;
      const target=(outY*width+outX)*3;
      reduced.pixels[target]=Math.round(red/cells);
      reduced.pixels[target+1]=Math.round(green/cells);
      reduced.pixels[target+2]=Math.round(blue/cells);
    }
  }
  return reduced;
}

export function colourAt(raster: Raster,x: number,y: number): RGB {
  bounds(raster,{x,y,width:1,height:1});
  const offset=(y*raster.width+x)*3;
  return [raster.pixels[offset],raster.pixels[offset+1],raster.pixels[offset+2]];
}

export function pasteTile(target: Raster,index: number,rgb: Buffer): void {
  const { x,y,width,height }=tileBox(target,index);
  const stride=width*3;
  if (rgb.length !== stride*height) {
    throw new EvidenceError('format','tile has wrong pixel coverage');
  }
  for (let row=0; row<height; row+=1) {
    const start=((y+row)*target.width+x)*3;
    rgb.copy(target.pixels,start,row*stride,(row+1)*stride);
  }
}

function sameAt(data: Buffer,left: number,right: number): boolean {
  return data[left]===data[right] && data[left+1]===data[right+1] && data[left+2]===data[right+2];
}

export function packRuns(rgb: Buffer): Buffer {
  if (!rgb.length || rgb.length % 3 || rgb.length > TILE_SIDE*TILE_SIDE*3) {
    throw new EvidenceError('input','run source has unsupported pixel count');
  }
  const wire=new ByteParts(TILE_SIDE*TILE_SIDE*4);
  for (let offset=0; offset<rgb.length;) {
    let count=1;
    while (count<255 && offset+count*3<rgb.length && sameAt(rgb,offset,offset+count*3)) {
      count+=1;
    }
    wire.byte(count);
    wire.add(rgb.subarray(offset,offset+3));
    offset+=count*3;
  }
  return wire.join();
}

export function expandRuns(record: ByteRange, count: number): Buffer {
  const pixels=Buffer.alloc(count*3);
  let position=0;
  while (record.available) {
    const origin=record.offset;
    const run=record.number();
    if (!run || position+run>count) {
      throw new EvidenceError('format','pixel run exceeds declared tile coverage',origin);
    }
    const rgb=record.take(3);
    pixels.fill(rgb,position*3,(position+run)*3);
    position+=run;
  }
  if (position!==count) {
    throw new EvidenceError('format','pixel runs leave part of tile uncovered',record.offset);
  }
  return pixels;
}
