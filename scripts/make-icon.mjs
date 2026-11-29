import sharp from "sharp";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const [, , src, outIco, outPng] = process.argv;
if (!src || !outIco) {
  console.error("usage: node make-icon.mjs <source.png> <out.ico> [out.png]");
  process.exit(2);
}

const SIZES = [16, 24, 32, 48, 64, 128, 256];
const srcBuf = readFileSync(src);

// One square master, then each entry rendered from it.
const pngs = [];
for (const size of SIZES) {
  const buf = await sharp(srcBuf)
    .resize(size, size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 })
    .toBuffer();
  pngs.push({ size, buf });
}

const count = pngs.length;
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);   // reserved
header.writeUInt16LE(1, 2);   // type: icon
header.writeUInt16LE(count, 4);

const entries = [];
let offset = 6 + count * 16;
for (const { size, buf } of pngs) {
  const e = Buffer.alloc(16);
  e.writeUInt8(size === 256 ? 0 : size, 0);  // width  (0 = 256)
  e.writeUInt8(size === 256 ? 0 : size, 1);  // height
  e.writeUInt8(0, 2);                        // palette
  e.writeUInt8(0, 3);                        // reserved
  e.writeUInt16LE(1, 4);                     // planes
  e.writeUInt16LE(32, 6);                    // bpp
  e.writeUInt32LE(buf.length, 8);            // bytes
  e.writeUInt32LE(offset, 12);               // offset
  entries.push(e);
  offset += buf.length;
}

mkdirSync(dirname(outIco), { recursive: true });
writeFileSync(outIco, Buffer.concat([header, ...entries, ...pngs.map((p) => p.buf)]));
console.log(`ico: ${outIco} (${SIZES.join(", ")} px)`);

if (outPng) {
  const master = await sharp(srcBuf).resize(512, 512, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  mkdirSync(dirname(outPng), { recursive: true });
  writeFileSync(outPng, master);
  console.log(`png: ${outPng} (512x512)`);
}
