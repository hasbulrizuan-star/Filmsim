import { orientLinearHdrBuffer } from './cropGeometry';
import { decodeUncompressedDng } from './dngDecoder';
import { analyzeSceneAndExposure } from './sceneMeter';
import {
  AutoBase,
  DEFAULT_AUTO_BASE,
  getEditHdrMaxEdgePx,
  getMaxEdgePx,
  getPreviewMaxEdgePx,
  LinearHdrBuffer,
  PhotoMetadata,
  RawSourceKind,
  SceneAnalysis,
  THUMB_MAX_EDGE_PX,
} from './types';

export const RAW_EXTENSIONS = [
  '.arw',
  '.dng',
  '.cr2',
  '.cr3',
  '.nef',
  '.raf',
  '.rw2',
  '.orf',
  '.pef',
];

export const RAW_MIME_TYPES = [
  'image/x-sony-arw',
  'image/x-adobe-dng',
  'image/dng',
  'image/x-canon-cr2',
  'image/x-canon-cr3',
  'image/x-nikon-nef',
  'image/x-olympus-orf',
  'image/x-panasonic-rw2',
  'image/x-fuji-raf',
  'image/x-pentax-pef',
  'image/x-dcraw',
  'image/x-raw',
  'image/raw',
];

const STANDARD_BROWSER_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp',
  'image/heic',
  'image/heif',
]);

export const ACCEPTED_FILE_TYPES =
  'image/*,.arw,.dng,.cr2,.cr3,.nef,.orf,.rw2,.raf,.pef';

/**
 * Android Chrome hides or greys out RAW files (.arw, .cr2, .cr3, .nef, .raf, etc.)
 * whenever an <input type="file"> sets accept="image/*,..." because Android's
 * Intent MIME filter ignores unknown file extensions and launches the Photo Picker.
 */
export function isAndroidBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent);
}

export function isRawFile(fileName: string, mimeType = ''): boolean {
  const lower = fileName.toLowerCase();
  if (RAW_EXTENSIONS.some((ext) => lower.endsWith(ext))) return true;
  const mime = mimeType.toLowerCase().trim();
  if (mime && RAW_MIME_TYPES.includes(mime)) return true;
  return false;
}

function looksLikeRawContainer(bytes: Uint8Array, mimeType = ''): boolean {
  if (bytes.length < 16) return false;
  const mime = mimeType.toLowerCase().trim();
  if (mime && STANDARD_BROWSER_MIMES.has(mime)) return false;

  // Fujifilm RAF: "FUJIFILMCCD-RAW"
  if (
    bytes[0] === 0x46 &&
    bytes[1] === 0x55 &&
    bytes[2] === 0x4a &&
    bytes[3] === 0x49 &&
    bytes[4] === 0x46 &&
    bytes[5] === 0x49 &&
    bytes[6] === 0x4c &&
    bytes[7] === 0x4d
  ) {
    return true;
  }

  // Panasonic RW2: "IIU\0"
  if (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x55 && bytes[3] === 0x00) {
    return true;
  }

  // Olympus ORF: "IIRO" or "IIRS"
  if (
    bytes[0] === 0x49 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x52 &&
    (bytes[3] === 0x4f || bytes[3] === 0x53)
  ) {
    return true;
  }

  // Canon CR3: ISO BMFF "ftypcrx " at offset 4
  if (
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70 &&
    bytes[8] === 0x63 &&
    bytes[9] === 0x72 &&
    bytes[10] === 0x78
  ) {
    return true;
  }

  // TIFF-based RAWs (ARW, DNG, CR2, NEF, PEF) when filename/MIME was stripped by Android
  const isTiffLe = bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00;
  const isTiffBe = bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a;
  if (isTiffLe || isTiffBe) {
    return true;
  }

  return false;
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function readExifOrientation(buffer: ArrayBuffer): number {
  try {
    const view = new DataView(buffer);
    if (view.byteLength < 12) return 1;

    const firstTwo = view.getUint16(0, false);
    if (firstTwo === 0x4949 || firstTwo === 0x4d4d) {
      return readTiffOrientation(view, 0);
    }

    if (firstTwo !== 0xffd8) return 1;

    let offset = 2;
    while (offset + 4 < view.byteLength) {
      const marker = view.getUint16(offset, false);
      offset += 2;
      if (marker === 0xffe1) {
        if (offset + 8 > view.byteLength) break;
        const header = view.getUint32(offset + 2, false);
        if (header === 0x45786966) {
          return readTiffOrientation(view, offset + 8);
        }
      } else if ((marker & 0xff00) !== 0xff00) {
        break;
      } else if (marker === 0xffda || marker === 0xffd9) {
        break;
      }
      const size = view.getUint16(offset, false);
      if (size < 2) break;
      offset += size;
    }
  } catch {
    // Ignore malformed EXIF
  }
  return 1;
}

function readTiffOrientation(view: DataView, tiffStart: number): number {
  if (tiffStart + 8 > view.byteLength) return 1;
  const byteOrder = view.getUint16(tiffStart, false);
  const little = byteOrder === 0x4949;
  if (!little && byteOrder !== 0x4d4d) return 1;
  const firstIfdOffset = view.getUint32(tiffStart + 4, little);
  const ifdStart = tiffStart + firstIfdOffset;
  if (ifdStart + 2 > view.byteLength) return 1;

  const entries = view.getUint16(ifdStart, little);
  for (let i = 0; i < entries; i++) {
    const entry = ifdStart + 2 + i * 12;
    if (entry + 12 > view.byteLength) break;
    const tag = view.getUint16(entry, little);
    if (tag === 0x0112) {
      const val = view.getUint16(entry + 8, little);
      return val >= 1 && val <= 8 ? val : 1;
    }
  }
  return 1;
}

function readTiffAscii(view: DataView, tiffStart: number, entry: number, little: boolean): string {
  const count = view.getUint32(entry + 4, little);
  if (count <= 0 || count > 256) return '';
  const pos = count <= 4 ? entry + 8 : tiffStart + view.getUint32(entry + 8, little);
  if (pos < 0 || pos + count > view.byteLength) return '';
  let out = '';
  for (let i = 0; i < count; i++) {
    const ch = view.getUint8(pos + i);
    if (ch === 0) break;
    if (ch >= 32 && ch <= 126) out += String.fromCharCode(ch);
  }
  return out.trim();
}

function readTiffRational(view: DataView, tiffStart: number, entry: number, little: boolean): number | null {
  const offset = tiffStart + view.getUint32(entry + 8, little);
  if (offset < 0 || offset + 8 > view.byteLength) return null;
  const num = view.getUint32(offset, little);
  const den = view.getUint32(offset + 4, little);
  if (!den) return null;
  return num / den;
}

function readTiffShort(view: DataView, entry: number, little: boolean): number {
  return view.getUint16(entry + 8, little);
}

function formatShutterSpeed(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  if (sec >= 0.5) {
    return sec >= 10 ? `${Math.round(sec)}s` : `${Number(sec.toFixed(1))}s`;
  }
  const denom = Math.round(1 / sec);
  return denom > 0 ? `1/${denom}s` : `${sec.toFixed(2)}s`;
}

function formatExifDate(raw: string): string {
  const m = raw.match(/^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2})/);
  if (!m) return raw;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mo = Number(m[2]);
  const monLabel = mo >= 1 && mo <= 12 ? months[mo - 1] : m[2];
  return `${monLabel} ${Number(m[3])}, ${m[1]} · ${m[4]}:${m[5]}`;
}

