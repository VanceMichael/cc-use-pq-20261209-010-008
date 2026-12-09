import { checkNumber, EvidenceError } from './media/bytes.js';
import { archiveIndex, collect, MAX_ARCHIVE_BYTES, MAX_FORM_BYTES, openCollection } from './media/collection.js';
import { drawFixture, writePpm } from './media/editor.js';
import { decodeImage, encodeImage, MAX_IMAGE_BYTES, sectionLengths } from './media/image.js';
import { encodeBrowse, makeBrowse, decodeBrowse, MAX_BROWSE_BYTES } from './media/browse.js';
import { crop } from './media/raster.js';
import { boundedFile, outputFile, readJson, textFile } from './desk/files.js';
import { compareReports } from './review/changes.js';
import { arrangeShelf, releaseSummary, traceImage } from './review/shelves.js';
import { displayCards, productCard, reviewCatalogue } from './review/decision.js';
import { comparisonCard, issueList, nextActions } from './desk/diagnostic.js';
import { issueRelease, patchPreview, sampleImage, verifyRelease, verifyReview, verifySameEvidence } from './desk/proof.js';
import { screenBrowsing } from './review/triage.js';
import { triageCard, verifyTriage } from './review/triage-proof.js';

const commands=[
  'pack EDITABLE IMAGE','inspect IMAGE','layout IMAGE',
  'preview IMAGE PPM [X Y WIDTH HEIGHT]','sample IMAGE X Y [X Y ...]',
  'patch ORIGINAL CANDIDATE PPM X Y WIDTH HEIGHT',
  'browse IMAGE OUT [FACTOR [X Y WIDTH HEIGHT [BROWSE-ID]]]','inspect-browse BROWSE',
  'archive CATALOGUE NOTICES EVIDENCE [IMAGE ...]','index EVIDENCE',
  'audit EVIDENCE REPORT','verify EVIDENCE REPORT','product EVIDENCE PRODUCT',
  'area EVIDENCE PRODUCT IMAGE AREA','actions EVIDENCE','issues EVIDENCE',
  'display EVIDENCE','trace EVIDENCE IMAGE','shelf EVIDENCE CHANNEL','summary EVIDENCE','compare OLD-EVIDENCE NEW-EVIDENCE',
  'equivalent OLD-EVIDENCE NEW-EVIDENCE','issue EVIDENCE RELEASE [PRODUCT ...]',
  'recheck EVIDENCE RELEASE',
  'screen EVIDENCE TRIAGE','rescreen EVIDENCE TRIAGE','triage EVIDENCE PRODUCT',
];

function print(value:unknown):void {
  console.log(JSON.stringify(value,null,2));
}

function coordinate(value:string,label:string,minimum=0):number {
  if (!/^\d+$/.test(value)) {
    throw new EvidenceError('input',`${label} must use decimal digits`);
  }
  return checkNumber(Number(value),label,minimum,256);
}

function box(args:string[]) {
  return {x:coordinate(args[0],'x'),y:coordinate(args[1],'y'),
    width:coordinate(args[2],'width',1),height:coordinate(args[3],'height',1)};
}

const idleRss=process.memoryUsage.rss();

async function audit(path:string) {
  const collection=openCollection(await boundedFile(path,MAX_ARCHIVE_BYTES));
  return reviewCatalogue(collection.catalogue,collection.notices,collection.packets);
}

async function screenArchive(path:string) {
  const archive=openCollection(await boundedFile(path,MAX_ARCHIVE_BYTES));
  const report=screenBrowsing(archive.catalogue,archive.browsePackets,archive.packets);
  const peak=process.memoryUsage.rss();
  return {report,memory:{idle:idleRss,peak,increment:peak-idleRss}};
}

