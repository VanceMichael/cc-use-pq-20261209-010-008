import { constants } from 'node:fs';
import { open, rename, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { decodeText, EvidenceError } from '../media/bytes.js';

export async function boundedFile(path:string,limit:number):Promise<Buffer> {
  const input=await open(path,constants.O_RDONLY|constants.O_NONBLOCK);
  try {
    const a=await input.stat();
    if (!a.isFile()) {
      throw new EvidenceError('input','input must be a regular file');
    }
    if (a.size>limit) {
      throw new EvidenceError('capacity','file exceeds command byte limit');
    }
    const bytes=Buffer.alloc(a.size);
    let offset=0;
    while (offset<bytes.length) {
      const result=await input.read(bytes,offset,bytes.length-offset,offset);
      if (!result.bytesRead) {
        throw new EvidenceError('conflict','input shrank while being read');
      }
      offset+=result.bytesRead;
    }
    const tail=await input.read(Buffer.alloc(1),0,1,offset);
    const b=await input.stat();
    if (tail.bytesRead || a.mtimeMs!==b.mtimeMs || a.ctimeMs!==b.ctimeMs) {
      throw new EvidenceError('conflict','input changed during read');
    }
    return bytes;
  } finally {
    await input.close();
  }
}

export async function readJson(path:string,limit:number):Promise<unknown> {
  const raw=decodeText(await boundedFile(path,limit),'JSON document');
  try {
    return JSON.parse(raw);
  } catch {
    throw new EvidenceError('format','invalid JSON document');
  }
}

export async function outputFile(path:string,value:Buffer|string):Promise<void> {
  const directory=dirname(path);
  const staging=join(directory,`.${basename(path)}.${randomBytes(8).toString('hex')}.tmp`);
  const file=await open(staging,'wx',0o600);
  try {
    try {
      await file.writeFile(value);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(staging,path);
    const dir=await open(directory,'r');
    try {
      await dir.sync();
    } finally {
      await dir.close();
    }
  } catch (err) {
    await unlink(staging).catch((cleanup:NodeJS.ErrnoException)=>{
      if (cleanup.code!=='ENOENT') {
        throw new AggregateError([err,cleanup],'write and staging cleanup failed');
      }
    });
    throw err;
  }
}

export const textFile=(data:unknown) => JSON.stringify(data,null,2)+'\n';