function readExifMetadataFromTiff(view: DataView, tiffStart: number, out: PhotoMetadata): void {
  if (tiffStart + 8 > view.byteLength) return;
  const byteOrder = view.getUint16(tiffStart, false);
  const little = byteOrder === 0x4949;
  if (!little && byteOrder !== 0x4d4d) return;

  const firstIfdOffset = view.getUint32(tiffStart + 4, little);
  const ifdStart = tiffStart + firstIfdOffset;
  if (ifdStart + 2 > view.byteLength) return;

  let make = '';
  let model = '';
  let exifIfdOffset = 0;
  let fallbackDate = '';

  const entries = Math.min(256, view.getUint16(ifdStart, little));
  for (let i = 0; i < entries; i++) {
    const entry = ifdStart + 2 + i * 12;
    if (entry + 12 > view.byteLength) break;
    const tag = view.getUint16(entry, little);
    if (tag === 0x010f) make = readTiffAscii(view, tiffStart, entry, little);
    else if (tag === 0x0110) model = readTiffAscii(view, tiffStart, entry, little);
    else if (tag === 0x0132) fallbackDate = readTiffAscii(view, tiffStart, entry, little);
    else if (tag === 0x8769) exifIfdOffset = view.getUint32(entry + 8, little);
  }

  if (model && make) {
    out.camera = model.toLowerCase().startsWith(make.toLowerCase()) ? model : `${make} ${model}`;
  } else if (model || make) {
    out.camera = model || make;
  }

  if (exifIfdOffset > 0) {
    const exStart = tiffStart + exifIfdOffset;
    if (exStart + 2 <= view.byteLength) {
      const exEntries = Math.min(256, view.getUint16(exStart, little));
      for (let i = 0; i < exEntries; i++) {
        const entry = exStart + 2 + i * 12;
        if (entry + 12 > view.byteLength) break;
        const tag = view.getUint16(entry, little);
        const type = view.getUint16(entry + 2, little);
        if (tag === 0x829a && type === 5) {
          const val = readTiffRational(view, tiffStart, entry, little);
          if (val !== null) out.shutter = formatShutterSpeed(val);
        } else if (tag === 0x829d && type === 5) {
          const val = readTiffRational(view, tiffStart, entry, little);
          if (val !== null && val > 0 && val < 64) {
            out.aperture = `f/${val >= 10 ? val.toFixed(0) : Number(val.toFixed(1))}`;
          }
        } else if (tag === 0x8827 && (type === 3 || type === 4)) {
          const val = type === 3 ? readTiffShort(view, entry, little) : view.getUint32(entry + 8, little);
          if (val > 0 && val < 1000000) out.iso = `ISO ${val}`;
        } else if (tag === 0x920a && type === 5) {
          const val = readTiffRational(view, tiffStart, entry, little);
          if (val !== null && val > 0 && val < 2000) {
            out.focalLength = `${val >= 10 ? Math.round(val) : Number(val.toFixed(1))}mm`;
          }
        } else if (tag === 0x9003 && type === 2) {
          const dt = readTiffAscii(view, tiffStart, entry, little);
          if (dt) out.dateTaken = formatExifDate(dt);
        } else if (tag === 0xa434 && type === 2) {
          const lens = readTiffAscii(view, tiffStart, entry, little);
          if (lens) out.lens = lens;
        }
      }
    }
  }

  if (!out.dateTaken && fallbackDate) {
    out.dateTaken = formatExifDate(fallbackDate);
  }
}

export function readExifMetadata(
  buffer: ArrayBuffer,
  fileName: string,
  fileSizeBytes: number,
): PhotoMetadata {
  const dotIdx = fileName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? fileName.slice(dotIdx + 1).toUpperCase() : '';
  const meta: PhotoMetadata = {
    format: ext === 'JPEG' ? 'JPG' : ext || undefined,
    fileSizeBytes: fileSizeBytes > 0 ? fileSizeBytes : undefined,
  };

  try {
    const view = new DataView(buffer);
    if (view.byteLength < 12) return meta;
    const firstTwo = view.getUint16(0, false);
    if (firstTwo === 0x4949 || firstTwo === 0x4d4d) {
      readExifMetadataFromTiff(view, 0, meta);
      return meta;
    }
    if (firstTwo !== 0xffd8) return meta;
    let offset = 2;
    while (offset + 4 < view.byteLength) {
      const marker = view.getUint16(offset, false);
      offset += 2;
      if (marker === 0xffe1) {
        if (offset + 8 > view.byteLength) break;
        const header = view.getUint32(offset + 2, false);
        if (header === 0x45786966) {
          readExifMetadataFromTiff(view, offset + 8, meta);
          break;
        }
      } else if ((marker & 0xff00) !== 0xff00 || marker === 0xffda || marker === 0xffd9) {
        break;
      }
      const size = view.getUint16(offset, false);
      if (size < 2) break;
      offset += size;
    }
  } catch {
    // Ignore malformed EXIF metadata
  }
  return meta;
}

interface JpegCandidate {
  offset: number;
  length: number;
  pixels: number;
}

function peekJpegPixels(bytes: Uint8Array, start: number, maxLen: number): number {
  const end = Math.min(bytes.length, start + maxLen, start + 524288);
  let i = start + 2;
  while (i + 1 < end) {
    if (bytes[i] !== 0xff) {
      i++;
      continue;
    }
    // Skip JPEG fill bytes (0xFF 0xFF ...)
    while (i + 1 < end && bytes[i + 1] === 0xff) {
      i++;
    }
    if (i + 1 >= end) break;
    const marker = bytes[i + 1];
    // Start of Scan reached: stop header inspection so entropy bytes cannot trigger false SOF3
    if (marker === 0xda || marker === 0xd9) {
      break;
    }
    if (marker === 0x00 || marker === 0x01 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    // SOF3/SOF7/SOF11/SOF15 are Lossless JPEG streams used inside RAWs — browsers cannot decode them
    if (marker === 0xc3 || marker === 0xc7 || marker === 0xcb || marker === 0xcf) {
      return -1;
    }
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (i + 9 > end) break;
      const h = (bytes[i + 5] << 8) | bytes[i + 6];
      const w = (bytes[i + 7] << 8) | bytes[i + 8];
      return w > 0 && h > 0 ? w * h : 0;
    }
    if (i + 4 > end) break;
    const segLen = (bytes[i + 2] << 8) | bytes[i + 3];
    if (segLen < 2) break;
    i += 2 + segLen;
  }
  return 0;
}