async function images(paths:string[]) {
  checkNumber(paths.length,'image paths',0,192);
  const files=[];
  let budget=MAX_ARCHIVE_BYTES;
  for (const path of paths) {
    const file=await boundedFile(path,Math.min(MAX_IMAGE_BYTES,budget));
    budget-=file.length;
    files.push(file);
  }
  return files;
}

async function editing(command:string,args:string[]):Promise<boolean> {
  if (command==='pack' && args.length===2) {
    const data=encodeImage(drawFixture(await readJson(args[0],MAX_FORM_BYTES)));
    await outputFile(args[1],data);
    print({output:args[1],bytes:data.length});
    return true;
  }
  if ((command==='inspect'||command==='layout') && args.length===1) {
    const source=await boundedFile(args[0],MAX_IMAGE_BYTES);
    if (command==='layout') {
      print(sectionLengths(source));
    } else {
      const {raster,...item}=decodeImage(source);
      print({...item,width:raster.width,height:raster.height});
    }
    return true;
  }
  if (command==='preview' && (args.length===2 || args.length===6)) {
    const image=decodeImage(await boundedFile(args[0],MAX_IMAGE_BYTES));
    const raster=args.length===2 ? image.raster : crop(image.raster,box(args.slice(2)));
    await outputFile(args[1],writePpm(raster));
    print({path:args[1],id:image.id,width:raster.width,height:raster.height,source:image.fingerprint});
    return true;
  }
  if (command==='sample' && args.length>=3 && args.length%2===1) {
    checkNumber((args.length-1)/2,'sample count',1,256);
    const points=[];
    for (let i=1;i<args.length;i+=2) {
      points.push({x:coordinate(args[i],'x'),y:coordinate(args[i+1],'y')});
    }
    print(sampleImage(await boundedFile(args[0],MAX_IMAGE_BYTES),points));
    return true;
  }
  if (command==='patch' && args.length===7) {
    const result=patchPreview(await boundedFile(args[0],MAX_IMAGE_BYTES),
      await boundedFile(args[1],MAX_IMAGE_BYTES),box(args.slice(3)));
    const {difference,...source}=result;
    await outputFile(args[2],writePpm(difference));
    print({...source,path:args[2]});
    return true;
  }
  if (command==='browse' && (args.length===2 || args.length===3 || args.length===7 || args.length===8)) {
    const factor=args.length>=3 ? coordinate(args[2],'factor',2) : 4;
    const region=args.length>=7 ? box(args.slice(3,7)) : undefined;
    const browseId=args.length===8 ? args[7] : undefined;
    const browse=makeBrowse(await boundedFile(args[0],MAX_IMAGE_BYTES),factor,region,browseId);
    const data=encodeBrowse(browse);
    await outputFile(args[1],data);
    print({output:args[1],id:browse.id,source:browse.source,factor:browse.factor,
      view:browse.view,width:browse.width,height:browse.height,bytes:data.length});
    return true;
  }
  if (command==='inspect-browse' && args.length===1) {
    const {raster,...item}=decodeBrowse(await boundedFile(args[0],MAX_BROWSE_BYTES));
    print({...item,width:raster.width,height:raster.height});
    return true;
  }
  return false;
}

async function managing(command:string,args:string[]):Promise<boolean> {
  if (command==='archive' && args.length>=3) {
    const catalogue=await readJson(args[0],MAX_FORM_BYTES);
    const notices=await readJson(args[1],MAX_FORM_BYTES);
    const files=await images(args.slice(3));
    const imageFiles=files.filter(bytes=>!bytes.subarray(0,4).equals(Buffer.from('SWBR')));
    reviewCatalogue(catalogue,notices,imageFiles);
    const data=collect(catalogue,notices,files);
    await outputFile(args[2],data);
    print({output:args[2],bytes:data.length});
    return true;
  }
  if (command==='index' && args.length===1) {
    print(archiveIndex(await boundedFile(args[0],MAX_ARCHIVE_BYTES)));
    return true;
  }
  if (command==='audit' && args.length===2) {
    const reviewed=await audit(args[0]);
    await outputFile(args[1],textFile(reviewed));
    print({output:args[1],source:reviewed.source,ready:reviewed.ready});
    return true;
  }
  if (command==='verify' && args.length===2) {
    const verified=verifyReview(await audit(args[0]),await readJson(args[1],MAX_ARCHIVE_BYTES));
    print(verified);
    if (!verified.ok) {
      process.exitCode=2;
    }
    return true;
  }
  return false;
}

