import { checkNumber, checksum, EvidenceError } from '../media/bytes.js';
import { alignBrowse, coverageOf, decodeBrowse, type FrozenBrowse } from '../media/browse.js';
import { decodeImage } from '../media/image.js';
import type { Box } from '../media/raster.js';
import { parseCatalogue, fingerprint, type Catalogue } from './catalogue.js';

export const CAST_TOLERANCE=24;
const MAX_BROWSE_FILES=192;

export type Alignment='aligned'|'stale'|'unsourced'|'overclaimed';
export type CastVerdict='neutral'|'shifted'|'unverified';

export interface BrowseFinding {
  id:string;
  source:string;
  factor:number;
  view:Box;
  coverage:Box;
  fullView:boolean;
  alignment:Alignment;
  cast:CastVerdict;
  castPeak:number|null;
  blocking:string[];
  notes:string[];
}

export interface ProductTriage {
  id:string;
  revision:string;
  result:'screened'|'held';
  reference:string|null;
  findings:BrowseFinding[];
  reasons:string[];
}

export interface Triage {
  collection:string;
  source:string;
  tolerance:number;
  products:ProductTriage[];
  shortlist:string[];
  damaged:string[];
}

interface ReferenceRaster {
  id:string;
  width:number;
  height:number;
  pixels:Buffer;
}

function meanRgb(pixels:Buffer):[number,number,number] {
  let red=0; let green=0; let blue=0;
  const count=pixels.length/3;
  for (let offset=0;offset<pixels.length;offset+=3) {
    red+=pixels[offset];
    green+=pixels[offset+1];
    blue+=pixels[offset+2];
  }
  return [red/count,green/count,blue/count];
}

function cropMean(raster:ReferenceRaster,box:Box):[number,number,number] {
  const bytes=Buffer.alloc(box.width*box.height*3);
  for (let row=0;row<box.height;row+=1) {
    const from=((box.y+row)*raster.width+box.x)*3;
    raster.pixels.copy(bytes,row*box.width*3,from,from+box.width*3);
  }
  return meanRgb(bytes);
}

function castVerdict(reference:ReferenceRaster|undefined,browse:FrozenBrowse):{cast:CastVerdict;peak:number|null} {
  if (!reference) {
    return {cast:'unverified',peak:null};
  }
  const coverage=coverageOf(browse.view,browse.factor);
  if (coverage.x+coverage.width>reference.width || coverage.y+coverage.height>reference.height) {
    return {cast:'unverified',peak:null};
  }
  const target=cropMean(reference,coverage);
  const actual=meanRgb(browse.raster.pixels);
  const peak=Math.max(Math.abs(target[0]-actual[0]),Math.abs(target[1]-actual[1]),Math.abs(target[2]-actual[2]));
  return {cast:peak>CAST_TOLERANCE?'shifted':'neutral',peak:Math.round(peak)};
}

export function screenBrowsing(catalogueValue:unknown,browseWires:Buffer[],imageWires:Buffer[]):Triage {
  checkNumber(browseWires.length,'browse file count',0,MAX_BROWSE_FILES);
  const catalogue:Catalogue=parseCatalogue(catalogueValue);
  const products=new Map(catalogue.variants.map(spec=>[spec.id,{spec,reference:undefined as ReferenceRaster|undefined}]));
  const imageById=new Map<string,Buffer>();
  for (const wire of imageWires) {
    const image=decodeImage(wire);
    const row=products.get(image.product);
    if (row && image.purpose==='reference') {
      row.reference={id:image.id,width:image.raster.width,height:image.raster.height,pixels:image.raster.pixels};
    }
    imageById.set(image.id,wire);
  }
  const damaged:string[]=[];
  const decoded:FrozenBrowse[]=[];
  const known=new Set<string>();
  for (const wire of browseWires) {
    let browse:FrozenBrowse;
    try {
      browse=decodeBrowse(wire);
    } catch {
      damaged.push(`bytes:${checksum(wire)}`);
      continue;
    }
    if (known.has(browse.id)) {
      throw new EvidenceError('conflict',`two browse packets claim ${browse.id}`);
    }
    known.add(browse.id);
    decoded.push(browse);
  }
  const rows:ProductTriage[]=catalogue.variants.map(spec=>{
    const reference=products.get(spec.id)?.reference;
    const findings:BrowseFinding[]=decoded.filter(b=>b.product===spec.id).map(browse=>{
      const blocking:string[]=[];
      const notes:string[]=[];
      if (browse.revision!==spec.revision) {
        blocking.push('browse names a different product revision');
      }
      const alignment=alignBrowse(browse,imageById).state;
      if (alignment==='stale' || alignment==='overclaimed' || alignment==='unsourced') {
        blocking.push(alignment==='unsourced'
          ? 'full-size source not received in this round; thumbnail cannot be admitted as evidence'
          : `browse ${alignment}`);
      }
      const {cast,peak}=castVerdict(reference,browse);
      if (cast==='shifted') {
        blocking.push('overall colour cast outside browse tolerance');
      }
      if (cast==='unverified') {
        notes.push('colour cast cannot be judged from available evidence');
      }
      const fullView=reference!==undefined && browse.view.x===0 && browse.view.y===0 &&
        browse.view.width===reference.width && browse.view.height===reference.height;
      if (!fullView) {
        notes.push('browse covers only part of the image; seam-edge changes stay outside the viewable range');
      }
      return {id:browse.id,source:browse.source,factor:browse.factor,
        view:browse.view,coverage:coverageOf(browse.view,browse.factor),fullView,
        alignment,cast,castPeak:peak,blocking,notes};
    });
    const reasons:string[]=[];
    if (!findings.length) {
      reasons.push('no browse packet received');
    }
    for (const finding of findings) {
      for (const message of finding.blocking) {
        reasons.push(`${finding.id}: ${message}`);
      }
    }
    const result:ProductTriage['result']=reasons.length?'held':'screened';
    return {id:spec.id,revision:spec.revision,result,
      reference:reference?reference.id:null,findings,reasons};
  });
  const registered=new Set(catalogue.variants.map(spec=>spec.id));
  const orphaned=decoded.filter(b=>!registered.has(b.product)).map(b=>b.id).sort();
  if (orphaned.length) {
    throw new EvidenceError('missing',`browse packet names an unregistered product: ${orphaned[0]}`);
  }
  const shortlist=rows.filter(row=>row.result==='screened').map(row=>row.id);
  return {collection:catalogue.collection,
    source:fingerprint([catalogue,decoded.map(b=>b.fingerprint).sort(),
      imageWires.map(w=>checksum(w)).sort()]),
    tolerance:CAST_TOLERANCE,products:rows,shortlist,
    damaged:damaged.sort()};
}
