import { checkKey, checkNumber, EvidenceError } from '../media/bytes.js';
import { array, fingerprint, object, once } from './catalogue.js';
import { type Card, type Review } from './decision.js';

interface Rule {
  outlet:string;
  permitsRender:boolean;
  heroLimit:number;
  needsDetail:boolean;
  products:string[];
}

function readRule(value:unknown):Rule {
  const record=object(value,'display channel');
  if (typeof record.permitsRender!=='boolean' || typeof record.needsDetail!=='boolean') {
    throw new EvidenceError('input','display channel needs rendering and detail policies');
  }
  const products=array(record.products,'selected products',0,48).map(x=>checkKey(x,'product'));
  once(products,'channel product');
  return {
    outlet:checkKey(record.outlet,'channel id'),permitsRender:record.permitsRender,
    needsDetail:record.needsDetail,heroLimit:checkNumber(record.heroLimit,'hero limit',1,16),
    products:products.sort(),
  };
}

function evidence(image:Card) {
  return {id:image.id,origin:image.origin,purpose:image.purpose,checksum:image.checksum};
}

export function arrangeShelf(report:Review,input:unknown) {
  const rule=readRule(input);
  const requested=rule.products.length ? rule.products : report.products.map(p=>p.id);
  const products=new Map(report.products.map(product=>[product.id,product]));
  const decisions=[];
  for (const id of requested) {
    const product=products.get(id);
    if (!product) {
      throw new EvidenceError('missing',`channel includes unknown product ${id}`);
    }
    const available=product.images.filter(image=>rule.permitsRender || image.origin==='photograph');
    const hero=available.filter(image=>image.purpose==='hero').slice(0,rule.heroLimit);
    const details=available.filter(image=>image.purpose==='detail');
    const gaps=[];
    if (product.result!=='ready') {
      gaps.push('review did not clear this product');
    }
    if (!hero.length) {
      gaps.push('no qualifying hero for this channel');
    }
    if (rule.needsDetail && !details.length) {
      gaps.push('channel requires a detail photograph');
    }
    const assets=gaps.length ? [] : [...hero,...details].map(evidence);
    decisions.push({id,revision:product.revision,listed:!gaps.length,assets,gaps});
  }
  return { outlet:rule.outlet,source:report.source,selection:fingerprint(rule),decisions };
}

export function traceImage(report:Review,idValue:string) {
  const id=checkKey(idValue,'image');
  for (const product of report.products) {
    const display=product.images.find(image=>image.id===id);
    if (display) {
      return { product:product.id,revision:product.revision,source:report.source,purpose:display.purpose,
        checksum:display.checksum,reference:product.reference,notice:display.disclosure,usedAsReferenceBy:[] };
    }
    if (product.reference?.id===id) {
      return {product:product.id,revision:product.revision,source:report.source,purpose:'reference',
        checksum:product.reference.checksum,reference:null,notice:null,
        usedAsReferenceBy:product.images.filter(image=>image.source===id).map(image=>image.id)};
    }
  }
  throw new EvidenceError('missing',`image ${id} has no accepted evidence entry`);
}

export function releaseSummary(report:Review) {
  const groups={ready:0,hold:0,noReference:0,disclosure:0};
  for (const row of report.products) {
    groups[row.result]+=1;
    if (!row.reference) {
      groups.noReference+=1;
    }
    if (row.images.some(image=>image.disclosure==='missing'||image.disclosure==='inconsistent')) {
      groups.disclosure+=1;
    }
  }
  return {source:report.source,collection:report.collection,counts:groups,orphanedNotices:report.orphaned.length};
}
