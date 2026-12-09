import type { FrozenImage } from '../media/image.js';
import type { Box, Raster, RGB } from '../media/raster.js';
import type { Area } from './catalogue.js';

export interface Sample {
  x:number;
  y:number;
  reference:RGB;
  candidate:RGB;
  delta:number;
}

export interface AreaResult {
  id:string;
  expected:Box;
  outcome:'match'|'mismatch'|'missing';
  pixelCount:number;
  misses:number;
  peak:number|null;
  median:number|null;
  examples:Sample[];
}

function read(image:Raster, x:number,y:number):RGB {
  const start=(y*image.width+x)*3;
  return [image.pixels[start],image.pixels[start+1],image.pixels[start+2]];
}

function contains(image:Raster,box:Box):boolean {
  return box.x+box.width<=image.width && box.y+box.height<=image.height;
}

function median(histogram:Uint32Array,total:number):number {
  const mid=Math.floor(total/2);
  let current=0;
  for (let delta=0;delta<histogram.length;delta+=1) {
    current+=histogram[delta];
    if (current>mid) {
      return delta;
    }
  }
  return 0;
}

export function inspectArea(reference:FrozenImage,candidate:FrozenImage,area:Area):AreaResult {
  const {box}=area;
  if (!contains(reference.raster,box) || !contains(candidate.raster,box)) {
    return {id:area.id,expected:box,outcome:'missing',pixelCount:0,misses:0,peak:null,median:null,examples:[]};
  }
  const histogram=new Uint32Array(256);
  let misses=0;
  let peak=0;
  const examples:Sample[]=[];
  for (let y=box.y;y<box.y+box.height;y+=1) {
    for (let x=box.x;x<box.x+box.width;x+=1) {
      const a=read(reference.raster,x,y);
      const b=read(candidate.raster,x,y);
      const delta=Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[2]-b[2]));
      histogram[delta]+=1;
      peak=Math.max(peak,delta);
      if (delta>area.maxDelta) {
        misses+=1;
        if (examples.length<8) {
          examples.push({x,y,reference:a,candidate:b,delta});
        }
      }
    }
  }
  const pixelCount=box.width*box.height;
  return {id:area.id,expected:box,outcome:misses>area.maxMisses?'mismatch':'match',
    pixelCount,misses,peak,median:median(histogram,pixelCount),examples};
}

export function compareImage(reference:FrozenImage,candidate:FrozenImage,areas:Area[]):AreaResult[] {
  return areas.map(area=>inspectArea(reference,candidate,area));
}
