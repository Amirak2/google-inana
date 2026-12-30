// Regenerates the home-screen and browser icons from the gold logo.
// Run after the logo changes: node scripts/make-icons.mjs
import sharp from 'sharp';
import { writeFile } from 'node:fs/promises';

const logo = 'public/inana-logo-gold.png';
const background = '#050A14';

// The logo sits on the site's night-sky colour: iOS paints transparent icons black,
// and the padding keeps the circle clear of the rounded mask.
async function icon(size, scale = 0.86) {
  const inner = Math.round(size * scale);
  const mark = await sharp(logo).resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  return sharp({ create: { width: size, height: size, channels: 4, background } }).composite([{ input: mark, gravity: 'centre' }]).png({ compressionLevel: 9 }).toBuffer();
}

await writeFile('public/apple-touch-icon.png', await icon(180));
await writeFile('public/icon-192.png', await icon(192));
await writeFile('public/icon-512.png', await icon(512));
// Android masks icons more tightly, so the maskable variant gets extra padding.
await writeFile('public/icon-maskable-512.png', await icon(512, 0.68));

// Browser tabs: the black logo on a white disc, transparent outside the circle, so it reads on
// both light and dark tab bars. Lines are thickened a little at the small sizes so they do not fade.
const alpha = await sharp(logo).ensureAlpha().extractChannel(3).raw().toBuffer({ resolveWithObject: true });
const mask = await sharp(alpha.data, { raw: { width: alpha.info.width, height: alpha.info.height, channels: 1 } })
  .trim({ background: '#000000', threshold: 10 }).resize(960, 960, { fit: 'fill' }).toColourspace('b-w').png().toBuffer();
async function tabIcon(size) {
  const grow = size <= 16 ? 4 : size <= 32 ? 5 : size <= 48 ? 3 : 0;
  const extended = await sharp(mask).extend({ top: 32, bottom: 32, left: 32, right: 32, background: '#000000' }).png().toBuffer();
  const lines = grow ? sharp(extended).blur(grow).linear(3.2, 0) : sharp(extended);
  const a = await lines.toColourspace('b-w').raw().toBuffer();
  const black = await sharp(Buffer.alloc(1024 * 1024 * 3), { raw: { width: 1024, height: 1024, channels: 3 } })
    .joinChannel(a, { raw: { width: 1024, height: 1024, channels: 1 } }).png().toBuffer();
  const disc = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><circle cx="512" cy="512" r="490" fill="#fff"/></svg>');
  const full = await sharp(disc).composite([{ input: black }]).png().toBuffer();
  return sharp(full).resize(size, size).png({ compressionLevel: 9 }).toBuffer();
}
await writeFile('public/favicon-32.png', await tabIcon(32));
await writeFile('public/favicon-192.png', await tabIcon(192));

// favicon.ico: 16, 32 and 48px PNGs in one ICO container.
const sizes = [16, 32, 48], pngs = await Promise.all(sizes.map(tabIcon));
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
sizes.forEach((size, index) => {
  const at = 6 + 16 * index;
  header.writeUInt8(size, at); header.writeUInt8(size, at + 1);
  header.writeUInt16LE(1, at + 4); header.writeUInt16LE(32, at + 6);
  header.writeUInt32LE(pngs[index].length, at + 8); header.writeUInt32LE(offset, at + 12);
  offset += pngs[index].length;
});
await writeFile('public/favicon.ico', Buffer.concat([header, ...pngs]));
console.log('icons written');