/**
 * Walks JPEG segments cleanly by length (skipping nested APP1 thumbnails safely)
 * and locates the real EOI (0xFF 0xD9) after Start of Scan (0xFF 0xDA).
 */
function findJpegEnd(bytes: Uint8Array, start: number): number {
  const len = bytes.length;
  if (!isJpegAt(bytes, start)) return -1;
  let i = start + 2;
  let sawSof = false;
  let sawSos = false;

  while (i + 1 < len) {
    if (bytes[i] !== 0xff) return -1;
    while (i + 1 < len && bytes[i + 1] === 0xff) i++;
    if (i + 1 >= len) return -1;
    const marker = bytes[i + 1];

    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    if (marker === 0xd9) {
      return sawSof ? i + 2 : -1;
    }
    if (marker === 0xc3 || marker === 0xc7 || marker === 0xcb || marker === 0xcf) {
      return -1;
    }
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (i + 9 > len) return -1;
      const h = (bytes[i + 5] << 8) | bytes[i + 6];
      const w = (bytes[i + 7] << 8) | bytes[i + 8];
      if (w === 0 || h === 0) return -1;
      sawSof = true;
    }
    if (marker === 0xda) {
      if (!sawSof || i + 4 > len) return -1;
      const sosLen = (bytes[i + 2] << 8) | bytes[i + 3];
      if (sosLen < 2 || i + 2 + sosLen >= len) return -1;
      i += 2 + sosLen;
      sawSos = true;
      break;
    }
    if (i + 4 > len) return -1;
    const segLen = (bytes[i + 2] << 8) | bytes[i + 3];
    if (segLen < 2 || i + 2 + segLen > len) return -1;
    i += 2 + segLen;
  }

  if (!sawSos) return -1;

  // Entropy-coded scan: skip byte-stuffed 0xFF 0x00 and restart markers 0xFF 0xD0..D7
  while (i + 1 < len) {
    if (bytes[i] !== 0xff) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < len && bytes[j] === 0xff) j++;
    if (j >= len) break;
    const m = bytes[j];
    if (m === 0x00 || (m >= 0xd0 && m <= 0xd7)) {
      i = j + 1;
      continue;
    }
    if (m === 0xd9) {
      return j + 1;
    }
    if (m === 0xda) {
      // Progressive JPEG additional scan header
      if (j + 3 > len) break;
      const segLen = (bytes[j + 1] << 8) | bytes[j + 2];
      if (segLen < 2) break;
      i = j + 1 + segLen;
      continue;
    }
    i = j + 1;
  }
  return -1;
}

function isJpegAt(bytes: Uint8Array, offset: number): boolean {
  return (
    offset >= 0 &&
    offset + 3 < bytes.length &&
    bytes[offset] === 0xff &&
    bytes[offset + 1] === 0xd8 &&
    bytes[offset + 2] === 0xff
  );
}

export function extractEmbeddedJpegCandidates(buffer: ArrayBuffer): Blob[] {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const candidates: JpegCandidate[] = [];
  const seenOffsets = new Set<number>();

  const addCandidate = (offset: number, length: number) => {
    if (offset < 0 || offset >= bytes.length || seenOffsets.has(offset)) return;
    if (!isJpegAt(bytes, offset)) return;
    let effectiveLen = length;
    if (effectiveLen <= 0 || offset + effectiveLen > bytes.length) {
      const endPos = findJpegEnd(bytes, offset);
      if (endPos <= offset) return;
      effectiveLen = endPos - offset;
    }
    if (effectiveLen < 4096 || offset + effectiveLen > bytes.length) return;
    const pixels = peekJpegPixels(bytes, offset, effectiveLen);
    // Reject Lossless JPEG streams that browser decoders cannot render
    if (pixels < 0) return;
    seenOffsets.add(offset);
    candidates.push({ offset, length: effectiveLen, pixels });
  };

  if (
    bytes.length > 0x60 &&
    bytes[0] === 0x46 &&
    bytes[1] === 0x55 &&
    bytes[2] === 0x4a &&
    bytes[3] === 0x49
  ) {
    const jpgOffset = view.getUint32(0x54, false);
    const jpgLength = view.getUint32(0x58, false);
    addCandidate(jpgOffset, jpgLength);
  }

  const visitedIfds = new Set<number>();
  const walkIfd = (tiffStart: number, ifdRelOffset: number, little: boolean) => {
    const ifdStart = tiffStart + ifdRelOffset;
    if (ifdRelOffset <= 0 || ifdStart + 2 > view.byteLength || visitedIfds.has(ifdStart)) {
      return;
    }
    visitedIfds.add(ifdStart);

    const count = view.getUint16(ifdStart, little);
    let jpgOffset = -1;
    let jpgLength = -1;
    let stripOffset = -1;
    let stripBytes = -1;
    let tileOffset = -1;
    let tileBytes = -1;
    let compression = 0;
    const subIfds: number[] = [];

    for (let i = 0; i < count; i++) {
      const entry = ifdStart + 2 + i * 12;
      if (entry + 12 > view.byteLength) break;
      const tag = view.getUint16(entry, little);
      const type = view.getUint16(entry + 2, little);
      const num = view.getUint32(entry + 4, little);

      const readVal = (): number => {
        if (type === 3 && num === 1) return view.getUint16(entry + 8, little);
        return view.getUint32(entry + 8, little);
      };

      if (tag === 0x0103) compression = readVal();
      else if (tag === 0x0201) jpgOffset = readVal();
      else if (tag === 0x0202) jpgLength = readVal();
      else if (tag === 0x0111 && num === 1) stripOffset = readVal();
      else if (tag === 0x0117 && num === 1) stripBytes = readVal();
      else if (tag === 0x0144 && num === 1) tileOffset = readVal();
      else if (tag === 0x0145 && num === 1) tileBytes = readVal();
      else if (tag === 0x002e && num > 4096) {
        const off = view.getUint32(entry + 8, little);
        addCandidate(tiffStart + off, num);
      } else if (tag === 0x014a) {
        if (num === 1) {
          subIfds.push(readVal());
        } else if (num > 1 && num < 32) {
          const listOff = tiffStart + view.getUint32(entry + 8, little);
          for (let s = 0; s < num; s++) {
            if (listOff + (s + 1) * 4 <= view.byteLength) {
              subIfds.push(view.getUint32(listOff + s * 4, little));
            }
          }
        }
      } else if (tag === 0x8769) {
        subIfds.push(readVal());
      }
    }

    if (jpgOffset >= 0) {
      addCandidate(tiffStart + jpgOffset, jpgLength);
    }
    if ((compression === 6 || compression === 7 || compression === 34892) && stripOffset >= 0 && stripBytes > 0) {
      addCandidate(tiffStart + stripOffset, stripBytes);
    }
    if ((compression === 6 || compression === 7 || compression === 34892) && tileOffset >= 0 && tileBytes > 0) {
      addCandidate(tiffStart + tileOffset, tileBytes);
    }

    for (const sub of subIfds) {
      walkIfd(tiffStart, sub, little);
    }

    const nextOffPos = ifdStart + 2 + count * 12;
    if (nextOffPos + 4 <= view.byteLength) {
      const nextIfd = view.getUint32(nextOffPos, little);
      if (nextIfd > 0) {
        walkIfd(tiffStart, nextIfd, little);
      }
    }
  };

  if (bytes.length > 16) {
    const bo = view.getUint16(0, false);
    if (bo === 0x4949 || bo === 0x4d4d) {
      const little = bo === 0x4949;
      const firstIfd = view.getUint32(4, little);
      walkIfd(0, firstIfd, little);
    }
  }

  // Fallback full-file segment-aware scan if IFDs had no JPEG or only a small thumbnail
  if (candidates.length === 0 || candidates.every((c) => c.pixels < 1600 * 1000)) {
    let i = 0;
    const len = bytes.length;
    while (i + 4 < len) {
      if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
        let mOff = i + 3;
        while (mOff < len && bytes[mOff] === 0xff) mOff++;
        const marker4 = mOff < len ? bytes[mOff] : 0;
        if (
          (marker4 >= 0xe0 && marker4 <= 0xef) ||
          marker4 === 0xdb ||
          marker4 === 0xc4 ||
          marker4 === 0xdd ||
          marker4 === 0xfe ||
          marker4 === 0xc0 ||
          marker4 === 0xc1 ||
          marker4 === 0xc2
        ) {
          const endPos = findJpegEnd(bytes, i);
          if (endPos > i + 4096) {
            addCandidate(i, endPos - i);
            i = endPos;
            continue;
          }
        }
      }
      i++;
    }
  }

  if (candidates.length === 0) return [];

  candidates.sort((a, b) => {
    if (b.pixels !== a.pixels) return b.pixels - a.pixels;
    return b.length - a.length;
  });

  return candidates.map(
    (c) =>
      new Blob([bytes.subarray(c.offset, c.offset + c.length)], {
        type: 'image/jpeg',
      }),
  );
}

