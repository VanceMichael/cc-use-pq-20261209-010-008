import { checkKey, EvidenceError } from '../media/bytes.js';
import { detectChange } from '../desk/proof.js';
import { screenBrowsing, type Triage } from './triage.js';

export function verifyTriage(catalogue:unknown,browseWires:Buffer[],imageWires:Buffer[],value:unknown) {
  const reconstructed=screenBrowsing(catalogue,browseWires,imageWires);
  const difference=detectChange(reconstructed,value,'triage');
  return {ok:difference===null,source:reconstructed.source,difference};
}

export function triageCard(report:Triage,idValue:string) {
  const id=checkKey(idValue,'product');
  const product=report.products.find(row=>row.id===id);
  if (!product) {
    throw new EvidenceError('missing',`product ${id} is not in the browse triage`);
  }
  return product;
}
