import { checkKey, checkLabel, EvidenceError } from '../media/bytes.js';
import type { FrozenImage, Origin, Purpose } from '../media/image.js';
import { admitImages, type ProductImages } from './admission.js';
import { array, fingerprint, object, once, parseCatalogue } from './catalogue.js';
import { compareImage, type AreaResult } from './comparison.js';

export interface Notice {
  image:string;
  label:string;
  origin:Origin;
}

export interface Card {
  id:string;
  checksum:string;
  origin:Origin;
  purpose:Purpose;
  source:string;
  disclosure:'present'|'missing'|'inconsistent'|'optional';
  state:'valid'|'hold';
  areas:AreaResult[];
  reasons:string[];
}

export interface ProductDecision {
  id:string;
  title:string;
  revision:string;
  result:'ready'|'hold';
  reference:{id:string;checksum:string}|null;
  images:Card[];
  reasons:string[];
}

function readNotice(value:unknown):Notice {
  const row=object(value,'display notice');
  if (row.origin!=='photograph' && row.origin!=='render') {
    throw new EvidenceError('input','display notice needs a known media origin');
  }
  return {image:checkKey(row.image,'notice image'),origin:row.origin,label:checkLabel(row.label,'notice label',100)};
}

function readNotices(value:unknown):Notice[] {
  const notices=array(value,'notices',0,96).map(readNotice);
  once(notices.map(n=>n.image),'notice image');
  return notices.sort((a,b)=>a.image.localeCompare(b.image));
}

function checkDisclosure(image:FrozenImage,notice:Notice|undefined):Card['disclosure'] {
  if (!notice) {
    return image.origin==='render'?'missing':'optional';
  }
  if (notice.origin!==image.origin) {
    return 'inconsistent';
  }
  return 'present';
}

function card(reference:FrozenImage|null,image:FrozenImage,notices:Map<string,Notice>,product:ProductImages):Card {
  const disclosure=checkDisclosure(image,notices.get(image.id));
  const areas=reference ? compareImage(reference,image,product.spec.areas) : [];
  const reasons=[];
  if (disclosure==='missing' || disclosure==='inconsistent') {
    reasons.push(`media notice ${disclosure}`);
  }
  if (!reference) {
    reasons.push('reference missing');
  }
  for (const area of areas) {
    if (area.outcome!=='match') {
      reasons.push(`${area.id}: ${area.outcome}`);
    }
  }
  return {id:image.id,checksum:image.fingerprint,origin:image.origin,purpose:image.purpose,source:image.source,
    disclosure,areas,reasons,state:reasons.length?'hold':'valid'};
}

function decide(product:ProductImages, notices:Map<string,Notice>):ProductDecision {
  const {spec,reference}=product;
  const images=product.candidates.map(item=>card(reference,item,notices,product));
  const reasons=[...product.diagnostics];
  if (images.some(image=>image.state==='hold')) {
    reasons.push('candidate images require review');
  }
  return {id:spec.id,revision:spec.revision,title:spec.title,result:reasons.length?'hold':'ready',
    reference:reference?{id:reference.id,checksum:reference.fingerprint}:null,images,reasons};
}

export function reviewCatalogue(input:unknown, noticesValue:unknown, packets:Buffer[]) {
  const catalogue=parseCatalogue(input);
  const notices=readNotices(noticesValue);
  const inventory=admitImages(catalogue,packets);
  const addressed=new Set(inventory.products.flatMap(product=>product.candidates.map(x=>x.id)));
  const orphaned=notices.filter(n=>!addressed.has(n.image)).map(n=>n.image);
  const table=new Map(notices.map(n=>[n.image,n]));
  const products=inventory.products.map(product=>decide(product,table));
  const source=fingerprint([catalogue,notices,inventory.checksums]);
  return { collection:catalogue.collection,source,duplicates:inventory.copies,
    products,orphaned,ready:products.filter(x=>x.result==='ready').map(x=>x.id) };
}

export type Review=ReturnType<typeof reviewCatalogue>;

export function productCard(report:Review,id:string) {
  const product=report.products.find(x=>x.id===checkKey(id,'product'));
  if (!product) {
    throw new EvidenceError('missing',`product ${id} is not in the review`);
  }
  return product;
}

export function displayCards(report:Review) {
  return report.products.filter(product=>product.result==='ready').map(product=>({
    product:product.id,revision:product.revision,title:product.title,
    photographs:product.images.filter(image=>image.origin==='photograph').map(image=>image.id),
    renderings:product.images.filter(image=>image.origin==='render').map(image=>image.id),
    source:report.source,
  }));
}
