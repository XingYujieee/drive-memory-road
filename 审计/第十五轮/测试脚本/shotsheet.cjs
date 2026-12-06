// node shotsheet.cjs DIR OUT.jpg TITLE : the incident screenshots, labelled, 3 across
const sharp = require(__dirname + '/../../../tools/node_modules/sharp'); const fs = require('fs');
const [dir, out, title] = process.argv.slice(2); const f = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith('.jpg')).sort() : [];
const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const lab = (t, w, h = 30) => Buffer.from(`<svg width="${w}" height="${h}"><rect width="100%" height="100%" fill="#111"/><text x="10" y="${h - 9}" font-size="16" fill="#eee" font-family="PingFang SC, sans-serif">${esc(t)}</text></svg>`);
(async () => { if (!f.length) { console.log('no shots'); return; } const W = 480, H = 270, cols = 3, rows = Math.ceil(f.length / cols), c = [{ input: lab(title, cols * W, 40), left: 0, top: 0 }];
  for (const [i, x] of f.entries()) { const l = 40 + Math.floor(i / cols) * (H + 30); c.push({ input: lab(x.replace('.jpg', ''), W), left: (i % cols) * W, top: l }); c.push({ input: await sharp(dir + '/' + x).resize(W, H).toBuffer(), left: (i % cols) * W, top: l + 30 }); }
  await sharp({ create: { width: cols * W, height: 40 + rows * (H + 30), channels: 3, background: '#000' } }).composite(c).jpeg({ quality: 78 }).toFile(out); console.log(out, f.length); })();
