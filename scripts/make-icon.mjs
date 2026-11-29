/**
 * Builds the app icon from one square-ish source PNG.
 *
 *   node scripts/make-icon.mjs <source.png> <out.ico> [out.png]
 *   node scripts/make-icon.mjs <source.png> <out.ico> [out.png] --crop=left,top,side
 *
 * Two steps matter and both are deliberate:
 *
 * 1. Crop. The artwork sits inside a wide black margin, so a plain resize
 *    leaves the figure tiny at 16px and 32px. Pass --crop to square up around
 *    the subject; scripts/make-icon.mjs prints nothing about how to find it, so
 *    compute the bounding box of non-black pixels first (see BUILDING.md).
 *
 * 2. Rounded corners. The figure's face is negative space — the black is part
 *    of the drawing — so the background must never be keyed out. Rounding the
 *    outer corners gives a clean silhouette in the taskbar while leaving every
 *    black pixel inside the shape untouched.
 *
 * Output is PNG-compressed ICO entries (Windows Vista and later) at 16 to 256,
 * plus a 512px PNG for the window icon and for Linux.
 */
import sharp from "sharp";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const [, , src, outIco, outPng, ...flags] = process.argv;
if (!src || !outIco) {
  console.error("usage: node make-icon.mjs <source.png> <out.ico> [out.png] [--crop=left,top,side]");
  process.exit(2);
}

const SIZES = [16, 24, 32, 48, 64, 128, 256];
const RADIUS = 0.22;
const cropFlag = flags.find((f) => f.startsWith("--crop="));
const crop = cropFlag
  ? (() => {
      const [left, top, side] = cropFlag.slice(7).split(",").map(Number);
      if (![left, top, side].every(Number.isFinite) || side <= 0) {
        throw new Error(`bad --crop value: ${cropFlag}`);
      }
      return { left, top, width: side, height: side };
    })()
  : null;

const srcBuf = readFileSync(src);

const mask = (size) =>
  Buffer.from(
    `<svg width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${size * RADIUS}" ry="${size * RADIUS}" fill="#fff"/></svg>`,
  );

async function render(size) {
  let img = sharp(srcBuf);
  if (crop) img = img.extract(crop);
  const base = await img.resize(size, size).png().toBuffer();
  return sharp(base)
    .composite([{ input: mask(size), blend: "dest-in" }])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

const pngs = [];
for (const size of SIZES) pngs.push({ size, buf: await render(size) });

const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // type: icon
header.writeUInt16LE(pngs.length, 4);

const entries = [];
let offset = 6 + pngs.length * 16;
for (const { size, buf } of pngs) {
  const e = Buffer.alloc(16);
  e.writeUInt8(size === 256 ? 0 : size, 0); // 0 means 256
  e.writeUInt8(size === 256 ? 0 : size, 1);
  e.writeUInt8(0, 2); // palette
  e.writeUInt8(0, 3); // reserved
  e.writeUInt16LE(1, 4); // planes
  e.writeUInt16LE(32, 6); // bits per pixel
  e.writeUInt32LE(buf.length, 8);
  e.writeUInt32LE(offset, 12);
  entries.push(e);
  offset += buf.length;
}

mkdirSync(dirname(outIco), { recursive: true });
writeFileSync(outIco, Buffer.concat([header, ...entries, ...pngs.map((p) => p.buf)]));
console.log(`ico: ${outIco} (${SIZES.join(", ")} px)${crop ? ` cropped ${crop.left},${crop.top},${crop.width}` : ""}`);

if (outPng) {
  mkdirSync(dirname(outPng), { recursive: true });
  writeFileSync(outPng, await render(512));
  console.log(`png: ${outPng} (512x512)`);
}
