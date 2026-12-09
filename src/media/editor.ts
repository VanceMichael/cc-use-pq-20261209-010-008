import { checkKey, checkNumber, EvidenceError } from './bytes.js';
import { origins, purposes, type Image, type Origin, type Purpose } from './image.js';
import { bounds, createRaster, dimensions, type Box, type Raster, type RGB } from './raster.js';

function object(input:unknown,label:string):Record<string,unknown> {
  if (!input || typeof input!=='object' || Array.isArray(input)) {
    throw new EvidenceError('input',`${label} must be an object`);
  }
  return input as Record<string,unknown>;
}

function readColour(value:unknown,label:string):RGB {
  if (typeof value!=='string' || !/^#[0-9a-f]{6}$/i.test(value)) {
    throw new EvidenceError('input',`${label} must use #RRGGBB`);
  }
  const bytes=Buffer.from(value.slice(1),'hex');
  return [bytes[0],bytes[1],bytes[2]];
}

function rectangle(image:Raster,value:unknown):{box:Box; colour:RGB} {
  const row=object(value,'rectangle');
  const valueBox=object(row.box,'rectangle bounds');
  const requested={x:checkNumber(valueBox.x,'x',0,image.width-1),
    y:checkNumber(valueBox.y,'y',0,image.height-1),
    width:checkNumber(valueBox.width,'width',1,image.width),
    height:checkNumber(valueBox.height,'height',1,image.height)};
  return { box:bounds(image,requested),colour:readColour(row.colour,'rectangle colour') };
}

function fill(image:Raster,box:Box,colour:RGB):void {
  const paint=Buffer.from(colour);
  for (let row=box.y;row<box.y+box.height;row+=1) {
    const from=(row*image.width+box.x)*3;
    image.pixels.fill(paint,from,from+box.width*3);
  }
}

export function drawFixture(value:unknown):Image {
  const row=object(value,'editable image');
  const {width,height}=dimensions(row.width,row.height);
  if (!origins.includes(row.origin as Origin) || !purposes.includes(row.purpose as Purpose)) {
    throw new EvidenceError('input','unknown image origin or purpose');
  }
  if (!Array.isArray(row.rectangles)) {
    throw new EvidenceError('input','rectangles must be an array');
  }
  checkNumber(row.rectangles.length,'rectangle count',0,128);
  const raster=createRaster(width,height);
  const regions=row.rectangles.map(item=>rectangle(raster,item));
  fill(raster,{x:0,y:0,width,height},readColour(row.background,'background'));
  for (const {box,colour} of regions) {
    fill(raster,box,colour);
  }
  return {id:checkKey(row.id,'image'),product:checkKey(row.product,'product'),
    revision:checkKey(row.revision,'revision'),author:checkKey(row.author,'author'),
    origin:row.origin as Origin,purpose:row.purpose as Purpose,
    source:row.source===''?'':checkKey(row.source,'original image'),raster};
}

export function writePpm(raster:Raster):Buffer {
  const checked=createRaster(raster.width,raster.height,raster.pixels);
  const header=Buffer.from(`P6\n${checked.width} ${checked.height}\n255\n`,'ascii');
  return Buffer.concat([header,checked.pixels]);
}

export function readPpm(bytes:Buffer):Raster {
  const first=bytes.indexOf(10);
  const second=bytes.indexOf(10,first+1);
  const third=bytes.indexOf(10,second+1);
  if (first!==2 || second<4 || third<second || third>24 ||
      bytes.subarray(0,first).toString('latin1')!=='P6' ||
      bytes.subarray(second+1,third).toString('latin1')!=='255') {
    throw new EvidenceError('format','expected a P6 preview with a canonical header');
  }
  const match=/^([1-9][0-9]{0,2}) ([1-9][0-9]{0,2})$/.exec(bytes.subarray(first+1,second).toString('latin1'));
  if (!match) {
    throw new EvidenceError('format','preview dimensions are unrecognized');
  }
  return createRaster(Number(match[1]),Number(match[2]),bytes.subarray(third+1));
}
