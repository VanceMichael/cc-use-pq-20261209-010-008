import { checkKey, checkLabel, checkNumber, checksum, EvidenceError } from '../media/bytes.js';
import { MAX_SIDE, type Box } from '../media/raster.js';

export interface Area {
  id:string;
  box:Box;
  maxDelta:number;
  maxMisses:number;
}

export interface Variant {
  id:string;
  revision:string;
  title:string;
  reference:string;
  requireDetail:boolean;
  contributors:string[];
  areas:Area[];
}

export interface Catalogue {
  collection:string;
  variants:Variant[];
}

export function object(value:unknown,label:string):Record<string,unknown> {
  if (!value || typeof value!=='object' || Array.isArray(value)) {
    throw new EvidenceError('input',`${label} must be an object`);
  }
  return value as Record<string,unknown>;
}

export function array(value:unknown,label:string,min:number,max:number):unknown[] {
  if (!Array.isArray(value)) {
    throw new EvidenceError('input',`${label} must be an array`);
  }
  checkNumber(value.length,label+' size',min,max);
  return value;
}

export function once(values:string[],label:string):void {
  if (new Set(values).size!==values.length) {
    throw new EvidenceError('conflict',`duplicate ${label}`);
  }
}

function area(value:unknown):Area {
  const item=object(value,'comparison area');
  const record=object(item.box,'comparison box');
  const x=checkNumber(record.x,'area x',0,MAX_SIDE-1);
  const y=checkNumber(record.y,'area y',0,MAX_SIDE-1);
  const width=checkNumber(record.width,'area width',1,MAX_SIDE-x);
  const height=checkNumber(record.height,'area height',1,MAX_SIDE-y);
  return {
    id:checkKey(item.id,'area id'),box:{x,y,width,height},
    maxDelta:checkNumber(item.maxDelta,'channel tolerance',0,255),
    maxMisses:checkNumber(item.maxMisses,'allowed misses',0,width*height),
  };
}

function variant(value:unknown):Variant {
  const item=object(value,'catalogue variant');
  if (typeof item.requireDetail!=='boolean') {
    throw new EvidenceError('input','catalogue must state whether a detail photograph is required');
  }
  const contributors=array(item.contributors,'contributors',1,20).map(x=>checkKey(x,'contributor'));
  once(contributors,'contributor');
  const areas=array(item.areas,'comparison areas',1,16).map(area);
  once(areas.map(x=>x.id),'comparison area');
  contributors.sort();
  areas.sort((a,b)=>a.id.localeCompare(b.id));
  return {
    id:checkKey(item.id,'product'),revision:checkKey(item.revision,'product revision'),
    title:checkLabel(item.title,'product title',100),reference:checkKey(item.reference,'reference image'),
    requireDetail:item.requireDetail,contributors,areas,
  };
}

export function parseCatalogue(value:unknown):Catalogue {
  const input=object(value,'catalogue');
  const variants=array(input.variants,'variants',1,48).map(variant);
  once(variants.map(x=>x.id),'product');
  once(variants.map(x=>x.reference),'reference image');
  variants.sort((a,b)=>a.id.localeCompare(b.id));
  return {collection:checkKey(input.collection,'collection'),variants};
}

export function canonical(value:unknown):string {
  if (value===null || typeof value!=='object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '['+value.map(canonical).join(',')+']';
  }
  const fields=value as Record<string,unknown>;
  return '{'+Object.keys(fields).sort().map(key=>JSON.stringify(key)+':'+canonical(fields[key])).join(',')+'}';
}

export function fingerprint(value:unknown):string {
  return checksum(canonical(value));
}
