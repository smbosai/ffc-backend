// Generates PLACEHOLDER icon/splash PNGs (brand blue + white "F"). Replace with real artwork before any store build:
//   put icon-only.png (1024x1024), splash.png and splash-dark.png (2732x2732) in this folder, then run
//   `npx capacitor-assets generate --iosProject mobile/ios --androidProject mobile/android` after `cap add`.
import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";

const BRAND = [0x0f, 0x3d, 0x5e];
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const t = Buffer.from(type), len = Buffer.alloc(4), sum = Buffer.alloc(4); len.writeUInt32BE(data.length); sum.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, sum]); };

function png(size, glyphScale, bg) {
  const raw = Buffer.alloc(size * (size * 3 + 1));
  const g = Math.round(size * glyphScale), x0 = Math.round((size - g) / 2), y0 = x0, bar = Math.round(g * 0.2);
  // "F": vertical stem, top bar, middle bar
  const inF = (x, y) => x >= x0 && x < x0 + g && y >= y0 && y < y0 + g && (x < x0 + bar || y < y0 + bar || (y >= y0 + g * 0.42 && y < y0 + g * 0.42 + bar && x < x0 + g * 0.8));
  let o = 0;
  for (let y = 0; y < size; y++) {
    raw[o++] = 0;
    for (let x = 0; x < size; x++) { const c = inF(x, y) ? [255, 255, 255] : bg; raw[o++] = c[0]; raw[o++] = c[1]; raw[o++] = c[2]; }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

const here = new URL(".", import.meta.url).pathname;
writeFileSync(here + "icon-only.png", png(1024, 0.55, BRAND));
writeFileSync(here + "splash.png", png(2732, 0.18, BRAND));
writeFileSync(here + "splash-dark.png", png(2732, 0.18, [0x07, 0x1c, 0x2c]));
console.log("wrote icon-only.png, splash.png, splash-dark.png");