export function extractBestEmbeddedJpeg(buffer: ArrayBuffer): Blob | null {
  return extractEmbeddedJpegCandidates(buffer)[0] ?? null;
}

function drawOriented(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  maxEdge: number,
  orientation: number,
): HTMLCanvasElement {
  const swapped = orientation >= 5 && orientation <= 8;
  const orientedW = swapped ? srcH : srcW;
  const orientedH = swapped ? srcW : srcH;

  const scale = Math.min(1, maxEdge / Math.max(orientedW, orientedH));
  const outW = Math.max(1, Math.round(orientedW * scale));
  const outH = Math.max(1, Math.round(orientedH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.save();
  switch (orientation) {
    case 2:
      ctx.transform(-1, 0, 0, 1, outW, 0);
      break;
    case 3:
      ctx.transform(-1, 0, 0, -1, outW, outH);
      break;
    case 4:
      ctx.transform(1, 0, 0, -1, 0, outH);
      break;
    case 5:
      ctx.transform(0, 1, 1, 0, 0, 0);
      break;
    case 6:
      ctx.transform(0, 1, -1, 0, outW, 0);
      break;
    case 7:
      ctx.transform(0, -1, -1, 0, outW, outH);
      break;
    case 8:
      ctx.transform(0, -1, 1, 0, 0, outH);
      break;
    default:
      break;
  }

  const drawW = swapped ? outH : outW;
  const drawH = swapped ? outW : outH;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, drawW, drawH);
  ctx.restore();

  return canvas;
}

async function decodeBlobToSource(
  blob: Blob,
): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  orientationHandled: boolean;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      return {
        source: bmp,
        width: bmp.width,
        height: bmp.height,
        orientationHandled: true,
        cleanup: () => bmp.close(),
      };
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth,
        height: img.naturalHeight,
        orientationHandled: false,
        cleanup: () => URL.revokeObjectURL(url),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Unsupported or corrupted image file.'));
    };
    img.src = url;
  });
}

export function computeAutoBase(previewCanvas: HTMLCanvasElement): AutoBase {
  const sampleEdge = 256;
  const scale = Math.min(1, sampleEdge / Math.max(previewCanvas.width, previewCanvas.height));
  const w = Math.max(8, Math.round(previewCanvas.width * scale));
  const h = Math.max(8, Math.round(previewCanvas.height * scale));

  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { ...DEFAULT_AUTO_BASE, wbGain: [1, 1, 1] };

  ctx.drawImage(previewCanvas, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);

  const bins = 1024;
  const hist = new Uint32Array(bins);
  let total = 0;

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let neutralWeightSum = 0;

  for (let i = 0; i < data.length; i += 4) {
    const r = srgbToLinear(data[i] / 255);
    const g = srgbToLinear(data[i + 1] / 255);
    const b = srgbToLinear(data[i + 2] / 255);

    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const bin = Math.min(bins - 1, Math.max(0, Math.floor(luma * (bins - 1))));
    hist[bin]++;
    total++;

    if (luma > 0.03 && luma < 0.88) {
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const chroma = maxC > 0 ? (maxC - minC) / maxC : 0;
      const weight = 1 / (1 + chroma * 6);
      sumR += r * weight;
      sumG += g * weight;
      sumB += b * weight;
      neutralWeightSum += weight;
    }
  }

  tmp.width = 0;
  tmp.height = 0;

  if (total === 0) return { ...DEFAULT_AUTO_BASE, wbGain: [1, 1, 1] };

  const percentile = (p: number): number => {
    const target = total * p;
    let acc = 0;
    for (let i = 0; i < bins; i++) {
      acc += hist[i];
      if (acc >= target) return i / (bins - 1);
    }
    return 1;
  };

  const p05 = percentile(0.05);
  const p50 = Math.max(0.015, percentile(0.5));
  const p98 = Math.max(0.05, percentile(0.98));

  const idealEv = Math.log2(0.18 / p50) * 0.6;
  const maxSafeEv = Math.log2(0.94 / p98);
  const ev = Math.max(-0.85, Math.min(1.6, Math.min(idealEv, maxSafeEv + 0.15)));

  let wbGain: [number, number, number] = [1, 1, 1];
  if (neutralWeightSum > 10) {
    const avgR = sumR / neutralWeightSum;
    const avgG = sumG / neutralWeightSum;
    const avgB = sumB / neutralWeightSum;
    const avgL = (avgR + avgG + avgB) / 3;
    const rawGainR = Math.max(0.75, Math.min(1.3, avgL / Math.max(0.005, avgR)));
    const rawGainG = Math.max(0.85, Math.min(1.15, avgL / Math.max(0.005, avgG)));
    const rawGainB = Math.max(0.75, Math.min(1.3, avgL / Math.max(0.005, avgB)));
    wbGain = [
      1 + (rawGainR - 1) * 0.45,
      1 + (rawGainG - 1) * 0.45,
      1 + (rawGainB - 1) * 0.45,
    ];
  }

  const shadowLift = p05 < 0.018 ? 0.22 : p05 < 0.04 ? 0.12 : 0.06;
  const projectedP98 = p98 * Math.pow(2, ev);
  const highlightRecovery = projectedP98 > 0.86 ? Math.min(0.38, (projectedP98 - 0.78) * 1.0) : 0.08;

  return {
    ev: Number(ev.toFixed(2)),
    wbGain,
    warmth: 0,
    shadowLift: Number(shadowLift.toFixed(2)),
    highlightRecovery: Number(highlightRecovery.toFixed(2)),
  };
}

