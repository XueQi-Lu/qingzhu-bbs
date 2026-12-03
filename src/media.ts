/**
 * 用户图片的入口（M-B3.6）。
 *
 * 三件事：
 *   1. magic 嗅探：不信浏览器给的 Content-Type，也不收 SVG（能带脚本）。
 *   2. 剥元数据：JPEG 的 APP1/APP2/APP13/COM（EXIF/GPS/ICC/IPTC/注释）、
 *      PNG 的 tEXt/zTXt/iTXt/eXIf；WebP/GIF 先原样，README 标注。
 *   3. 存 R2：key 是随机 UUID + 扩展名，不含原文件名；D1 只存附件元数据。
 *
 * 2 MB 图在 Free 档 10 ms CPU 里是紧的：两道扫描只在真的发现元数据时才复制整张图，
 * 没有元数据的截图/PNG 直接返回原字节。实测值见 README 的 M-B3.6 记录。
 */

export interface ImageKind {
  mime: string;
  ext: 'jpg' | 'png' | 'webp' | 'gif';
}

export const MEDIA_LIMITS = {
  imageBytes: 2 * 1024 * 1024,
  /** multipart 整包上限：2 MB 图 + 文字 + 表单开销，留一倍余量。 */
  multipartBytes: 4 * 1024 * 1024,
} as const;

const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10] as const;
const JPEG_DROP = new Set([0xe1, 0xe2, 0xed, 0xfe]); // APP1 / APP2 / APP13 / COM
const PNG_DROP = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf']);

function hasPngSignature(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && PNG_SIG.every((b, i) => bytes[i] === b);
}

function readU32(bytes: Uint8Array, at: number): number {
  return ((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0;
}

function chunkType(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);
}

export function sniffImage(bytes: Uint8Array): ImageKind | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  if (hasPngSignature(bytes)) return { mime: 'image/png', ext: 'png' };
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return { mime: 'image/gif', ext: 'gif' };
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}

/** 先扫一遍，只有真的带元数据才复制；常见截图/无 EXIF 的图直接原样存。 */
function hasJpegMetadata(input: Uint8Array): boolean {
  let i = 2;
  while (i < input.length) {
    if (input[i] !== 0xff) return false;
    let j = i + 1;
    while (j < input.length && input[j] === 0xff) j += 1;
    if (j >= input.length) return false;
    const marker = input[j] as number;
    if (marker === 0xd9 || marker === 0xda) return false; // EOI / SOS 之后是图像数据
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i = j + 1;
      continue;
    }
    if (j + 2 >= input.length) return false;
    const len = (input[j + 1]! << 8) | input[j + 2]!;
    const end = j + 1 + len;
    if (len < 2 || end > input.length) return false;
    if (JPEG_DROP.has(marker)) return true;
    i = end;
  }
  return false;
}

export function stripJpegMetadata(input: Uint8Array): Uint8Array {
  if (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8 || !hasJpegMetadata(input)) return input;
  const out = new Uint8Array(input.length);
  let o = 0;
  const copy = (from: number, to: number): void => {
    out.set(input.subarray(from, to), o);
    o += to - from;
  };
  copy(0, 2);
  let i = 2;
  while (i < input.length) {
    if (input[i] !== 0xff) {
      copy(i, input.length);
      break;
    }
    let j = i + 1;
    while (j < input.length && input[j] === 0xff) j += 1;
    if (j >= input.length) {
      copy(i, input.length);
      break;
    }
    const marker = input[j] as number;
    if (marker === 0xd9 || marker === 0xda) {
      copy(i, input.length);
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      copy(i, j + 1);
      i = j + 1;
      continue;
    }
    if (j + 2 >= input.length) {
      copy(i, input.length);
      break;
    }
    const len = (input[j + 1]! << 8) | input[j + 2]!;
    const end = j + 1 + len;
    if (len < 2 || end > input.length) {
      copy(i, input.length);
      break;
    }
    if (!JPEG_DROP.has(marker)) copy(i, end);
    i = end;
  }
  return out.subarray(0, o);
}

function hasPngMetadata(input: Uint8Array): boolean {
  let i = 8;
  while (i + 12 <= input.length) {
    const len = readU32(input, i);
    const type = chunkType(input, i + 4);
    const end = i + 12 + len;
    if (end > input.length) return false;
    if (PNG_DROP.has(type)) return true;
    if (type === 'IEND') return false;
    i = end;
  }
  return false;
}

export function stripPngMetadata(input: Uint8Array): Uint8Array {
  if (!hasPngSignature(input) || !hasPngMetadata(input)) return input;
  const out = new Uint8Array(input.length);
  let o = 0;
  const copy = (from: number, to: number): void => {
    out.set(input.subarray(from, to), o);
    o += to - from;
  };
  copy(0, 8);
  let i = 8;
  while (i + 12 <= input.length) {
    const len = readU32(input, i);
    const type = chunkType(input, i + 4);
    const end = i + 12 + len;
    if (end > input.length) {
      copy(i, input.length);
      break;
    }
    if (!PNG_DROP.has(type)) copy(i, end);
    i = end;
    if (type === 'IEND') break;
  }
  if (i < input.length) copy(i, input.length);
  return out.subarray(0, o);
}

export function sanitizeImage(bytes: Uint8Array, mime: string): Uint8Array {
  if (mime === 'image/jpeg') return stripJpegMetadata(bytes);
  if (mime === 'image/png') return stripPngMetadata(bytes);
  return bytes; // WebP/GIF：先原样，README 标注
}

export interface StoredImage {
  key: string;
  mime: string;
  bytes: number;
}

export async function putImage(bucket: R2Bucket, bytes: Uint8Array, kind: ImageKind): Promise<StoredImage> {
  const clean = sanitizeImage(bytes, kind.mime);
  const key = `${crypto.randomUUID()}.${kind.ext}`;
  await bucket.put(key, clean, { httpMetadata: { contentType: kind.mime } });
  return { key, mime: kind.mime, bytes: clean.byteLength };
}
