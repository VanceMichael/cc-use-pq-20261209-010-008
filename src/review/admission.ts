import { checkNumber, EvidenceError } from '../media/bytes.js';
import { decodeImage, type FrozenImage } from '../media/image.js';
import type { Catalogue, Variant } from './catalogue.js';

export interface ProductImages {
  spec:Variant;
  reference:FrozenImage|null;
  candidates:FrozenImage[];
  diagnostics:string[];
}

export interface Inventory {
  products:ProductImages[];
  copies:number;
  checksums:string[];
}

function checkAuthority(image:FrozenImage,product:ProductImages):void {
  const {spec}=product;
  if (image.revision!==spec.revision) {
    throw new EvidenceError('conflict',`image ${image.id} names a different product revision`);
  }
  if (!spec.contributors.includes(image.author)) {
    throw new EvidenceError('input',`image ${image.id} came from an unlisted contributor`);
  }
  if (image.purpose==='reference') {
    if (image.id!==spec.reference || image.source || image.origin!=='photograph') {
      throw new EvidenceError('input',`image ${image.id} cannot be the original reference`);
    }
  } else if (image.source!==spec.reference) {
    throw new EvidenceError('input',`image ${image.id} does not refer to the assigned original`);
  }
  if (image.purpose==='detail' && image.origin!=='photograph') {
    throw new EvidenceError('input',`a detail photograph is required for slot ${image.id}`);
  }
}

export function admitImages(catalogue:Catalogue,packets:Buffer[]):Inventory {
  checkNumber(packets.length,'input file count',0,192);
  const products:ProductImages[]=catalogue.variants.map(spec=>({spec,reference:null,candidates:[],diagnostics:[]}));
  const known=new Map(products.map(x=>[x.spec.id,x]));
  const identities=new Map<string,string>();
  let decodedPixels=0;
  let copies=0;
  for (const packet of packets) {
    const image=decodeImage(packet);
    const previous=identities.get(image.id);
    if (previous) {
      if (previous!==image.fingerprint) {
        throw new EvidenceError('conflict',`two different files claim image ${image.id}`);
      }
      copies+=1;
      continue;
    }
    const product=known.get(image.product);
    if (!product) {
      throw new EvidenceError('missing',`image ${image.id} names an unregistered product`);
    }
    checkAuthority(image,product);
    identities.set(image.id,image.fingerprint);
    decodedPixels+=image.raster.width*image.raster.height;
    if (decodedPixels>192*256*128) {
      throw new EvidenceError('capacity','combined image pixels exceed review budget');
    }
    if (image.purpose==='reference') {
      product.reference=image;
    } else {
      product.candidates.push(image);
    }
  }
  for (const row of products) {
    row.candidates.sort((a,b)=>a.id.localeCompare(b.id));
    if (!row.reference) {
      row.diagnostics.push('reference image not received');
    }
    if (!row.candidates.some(image=>image.purpose==='hero')) {
      row.diagnostics.push('hero image not received');
    }
    if (row.spec.requireDetail && !row.candidates.some(image=>image.purpose==='detail')) {
      row.diagnostics.push('detail photograph not received');
    }
  }
  return { products,copies,checksums:[...identities.values()].sort() };
}