export interface DecodedPhotoResult {
  isRaw: boolean;
  rawSource: RawSourceKind;
  exportBlob?: Blob;
  linearPreview?: LinearHdrBuffer;
  originalWidth: number;
  originalHeight: number;
  width: number;
  height: number;
  wasClamped: boolean;
  isBelowHd: boolean;
  thumbUrl: string;
  previewCanvas: HTMLCanvasElement;
  metadata?: PhotoMetadata;
  autoBase: AutoBase;
  sceneAnalysis: SceneAnalysis;
}

/**
 * Decodes an uncompressed RAW/DNG file directly into full-resolution linear floating-point
 * RGBA data (up to adaptive getMaxEdgePx()) with ZERO 8-bit JPEG compression or early highlight clipping.
 */
export async function decodeRawLinearFullRes(file: File): Promise<LinearHdrBuffer | null> {
  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    return null;
  }
  const headerOri = readExifOrientation(buffer);
  const fullCap = getMaxEdgePx();
  const candidates = fullCap > 4096 ? [fullCap, 4096] : [fullCap];
  for (const edge of candidates) {
    try {
      const attempt = decodeUncompressedDng(buffer, {
        maxEdge: edge,
        linearOnly: true,
      });
      const res = attempt.result;
      if (!res?.linear) return null;
      const effOri = res.orientation || headerOri;
      return effOri > 1 ? orientLinearHdrBuffer(res.linear, effOri) : res.linear;
    } catch {
      // Likely RangeError / OOM allocating a very large Float32Array; retry lower cap if available
    }
  }
  return null;
}

type LibRawDecodedImage = {
  width?: number;
  height?: number;
  colors?: number;
  data?: Uint8Array | Uint8ClampedArray;
};

type LibRawInstance = {
  open: (data: Uint8Array, opts: Record<string, unknown>) => Promise<void>;
  imageData: () => Promise<LibRawDecodedImage | null>;
  dispose?: () => Promise<void> | void;
  close?: () => Promise<void> | void;
  _libraw?: {
    delete?: () => void;
    isDeleted?: () => boolean;
  };
};

type LibRawModule = { default?: new () => LibRawInstance };

const libRawModuleCache = new Map<string, Promise<LibRawModule | null>>();

export function getLibRawCandidateUrls(): string[] {
  const urls: string[] = [];
  const baseUri =
    typeof document !== 'undefined' && document.baseURI
      ? document.baseURI
      : typeof location !== 'undefined'
        ? location.href
        : '';

  const isIsolated =
    typeof self !== 'undefined' &&
    self.crossOriginIsolated === true &&
    typeof SharedArrayBuffer === 'function';

  // 1. Threaded libraw-wasm (1.6.0+) — newer cameras (A6700, A7C II, A7R V, ZV-E10 II, etc.)
  //    Requires crossOriginIsolated (COOP/COEP) for SharedArrayBuffer + pthread Worker.
  if (isIsolated && baseUri) {
    try {
      urls.push(new URL('libraw-wasm-mt/index.js', baseUri).href);
    } catch {
      // Ignore malformed baseURI
    }
  }

  // 2. Single-threaded offline libraw-wasm (1.0.5) — zero headers, works in APK/EXE/web iframe.
  //    Resolve against document.baseURI so Vite's dist/assets/ output does not 404 on ./libraw-wasm/.
  if (baseUri) {
    try {
      urls.push(new URL('libraw-wasm/index.js', baseUri).href);
    } catch {
      // Ignore malformed baseURI
    }
  } else {
    urls.push('./libraw-wasm/index.js');
  }

  // 3. Online CDN fallback pinned to single-threaded 1.0.5 (no cross-origin Worker SecurityError).
  if (typeof navigator === 'undefined' || navigator.onLine !== false) {
    urls.push('https://cdn.jsdelivr.net/npm/libraw-wasm@1.0.5/dist/index.js');
  }

  return urls;
}

function loadLibRawModule(url: string): Promise<LibRawModule | null> {
  const cached = libRawModuleCache.get(url);
  if (cached) return cached;

  const isRemote = /^https?:/i.test(url) && (typeof location === 'undefined' || !url.startsWith(location.origin));
  const loader = (async (): Promise<LibRawModule | null> => {
    try {
      const mod = isRemote
        ? await Promise.race([
            import(/* @vite-ignore */ url) as Promise<LibRawModule>,
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 20000)),
          ])
        : await (import(/* @vite-ignore */ url) as Promise<LibRawModule>);
      if (mod && typeof mod.default === 'function') {
        return mod;
      }
      console.warn('[FilmSim RAW] LibRaw module loaded without default constructor:', url);
      return null;
    } catch (err) {
      console.warn('[FilmSim RAW] Failed to load LibRaw module:', url, err);
      return null;
    }
  })();

  // Cache successes permanently; allow retrying transient remote failures later.
  libRawModuleCache.set(url, loader);
  loader.then((res) => {
    if (!res && isRemote) {
      libRawModuleCache.delete(url);
    }
  });
  return loader;
}

