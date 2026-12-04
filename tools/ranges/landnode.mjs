// Node shim: the browser's Land (runtime/drive/land.js) with file: fetch, for offline terrain work
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');
const WORK = process.env.RANGES_WORK || ROOT + '/../.work/ranges';
const D = ROOT; globalThis.fetch ??= undefined;
const realFetch = globalThis.fetch;
globalThis.fetch = async (u) => { u = String(u); if (u.startsWith('file:')) { const b = fs.readFileSync(new URL(u)); return new Response(b); } return realFetch(u); };
const src = fs.readFileSync(D + '/runtime/drive/land.js', 'utf8');
let body = src.split('/* ---------- the road between stations')[0].replace(/^import .*$/mg, '');
body = body.replaceAll(/new URL\('\.\/terrain\/([a-z.]+)', import\.meta\.url\)/g, (m, f) => `new URL('file://${D}/runtime/drive/terrain/${f}')`);
const util = await import('file://' + ROOT + '/runtime/drive/util.js').catch(() => null);
const decode = fs.readFileSync(D + '/runtime/drive/util.js', 'utf8').match(/export async function decodePNG[\s\S]*?\n}\n/)[0].replace('export ', '');
const fetchOK = 'async function fetchOK(url) { const r = await fetch(url); if (!r.ok) throw Error(r.status + " " + url); return r; }';
const mod = 'data:text/javascript;base64,' + Buffer.from(fetchOK + '\n' + decode + '\n' + body).toString('base64');
export const { Land } = await import(mod);
export { decode };
