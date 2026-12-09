import { checkKey, EvidenceError } from '../media/bytes.js';
import type { Review } from '../review/decision.js';
import { productCard } from '../review/decision.js';
import { disclosureInventory, mismatchInventory } from '../review/changes.js';

export function issueList(report:Review) {
  const identifiers=report.products.map(p=>p.id);
  const issues=report.products.flatMap(product=>
    product.reasons.map(message=>({product:product.id,revision:product.revision,message})));
  return { source:report.source,products:identifiers,waiting:identifiers.filter(id=>!report.ready.includes(id)),
    headline:issues,disclosures:disclosureInventory(report),areas:mismatchInventory(report) };
}

export function comparisonCard(report:Review,productValue:string,imageValue:string,areaValue:string) {
  const product=productCard(report,productValue);
  const imageId=checkKey(imageValue,'image');
  const areaId=checkKey(areaValue,'area');
  const item=product.images.find(row=>row.id===imageId);
  if (!item) {
    throw new EvidenceError('missing',`image ${imageId} is not an admitted display image`);
  }
  const area=item.areas.find(result=>result.id===areaId);
  if (!area) {
    throw new EvidenceError('missing',`area ${areaId} has no comparison in this review`);
  }
  return { product:product.id,revision:product.revision,image:item.id,reference:product.reference,
    fingerprint:item.checksum,source:report.source,state:item.state,disclosure:item.disclosure,area };
}

export function nextActions(report:Review) {
  return report.products.flatMap(product=>{
    const source=report.source;
    if (product.result==='ready') {
      return [{product:product.id,source,task:'ready for display',images:[]}];
    }
    if (!product.reference) {
      return [{product:product.id,source,task:'supply original reference',images:product.images.map(x=>x.id)}];
    }
    const actions=[];
    if (!product.images.some(row=>row.purpose==='hero')) {
      actions.push({product:product.id,source,task:'supply main image',images:[]});
    }
    if (product.reasons.includes('detail photograph not received')) {
      actions.push({product:product.id,source,task:'supply detail photograph',images:[]});
    }
    const notice=product.images.filter(row=>row.disclosure==='missing'||row.disclosure==='inconsistent');
    if (notice.length) {
      actions.push({product:product.id,source,task:'review display notices',images:notice.map(x=>x.id)});
    }
    const content=product.images.filter(row=>row.areas.some(area=>area.outcome!=='match'));
    if (content.length) {
      actions.push({product:product.id,source,task:'review media against the original',images:content.map(x=>x.id)});
    }
    return actions;
  });
}