async function disposeLibRawInstance(raw: LibRawInstance | null): Promise<void> {
  if (!raw) return;
  try {
    if (typeof raw.dispose === 'function') {
      await raw.dispose();
      return;
    }
    if (typeof raw.close === 'function') {
      await raw.close();
      return;
    }
    if (raw._libraw && typeof raw._libraw.delete === 'function') {
      if (typeof raw._libraw.isDeleted !== 'function' || !raw._libraw.isDeleted()) {
        raw._libraw.delete();
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}

function rasterizeLibRawImage(
  img: LibRawDecodedImage,
  targetMaxEdge?: number,
): HTMLCanvasElement | null {
  if (!img || !img.width || !img.height || !img.data || img.data.length === 0) {
    return null;
  }

  // Scale directly into target edge cap (or adaptive cap: 4K mobile web, 6K-12K native) while copying
  const cap = targetMaxEdge && targetMaxEdge > 0 ? Math.min(targetMaxEdge, getMaxEdgePx()) : getMaxEdgePx();
  const srcW = img.width;
  const srcH = img.height;
  const scale = Math.min(1, cap / Math.max(srcW, srcH));
  const outW = Math.max(1, Math.round(srcW * scale));
  const outH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const rgba = ctx.createImageData(outW, outH);
  const src = img.data;
  const dst = rgba.data;
  const channels = img.colors === 4 || src.length >= srcW * srcH * 4 ? 4 : 3;

  // Fast path: 1:1 RGBA copy
  if (scale === 1 && channels === 4) {
    const pixelCount = outW * outH;
    for (let i = 0; i < pixelCount; i++) {
      const idx = i * 4;
      dst[idx] = src[idx];
      dst[idx + 1] = src[idx + 1];
      dst[idx + 2] = src[idx + 2];
      dst[idx + 3] = 255;
    }
    ctx.putImageData(rgba, 0, 0);
    return canvas;
  }

  // Precompute horizontal source offsets once — removes Math.floor/Math.min/division from inner loop
  const scaleInv = 1 / scale;
  const sxOffsets = new Uint32Array(outW);
  const maxSx = srcW - 1;
  for (let ox = 0; ox < outW; ox++) {
    const sx = (ox * scaleInv) | 0;
    sxOffsets[ox] = (sx < maxSx ? sx : maxSx) * channels;
  }

  const maxSy = srcH - 1;
  const srcRowStride = srcW * channels;
  let di = 0;
  for (let oy = 0; oy < outH; oy++) {
    const sy = (oy * scaleInv) | 0;
    const sRowOff = (sy < maxSy ? sy : maxSy) * srcRowStride;
    for (let ox = 0; ox < outW; ox++) {
      const si = sRowOff + sxOffsets[ox];
      dst[di] = src[si];
      dst[di + 1] = src[si + 1];
      dst[di + 2] = src[si + 2];
      dst[di + 3] = 255;
      di += 4;
    }
  }
  ctx.putImageData(rgba, 0, 0);
  return canvas;
}

async function tryLibRawDecode(
  buffer: ArrayBuffer,
  targetMaxEdge?: number,
  preferHalfSize = false,
): Promise<HTMLCanvasElement | null> {
  const candidates = getLibRawCandidateUrls();
  // When exporting <=2048px, halfSize 2x2 superpixel demosaic yields ~3000px+ on modern cameras
  // while running ~3-4x faster and using ~4x less RAM.
  const modes: Array<{ halfSize: boolean }> = preferHalfSize
    ? [{ halfSize: true }, { halfSize: false }]
    : [{ halfSize: false }, { halfSize: true }];

  for (const url of candidates) {
    const mod = await loadLibRawModule(url);
    if (!mod || typeof mod.default !== 'function') continue;
    const LibRaw = mod.default;

    for (const mode of modes) {
      let raw: LibRawInstance | null = null;
      try {
        raw = new LibRaw();
        // Always copy buffer so Worker transfers (libraw-wasm 1.6+) cannot detach caller's ArrayBuffer.
        await raw.open(new Uint8Array(buffer.slice(0)), {
          useCameraWb: true,
          outputColor: 1,
          outputBps: 8,
          noAutoBright: true,
          halfSize: mode.halfSize,
        });
        const img = await raw.imageData();
        const canvas = img ? rasterizeLibRawImage(img, targetMaxEdge) : null;
        if (canvas) {
          return canvas;
        }
        console.warn('[FilmSim RAW] Empty LibRaw output:', { url, halfSize: mode.halfSize });
      } catch (err) {
        console.warn('[FilmSim RAW] LibRaw decode attempt failed:', { url, halfSize: mode.halfSize }, err);
      } finally {
        await disposeLibRawInstance(raw);
      }
    }
  }

  return null;
}

/**
 * Fast direct RAW decode for batch export: returns an already-resized HTMLCanvasElement
 * with no intermediate JPEG encode/decode round-trip and no preview/thumbnail rebuild.
 * Uses fast half-size demosaic automatically when targetMaxEdge <= 2048px.
 */
export async function decodeRawCanvasForExport(
  file: File,
  targetMaxEdge?: number,
): Promise<HTMLCanvasElement | null> {
  const buffer = await file.arrayBuffer();
  const preferHalfSize = targetMaxEdge !== undefined && targetMaxEdge <= 2048;
  return tryLibRawDecode(buffer, targetMaxEdge, preferHalfSize);
}

export interface FullResUpgradeResult {
  exportBlob: Blob;
  previewCanvas: HTMLCanvasElement;
  width: number;
  height: number;
  wasClamped: boolean;
  isBelowHd: boolean;
  thumbUrl: string;
  autoBase: AutoBase;
  sceneAnalysis: SceneAnalysis;
}

/**
 * Attempts true full-resolution sensor decoding (up to 4096px) for compressed RAW files
 * (.ARW, .CR2, .CR3, .NEF, .RAF, .RW2, .ORF, compressed .DNG) via LibRaw WASM.
 * Returns null if offline, blocked, or the format is unsupported.
 */
export async function upgradeRawToFullRes(file: File): Promise<FullResUpgradeResult | null> {
  const buffer = await file.arrayBuffer();
  const decodedCanvas = await tryLibRawDecode(buffer);
  if (!decodedCanvas) return null;

  const width = decodedCanvas.width;
  const height = decodedCanvas.height;
  const longest = Math.max(width, height);
  const wasClamped = longest >= getMaxEdgePx();
  const isBelowHd = Math.min(width, height) < 720 || longest < 1280;

  const exportBlob = await new Promise<Blob | null>((res) =>
    decodedCanvas.toBlob((b) => res(b), 'image/jpeg', 0.96),
  );
  if (!exportBlob) {
    decodedCanvas.width = 0;
    decodedCanvas.height = 0;
    return null;
  }

  const previewCanvas = drawOriented(decodedCanvas, width, height, getPreviewMaxEdgePx(), 1);
  decodedCanvas.width = 0;
  decodedCanvas.height = 0;

  const thumbCanvas = drawOriented(previewCanvas, previewCanvas.width, previewCanvas.height, THUMB_MAX_EDGE_PX, 1);
  const thumbUrl = thumbCanvas.toDataURL('image/jpeg', 0.72);
  thumbCanvas.width = 0;
  thumbCanvas.height = 0;

  const metered = analyzeSceneAndExposure(previewCanvas);
  return {
    exportBlob,
    previewCanvas,
    width,
    height,
    wasClamped,
    isBelowHd,
    thumbUrl,
    autoBase: metered.autoBase,
    sceneAnalysis: metered.sceneAnalysis,
  };
}

export async function decodeImageFile(file: File): Promise<DecodedPhotoResult> {
  let rawFlag = isRawFile(file.name, file.type);
  if (!rawFlag) {
    try {
      const magicBuf = await file.slice(0, 32).arrayBuffer();
      if (looksLikeRawContainer(new Uint8Array(magicBuf), file.type)) {
        rawFlag = true;
      }
    } catch {
      // Ignore peek errors and fall through to standard decode
    }
  }
  let rawSource: RawSourceKind = 'none';
  let exportBlob: Blob | undefined;
  let linearPreview: LinearHdrBuffer | undefined;
  let sourceCanvasForFull: HTMLCanvasElement | null = null;
  let dngSourceW = 0;
  let dngSourceH = 0;
  let orientation = 1;
  let metadata: PhotoMetadata | undefined;

  let decoded: {
    source: CanvasImageSource;
    width: number;
    height: number;
    orientationHandled: boolean;
    cleanup: () => void;
  } | null = null;

  if (rawFlag) {
    const buffer = await file.arrayBuffer();
    orientation = readExifOrientation(buffer);
    metadata = readExifMetadata(buffer, file.name, file.size);
    let dngDiagnostic: string | null = null;

    // 1. Native browser RAW decode (Safari / Edge with Raw Image Extension)
    try {
      const nativeAttempt = await decodeBlobToSource(file);
      if (Math.max(nativeAttempt.width, nativeAttempt.height) >= 640) {
        decoded = nativeAttempt;
        rawSource = 'decoded';
      } else {
        nativeAttempt.cleanup();
      }
    } catch {
      // Expected on Chrome/Firefox/Android
    }

    // 2. Built-in offline TIFF/DNG decoder (true 10/12/14/16-bit LINEAR floating-point Bayer CFA / LinearRaw)
    if (!decoded) {
      try {
        const dngAttempt = decodeUncompressedDng(buffer, {
          maxEdge: getEditHdrMaxEdgePx(),
          includeLinear: true,
        });
        dngDiagnostic = dngAttempt.diagnostic;
        if (dngAttempt.result) {
          const r = dngAttempt.result;
          // Only replace with embedded JPEG if the TIFF directory held a tiny thumbnail (< 640px)
          const longestDng = Math.max(r.width, r.height);
          let replacedByPreview = false;
          if (longestDng < 640) {
            const embeddedCheck = extractBestEmbeddedJpeg(buffer);
            if (embeddedCheck) {
              try {
                const embDecoded = await decodeBlobToSource(embeddedCheck);
                if (Math.max(embDecoded.width, embDecoded.height) > longestDng) {
                  r.canvas.width = 0;
                  r.canvas.height = 0;
                  exportBlob = embeddedCheck;
                  rawSource = 'embedded';
                  decoded = embDecoded;
                  replacedByPreview = true;
                } else {
                  embDecoded.cleanup();
                }
              } catch {
                // Keep DNG decoded canvas
              }
            }
          }
          if (!replacedByPreview) {
            const effOri = r.orientation || orientation;
            if (r.linear) {
              linearPreview = effOri > 1 ? orientLinearHdrBuffer(r.linear, effOri) : r.linear;
            }
            const oriented =
              effOri > 1
                ? drawOriented(r.canvas, r.width, r.height, getPreviewMaxEdgePx(), effOri)
                : r.canvas;
            if (oriented !== r.canvas) {
              r.canvas.width = 0;
              r.canvas.height = 0;
            }
            sourceCanvasForFull = oriented;
            const srcSwapped = effOri >= 5 && effOri <= 8;
            dngSourceW = srcSwapped ? r.sourceHeight : r.sourceWidth;
            dngSourceH = srcSwapped ? r.sourceWidth : r.sourceHeight;
            orientation = 1;
            rawSource = 'decoded';
            const c = oriented;
            decoded = {
              source: c,
              width: c.width,
              height: c.height,
              orientationHandled: true,
              cleanup: () => {
                c.width = 0;
                c.height = 0;
              },
            };
            // Do NOT quantize true linear DNG to an 8-bit JPEG exportBlob when linearPreview exists!
            if (!linearPreview) {
              exportBlob = await new Promise<Blob | undefined>((res) =>
                c.toBlob((b) => res(b ?? undefined), 'image/jpeg', 0.96),
              );
            }
          }
        }
      } catch {
        // Fall through to embedded JPEG & LibRaw
      }
    }

    // 3. Fast embedded JPEG preview extraction (instant offline for ARW/CR2/CR3/NEF/RAF/RW2/ORF/compressed DNG)
    // Try candidates largest-first so a malformed thumbnail cannot prevent a valid preview from loading.
    if (!decoded) {
      const embeddedCandidates = extractEmbeddedJpegCandidates(buffer);
      for (const embedded of embeddedCandidates) {
        try {
          decoded = await decodeBlobToSource(embedded);
          exportBlob = embedded;
          rawSource = 'embedded';
          break;
        } catch {
          // Try next embedded JPEG candidate
        }
      }
    }

    // 4. Optional CDN LibRaw WASM decoder for compressed RAWs without an embedded preview
    if (!decoded) {
      sourceCanvasForFull = await tryLibRawDecode(buffer);
      if (sourceCanvasForFull) {
        rawSource = 'decoded';
        const c = sourceCanvasForFull;
        decoded = {
          source: c,
          width: c.width,
          height: c.height,
          orientationHandled: true,
          cleanup: () => {
            c.width = 0;
            c.height = 0;
          },
        };
        exportBlob = await new Promise<Blob | undefined>((res) =>
          c.toBlob((b) => res(b ?? undefined), 'image/jpeg', 0.96),
        );
      }
    }

    if (!decoded) {
      const detail = dngDiagnostic ? ` (${dngDiagnostic})` : '';
      throw new Error(
        `Could not decode ${file.name}${detail}. Try saving a JPEG or uncompressed DNG.`,
      );
    }
  } else {
    const headBuf = await file.slice(0, 131072).arrayBuffer();
    orientation = readExifOrientation(headBuf);
    metadata = readExifMetadata(headBuf, file.name, file.size);
    decoded = await decodeBlobToSource(file);
  }

  try {
    let effectiveOrientation = 1;
    if (rawSource === 'embedded' && exportBlob) {
      const embeddedHead = await exportBlob.slice(0, 131072).arrayBuffer();
      const embeddedOrientation = readExifOrientation(embeddedHead);
      effectiveOrientation = resolveEffectiveOrientation(
        decoded,
        embeddedOrientation,
        orientation,
      );
    } else {
      effectiveOrientation = resolveEffectiveOrientation(decoded, orientation, 1);
    }
    const swapped = effectiveOrientation >= 5 && effectiveOrientation <= 8;
    const originalWidth = dngSourceW > 0 ? dngSourceW : swapped ? decoded.height : decoded.width;
    const originalHeight = dngSourceH > 0 ? dngSourceH : swapped ? decoded.width : decoded.height;

    const longest = Math.max(originalWidth, originalHeight);
    const maxEdge = getMaxEdgePx();
    const wasClamped = longest > maxEdge;
    const clampScale = wasClamped ? maxEdge / longest : 1;
    const width = Math.max(1, Math.round(originalWidth * clampScale));
    const height = Math.max(1, Math.round(originalHeight * clampScale));

    const isBelowHd = Math.min(originalWidth, originalHeight) < 720 || longest < 1280;

    const previewCanvas = drawOriented(
      decoded.source,
      decoded.width,
      decoded.height,
      getPreviewMaxEdgePx(),
      effectiveOrientation,
    );

    const thumbCanvas = drawOriented(
      previewCanvas,
      previewCanvas.width,
      previewCanvas.height,
      THUMB_MAX_EDGE_PX,
      1,
    );
    const thumbUrl = thumbCanvas.toDataURL('image/jpeg', 0.72);
    thumbCanvas.width = 0;
    thumbCanvas.height = 0;

    // Scene & subject-aware metering (runs offline on a tiny 128px buffer for both RAW and JPEG)
    const metered = analyzeSceneAndExposure(previewCanvas);
    const autoBase: AutoBase = metered.autoBase;
    const sceneAnalysis: SceneAnalysis = metered.sceneAnalysis;

    return {
      isRaw: rawFlag,
      rawSource,
      exportBlob,
      linearPreview,
      originalWidth,
      originalHeight,
      width,
      height,
      wasClamped,
      isBelowHd,
      thumbUrl,
      previewCanvas,
      metadata,
      autoBase,
      sceneAnalysis,
    };
  } finally {
    decoded.cleanup();
  }
}

function resolveEffectiveOrientation(
  decoded: { width: number; height: number; orientationHandled: boolean },
  blobOrientation: number,
  outerOrientation: number,
): number {
  const safeBlob = blobOrientation >= 1 && blobOrientation <= 8 ? blobOrientation : 1;
  const safeOuter = outerOrientation >= 1 && outerOrientation <= 8 ? outerOrientation : 1;
  if (!decoded.orientationHandled) {
    return safeBlob > 1 ? safeBlob : safeOuter;
  }
  // createImageBitmap applies EXIF tags found inside `blob` itself.
  // If `blob` is an embedded RAW JPEG lacking its own Orientation tag, fall back to
  // the outer RAW container's tag unless pixels are already portrait-oriented.
  if (safeBlob <= 1 && safeOuter > 1) {
    if (safeOuter >= 5 && decoded.height > decoded.width) {
      return 1;
    }
    return safeOuter;
  }
  return 1;
}

function sampleLumaPercentiles(canvas: HTMLCanvasElement, fracs: number[]): number[] {
  const size = 64;
  const tmp = document.createElement('canvas');
  tmp.width = size;
  tmp.height = size;
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  if (!ctx) return fracs.map((f) => Math.round(f * 255));
  ctx.drawImage(canvas, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;
  tmp.width = 0;
  tmp.height = 0;

  const hist = new Uint32Array(256);
  const total = size * size;
  for (let i = 0; i < data.length; i += 4) {
    const l = Math.min(255, Math.max(0, Math.round(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2])));
    hist[l]++;
  }

  return fracs.map((f) => {
    const target = Math.max(0, Math.min(total - 1, Math.round(f * (total - 1))));
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc > target) return v;
    }
    return 255;
  });
}

/**
 * Matches a flat/linear-ish LibRaw canvas's luminance tone curve to an embedded camera
 * preview canvas so opt-in full-sensor exports keep the brightness and contrast the user
 * edited against. Runs in-place using a smooth monotonic 256-entry LUT.
 */
export function matchCanvasToneToReference(
  target: HTMLCanvasElement,
  reference: HTMLCanvasElement,
): void {
  const fracs = [0.05, 0.25, 0.5, 0.75, 0.95];
  const srcPts = sampleLumaPercentiles(target, fracs);
  const refPts = sampleLumaPercentiles(reference, fracs);

  // Skip when brightness and contrast already align closely.
  let maxDiff = 0;
  for (let i = 0; i < fracs.length; i++) {
    maxDiff = Math.max(maxDiff, Math.abs(refPts[i] - srcPts[i]));
  }
  if (maxDiff < 5) return;

  // Guard against degenerate/flat images.
  if (srcPts[4] - srcPts[0] < 12 || refPts[4] - refPts[0] < 12) return;

  const xs = [0, ...srcPts, 255];
  const ys = [0, ...refPts, 255];
  // Enforce strictly increasing knot positions so slope cannot divide by zero or invert.
  for (let i = 1; i < xs.length; i++) {
    if (xs[i] <= xs[i - 1]) xs[i] = Math.min(255, xs[i - 1] + 1);
    if (ys[i] < ys[i - 1]) ys[i] = ys[i - 1];
  }
  xs[xs.length - 1] = 255;
  ys[ys.length - 1] = 255;

  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    let seg = 0;
    while (seg < xs.length - 2 && v > xs[seg + 1]) seg++;
    const x0 = xs[seg];
    const x1 = xs[seg + 1];
    const y0 = ys[seg];
    const y1 = ys[seg + 1];
    const t = x1 > x0 ? Math.max(0, Math.min(1, (v - x0) / (x1 - x0))) : 0;
    const rawOut = y0 + (y1 - y0) * t;
    // Gently blend toward identity near shadows/highlights to avoid banding or harsh clipping.
    const clamped = Math.max(0, Math.min(255, Math.round(rawOut)));
    lut[v] = clamped;
  }

  // Light 3-tap smoothing pass to eliminate knot knees.
  const smooth = new Uint8Array(256);
  smooth[0] = 0;
  smooth[255] = 255;
  for (let v = 1; v < 255; v++) {
    smooth[v] = Math.round(lut[v - 1] * 0.25 + lut[v] * 0.5 + lut[v + 1] * 0.25);
  }

  const ctx = target.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  const img = ctx.getImageData(0, 0, target.width, target.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const lum = Math.min(255, Math.max(0, Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)));
    const targetLum = smooth[lum];
    if (lum > 1) {
      // Blend luminance-preserving scaling (natural hues) with per-channel curve (clean highlight roll-off)
      const scale = Math.min(3.0, targetLum / lum);
      const lr = Math.min(255, r * scale);
      const lg = Math.min(255, g * scale);
      const lb = Math.min(255, b * scale);
      d[i] = Math.round(lr * 0.55 + smooth[r] * 0.45);
      d[i + 1] = Math.round(lg * 0.55 + smooth[g] * 0.45);
      d[i + 2] = Math.round(lb * 0.55 + smooth[b] * 0.45);
    } else {
      d[i] = smooth[r];
      d[i + 1] = smooth[g];
      d[i + 2] = smooth[b];
    }
  }
  ctx.putImageData(img, 0, 0);
}

export async function loadFullResolutionCanvas(
  file: File,
  exportBlob?: Blob,
): Promise<HTMLCanvasElement> {
  const blob = exportBlob ?? file;
  const headBuf = await blob.slice(0, 131072).arrayBuffer();
  const blobOrientation = readExifOrientation(headBuf);
  let outerOrientation = 1;
  if (blobOrientation <= 1 && exportBlob && exportBlob !== file) {
    try {
      const outerBuf = await file.slice(0, 131072).arrayBuffer();
      outerOrientation = readExifOrientation(outerBuf);
    } catch {
      outerOrientation = 1;
    }
  }
  const decoded = await decodeBlobToSource(blob);
  try {
    const effectiveOrientation = resolveEffectiveOrientation(
      decoded,
      blobOrientation,
      outerOrientation,
    );
    return drawOriented(
      decoded.source,
      decoded.width,
      decoded.height,
      getMaxEdgePx(),
      effectiveOrientation,
    );
  } finally {
    decoded.cleanup();
  }
}
