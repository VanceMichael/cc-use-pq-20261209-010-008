import { createHash } from 'node:crypto';

export type Fault = 'format' | 'capacity' | 'input' | 'conflict' | 'missing';

export class EvidenceError extends Error {
  constructor(readonly fault: Fault, message: string, readonly position?: number) {
    super(message);
    this.name = 'EvidenceError';
  }
}

export function checkNumber(value: unknown, label: string, lo: number, hi: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < lo || value > hi) {
    throw new EvidenceError('input', `${label} must be an integer from ${lo} to ${hi}`);
  }
  return value;
}

export function checkKey(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(value)) {
    throw new EvidenceError('input', `${label} must be a lower-case identifier`);
  }
  return value;
}

export function checkLabel(value: unknown, label: string, maximum: number): string {
  if (typeof value !== 'string' || !value || value.trim() !== value ||
      Buffer.byteLength(value) > maximum || /[\p{Cc}\p{Cs}]/u.test(value)) {
    throw new EvidenceError('input', `${label} contains invalid text`);
  }
  return value;
}

export function checksum(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

const utf8 = new TextDecoder('utf8', { fatal:true, ignoreBOM:true });

export function decodeText(value: Uint8Array, label: string, position?: number) {
  try {
    return utf8.decode(value);
  } catch {
    throw new EvidenceError('format', `${label} is not valid UTF-8`, position);
  }
}

export class ByteRange {
  private cursor = 0;

  constructor(private readonly buffer: Buffer, readonly origin = 0) {}

  get offset(): number {
    return this.cursor + this.origin;
  }

  get available(): number {
    return this.buffer.length - this.cursor;
  }

  take(size: number): Buffer {
    if (!Number.isSafeInteger(size) || size < 0 || this.available < size) {
      throw new EvidenceError('format', 'field exceeds its enclosing record', this.offset);
    }
    const first = this.cursor;
    this.cursor += size;
    return this.buffer.subarray(first, this.cursor);
  }

  number(): number {
    return this.take(1)[0];
  }

  short(): number {
    return this.take(2).readUInt16BE();
  }

  word(): number {
    return this.take(4).readUInt32BE();
  }

  string(label: string, maximum: number): string {
    const start = this.offset;
    const size = this.number();
    if (!size || size > maximum) {
      throw new EvidenceError('format', `${label} violates the byte budget`, start);
    }
    return decodeText(this.take(size), label, start);
  }

  enclosed(size: number): ByteRange {
    const origin = this.offset;
    return new ByteRange(this.take(size), origin);
  }

  complete(): void {
    if (this.available) {
      throw new EvidenceError('format', 'unexpected bytes after record', this.offset);
    }
  }
}

export class ByteParts {
  private readonly parts: Buffer[] = [];
  private length = 0;

  constructor(private readonly budget: number) {}

  add(value: Buffer): void {
    if (this.length + value.length > this.budget) {
      throw new EvidenceError('capacity', 'encoded data exceeds byte budget');
    }
    this.parts.push(value);
    this.length += value.length;
  }

  byte(value: number): void {
    this.add(Buffer.of(checkNumber(value, 'byte', 0, 255)));
  }

  short(value: number): void {
    const bytes = Buffer.alloc(2);
    bytes.writeUInt16BE(checkNumber(value, 'u16', 0, 65535));
    this.add(bytes);
  }

  word(value: number): void {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32BE(checkNumber(value, 'u32', 0, 0xffffffff));
    this.add(bytes);
  }

  string(value: string, label: string, maximum: number): void {
    const encoded = Buffer.from(checkLabel(value, label, maximum));
    this.byte(encoded.length);
    this.add(encoded);
  }

  join(): Buffer {
    return Buffer.concat(this.parts, this.length);
  }
}
