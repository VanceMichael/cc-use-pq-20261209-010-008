import { checkKey, checkNumber, EvidenceError } from '../media/bytes.js';
import { decodeImage } from '../media/image.js';
import { colourAt, createRaster, crop, type Box } from '../media/raster.js';
import { canonical, fingerprint } from '../review/catalogue.js';
import { productCard, type Review } from '../review/decision.js';

export interface ReleaseRow {
  product:string;
  revision:string;
  label:string;
  images:{id:string; checksum:string; mode:string; needsDisclosure:boolean}[];
}

export interface ReleaseProof {
  collection:string;
  reviewed:string;
  entries:ReleaseRow[];
  seal:string;
}

function releaseRows(report:Review, selected:string[]):ReleaseRow[] {
  checkNumber(selected.length,'selected products',0,48);
  const ids=(selected.length ? selected : report.ready).map(id=>checkKey(id,'product'));
  if (new Set(ids).size!==ids.length) {
    throw new EvidenceError('conflict','a product can occur only once in a release');
  }
  return ids.sort().map(id=>{
    const product=productCard(report,id);
    if (product.result!=='ready') {
      throw new EvidenceError('conflict',`product ${id} still has unresolved review findings`);
    }
    return {product:id,revision:product.revision,label:product.title,
      images:product.images.map(image=>({id:image.id,checksum:image.checksum,mode:image.purpose,
        needsDisclosure:image.origin==='render'}))};
  });
}

export function issueRelease(report:Review,selected:string[]):ReleaseProof {
  const entries=releaseRows(report,selected);
  const body={collection:report.collection,reviewed:report.source,entries};
  return {...body,seal:fingerprint(body)};
}

export function detectChange(want:unknown,got:unknown,path='record'):string|null {
  if (want===got) {
    return null;
  }
  if (want===null || typeof want!=='object' || got===null || typeof got!=='object') {
    return path;
  }
  if (Array.isArray(want)) {
    if (!Array.isArray(got) || want.length!==got.length) {
      return path;
    }
    for (const [index,expected] of want.entries()) {
      const result=detectChange(expected,got[index],`${path}[${index}]`);
      if (result) {
        return result;
      }
    }
    return null;
  }
  if (Array.isArray(got)) {
    return path;
  }
  const a=want as Record<string,unknown>;
  const b=got as Record<string,unknown>;
  const fields=new Set([...Object.keys(a),...Object.keys(b)]);
  for (const name of [...fields].sort()) {
    const branch=path+'.'+name;
    if (!Object.hasOwn(a,name) || !Object.hasOwn(b,name)) {
      return branch;
    }
    const result=detectChange(a[name],b[name],branch);
    if (result) {
      return result;
    }
  }
  return null;
}

export function verifyReview(report:Review,other:unknown) {
  const difference=detectChange(report,other,'review');
  return {ok:difference===null,source:report.source,difference};
}

export function verifyRelease(report:Review, value:unknown) {
  if (!value || typeof value!=='object' || !('entries' in value) || !Array.isArray(value.entries) ||
      !('seal' in value) || typeof value.seal!=='string') {
    throw new EvidenceError('input','release document lacks expected fields');
  }
  checkNumber(value.entries.length,'release entries',0,48);
  const requested=value.entries.map((row:unknown)=>{
    if (!row || typeof row!=='object' || !('product' in row)) {
      throw new EvidenceError('input','release entry lacks product');
    }
    return checkKey(row.product,'product');
  });
  const reconstructed=issueRelease(report,requested);
  if (reconstructed.seal!==value.seal) {
    return {ok:false,source:report.source,difference:'release.seal'};
  }
  const difference=detectChange(reconstructed,value,'release');
  return {ok:difference===null,source:report.source,difference};
}

export function patchPreview(left:Buffer,right:Buffer,box:Box) {
  const a=decodeImage(left);
  const b=decodeImage(right);
  if (a.product!==b.product || a.revision!==b.revision) {
    throw new EvidenceError('conflict','preview requires one product revision');
  }
  const reference=crop(a.raster,box);
  const candidate=crop(b.raster,box);
  const generated=createRaster(box.width,box.height);
  for (let offset=0;offset<generated.pixels.length;offset+=1) {
    generated.pixels[offset]=Math.abs(reference.pixels[offset]-candidate.pixels[offset]);
  }
  return {reference:a.id,candidate:b.id,source:fingerprint([a.fingerprint,b.fingerprint,box]),difference:generated};
}

export function sampleImage(wire:Buffer,points:{x:number;y:number}[]) {
  checkNumber(points.length,'sample count',1,256);
  const image=decodeImage(wire);
  return { id:image.id, source:image.fingerprint, samples:points.map(({x,y})=>({x,y,colour:colourAt(image.raster,x,y)})) };
}

export function verifySameEvidence(left:Review,right:Review) {
  const equal=left.source===right.source;
  const sanitized=(review:Review)=>({products:review.products,ready:review.ready,orphaned:review.orphaned});
  const sameDecision=canonical(sanitized(left))===canonical(sanitized(right));
  return { equal,sameDecision,left:left.source,right:right.source };
}
