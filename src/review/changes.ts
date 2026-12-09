import { EvidenceError } from '../media/bytes.js';
import type { AreaResult } from './comparison.js';
import type { Card, ProductDecision, Review } from './decision.js';

function index<T extends {id:string}>(values:T[]):Map<string,T> {
  return new Map(values.map(x=>[x.id,x]));
}

function union(left:Map<string,unknown>,right:Map<string,unknown>):string[] {
  return [...new Set([...left.keys(),...right.keys()])].sort();
}

function areaChanges(before:AreaResult[],after:AreaResult[]) {
  const a=index(before);
  const b=index(after);
  return union(a,b).flatMap(id=>{
    const old=a.get(id);
    const next=b.get(id);
    if (old && next && old.outcome===next.outcome && old.misses===next.misses && old.peak===next.peak &&
        old.median===next.median && JSON.stringify(old.expected)===JSON.stringify(next.expected) &&
        JSON.stringify(old.examples)===JSON.stringify(next.examples)) {
      return [];
    }
    return [{id,old:old??null,next:next??null}];
  });
}

function cardChanges(before:Card[],after:Card[]) {
  const a=index(before);
  const b=index(after);
  return union(a,b).flatMap(id=>{
    const left=a.get(id);
    const right=b.get(id);
    const areas=areaChanges(left?.areas??[],right?.areas??[]);
    if (!areas.length && left?.checksum===right?.checksum && left?.state===right?.state &&
        left?.disclosure===right?.disclosure) {
      return [];
    }
    return [{id,prior:left?.state??null,current:right?.state??null,
      oldDisclosure:left?.disclosure??null,newDisclosure:right?.disclosure??null,
      oldChecksum:left?.checksum??null,newChecksum:right?.checksum??null,areas}];
  });
}

function referenceOf(product?:ProductDecision) {
  return product?.reference?.checksum??null;
}

export function compareReports(before:Review,after:Review) {
  if (before.collection!==after.collection) {
    throw new EvidenceError('conflict','reviews are for different collections');
  }
  const left=index(before.products);
  const right=index(after.products);
  const changes=union(left,right).flatMap(id=>{
    const a=left.get(id);
    const b=right.get(id);
    const images=cardChanges(a?.images??[],b?.images??[]);
    const oldReason=a?.reasons??[];
    const newReason=b?.reasons??[];
    if (!images.length && a?.result===b?.result && referenceOf(a)===referenceOf(b) && a?.revision===b?.revision &&
        JSON.stringify(oldReason)===JSON.stringify(newReason)) {
      return [];
    }
    return [{id,previous:a?.result??null,current:b?.result??null,oldRevision:a?.revision??null,
      newRevision:b?.revision??null,oldReference:referenceOf(a),newReference:referenceOf(b),images,oldReason,newReason}];
  });
  return { collection:before.collection, source:{prior:before.source,current:after.source},changes };
}

export function disclosureInventory(report:Review) {
  const count={ present:0, missing:0, inconsistent:0, optional:0 };
  const blocked=[];
  for (const product of report.products) {
    for (const image of product.images) {
      count[image.disclosure]+=1;
      if (image.disclosure==='missing' || image.disclosure==='inconsistent') {
        blocked.push({product:product.id,image:image.id,diagnosis:image.disclosure,checksum:image.checksum});
      }
    }
  }
  return { source:report.source,count,blocked,unmatched:report.orphaned };
}

export function mismatchInventory(report:Review) {
  const violations=report.products.flatMap(product=>product.images.flatMap(image=>
    image.areas.filter(area=>area.outcome!=='match').map(area=>({
      product:product.id,image:image.id,reference:product.reference?.id??null,
      area:area.id,reason:area.outcome,misses:area.misses,peak:area.peak,
    }))));
  return {source:report.source,violations};
}
