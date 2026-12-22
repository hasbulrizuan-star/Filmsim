import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const SIZE = 256;
const outPath = path.resolve(process.cwd(), 'electron', 'icon.ico');

// Render a crisp 256x256 darkroom aperture icon with orange iris ring
const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
const cx = (SIZE - 1) / 2;
const cy = (SIZE - 1) / 2;

for (let y = 0; y < SIZE; y++) {
  const rowStart = y * (SIZE * 4 + 1);
  raw[rowStart] = 0; // PNG filter type 0 (None)
  for (let x = 0; x < SIZE; x++) {
    const px = rowStart + 1 + x * 4;
    // Rounded-square dark background
    const margin = 12;
    const radius = 52;
    const dxBox = Math.max(0, Math.abs(x - cx) - (cx - margin - radius));
    const dyBox = Math.max(0, Math.abs(y - cy) - (cy - margin - radius));
    const distBox = Math.hypot(dxBox, dyBox);

    if (distBox > radius + 1) {
      raw[px] = 0;
      raw[px + 1] = 0;
      raw[px + 2] = 0;
      raw[px + 3] = 0;
      continue;
    }

    const alphaEdge = Math.max(0, Math.min(1, radius + 1 - distBox));
    let r = 16;
    let g = 16;
    let b = 18;

    // Subtle outer hairline border
    if (distBox > radius - 3) {
      r = 46;
      g = 46;
      b = 52;
    }

    const dx = x - cx;
    const dy = y - cy;
    const dist = Math.hypot(dx, dy);

    // Outer subtle lens barrel ring
    if (dist >= 76 && dist <= 88) {
      r = 38;
      g = 38;
      b = 44;
    }

    // Accent aperture ring (#e85d2a)
    if (dist >= 54 && dist <= 72) {
      const t = (dist - 54) / 18;
      r = Math.round(232 + 12 * (1 - t));
      g = Math.round(93 + 18 * (1 - t));
      b = Math.round(42 + 6 * (1 - t));
    }

    // Aperture blade notches (8 blades)
    if (dist >= 34 && dist <= 74) {
      const angle = Math.atan2(dy, dx);
      const bladeMod = ((angle + Math.PI) / (Math.PI / 4)) % 1;
      if (bladeMod < 0.08 && dist >= 44 && dist <= 71) {
        r = 16;
        g = 16;
        b = 18;
      }
    }

    // Inner bright shutter lens dot
    if (dist <= 24) {
      r = 244;
      g = 244;
      b = 245;
    }

    raw[px] = r;
    raw[px + 1] = g;
    raw[px + 2] = b;
    raw[px + 3] = Math.round(alphaEdge * 255);
  }
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const idat = zlib.deflateSync(raw, { level: 9 });
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  pngChunk('IHDR', ihdr),
  pngChunk('IDAT', idat),
  pngChunk('IEND', Buffer.alloc(0)),
]);

// Wrap 256x256 PNG inside a valid Windows .ICO container
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // type 1 = ICO
header.writeUInt16LE(1, 4); // 1 image

const entry = Buffer.alloc(16);
entry[0] = 0; // 0 represents 256px
entry[1] = 0; // 0 represents 256px
entry[2] = 0; // color palette
entry[3] = 0; // reserved
entry.writeUInt16LE(1, 4); // color planes
entry.writeUInt16LE(32, 6); // bits per pixel
entry.writeUInt32LE(png.length, 8);
entry.writeUInt32LE(22, 12); // offset right after header+entry

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, Buffer.concat([header, entry, png]));
console.log(`Generated ${outPath} (${png.length + 22} bytes)`);