async function consulting(command:string,args:string[]):Promise<boolean> {
  if (command==='shelf' && args.length===2) {
    print(arrangeShelf(await audit(args[0]),await readJson(args[1],MAX_FORM_BYTES)));
    return true;
  }
  if (command==='trace' && args.length===2) {
    print(traceImage(await audit(args[0]),args[1]));
    return true;
  }
  if (command==='summary' && args.length===1) {
    print(releaseSummary(await audit(args[0])));
    return true;
  }
  if (command==='product' && args.length===2) {
    print(productCard(await audit(args[0]),args[1]));
    return true;
  }
  if (command==='area' && args.length===4) {
    print(comparisonCard(await audit(args[0]),args[1],args[2],args[3]));
    return true;
  }
  if ((command==='display'||command==='issues'||command==='actions') && args.length===1) {
    const report=await audit(args[0]);
    print(command==='display' ? displayCards(report) : command==='issues' ? issueList(report) : nextActions(report));
    return true;
  }
  if ((command==='compare'||command==='equivalent') && args.length===2) {
    const before=await audit(args[0]);
    const after=await audit(args[1]);
    print(command==='compare' ? compareReports(before,after) : verifySameEvidence(before,after));
    return true;
  }
  if (command==='issue' && args.length>=2) {
    const released=issueRelease(await audit(args[0]),args.slice(2));
    await outputFile(args[1],textFile(released));
    print({output:args[1],seal:released.seal,count:released.entries.length});
    return true;
  }
  if (command==='recheck' && args.length===2) {
    const archive=openCollection(await boundedFile(args[0],MAX_ARCHIVE_BYTES));
    const verified=verifyRelease(reviewCatalogue(archive.catalogue,archive.notices,archive.packets),
      await readJson(args[1],MAX_FORM_BYTES));
    print(verified);
    if (!verified.ok) {
      process.exitCode=2;
    }
    return true;
  }
  if (command==='screen' && args.length===2) {
    const {report,memory}=await screenArchive(args[0]);
    await outputFile(args[1],textFile(report));
    print({output:args[1],source:report.source,shortlist:report.shortlist,
      held:report.products.filter(row=>row.result==='held').map(row=>row.id),
      damaged:report.damaged,memory});    return true;
  }
  if (command==='rescreen' && args.length===2) {
    const archive=openCollection(await boundedFile(args[0],MAX_ARCHIVE_BYTES));
    const verified=verifyTriage(archive.catalogue,archive.browsePackets,archive.packets,
      await readJson(args[1],MAX_FORM_BYTES));
    print(verified);
    if (!verified.ok) {
      process.exitCode=2;
    }
    return true;
  }
  if (command==='triage' && args.length===2) {
    const {report}=await screenArchive(args[0]);
    print(triageCard(report,args[1]));
    return true;
  }
  return false;
}

async function main([command,...args]:string[]) {
  if (!command || command==='--help') {
    print({usage:'npm start -- COMMAND',commands});
    return;
  }
  if (await editing(command,args) || await managing(command,args) || await consulting(command,args)) {
    return;
  }
  throw new EvidenceError('input','unknown command or incorrect argument count');
}

void main(process.argv.slice(2)).catch((err:unknown)=>{
  print(err instanceof EvidenceError ? {fault:err.fault,error:err.message,offset:err.position}
    : {fault:'io',error:err instanceof Error ? err.message : String(err)});
  process.exitCode=1;
});
