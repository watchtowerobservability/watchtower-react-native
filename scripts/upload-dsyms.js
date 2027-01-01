#!/usr/bin/env node
'use strict';
// Uploads iOS dSYMs (Mach-O DWARF files) for native crash symbolication; the same request as `wtctl debug-files upload`
// (POST /v1/projects/{project}/artifacts?kind=macho), so no wtctl is needed on the build machine (EAS, Xcode Cloud, CI).
//   wt-rn-dsyms [--dir <folder with *.dSYM>] --api https://api.example.com --project my-project [--release 1.2.3+45]
// In an Xcode build phase (the Expo/RN config plugin adds one with `uploadDsyms: true`) --dir defaults to
// $DWARF_DSYM_FOLDER_PATH and --release to $MARKETING_VERSION+$CURRENT_PROJECT_VERSION.
// Secret API key from WT_API_KEY only. Universal (fat) binaries are split per architecture, like wtctl.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { parseArgs } = require('./upload-sourcemaps');

const ARCH = { 0x0100000c: 'arm64', 0x01000007: 'x86_64', 0x0000000c: 'armv7', 0x00000007: 'i386', 0x0200000c: 'arm64_32' };

/** `[{ arch, data }]` of a universal Mach-O, or null when `buf` is not one. */
function splitFat(buf) {
  if (buf.length < 8) return null;
  const magic = buf.readUInt32BE(0);
  if (magic !== 0xcafebabe && magic !== 0xcafebabf) return null;
  const wide = magic === 0xcafebabf;
  const n = buf.readUInt32BE(4);
  if (n === 0 || n > 32) return null; // 0xcafebabe is also the Java class magic
  const out = [];
  for (let i = 0; i < n; i++) {
    const at = 8 + i * (wide ? 32 : 20);
    if (at + (wide ? 32 : 20) > buf.length) return null;
    const cpu = buf.readUInt32BE(at);
    const off = wide ? Number(buf.readBigUInt64BE(at + 8)) : buf.readUInt32BE(at + 8);
    const size = wide ? Number(buf.readBigUInt64BE(at + 16)) : buf.readUInt32BE(at + 12);
    if (off + size > buf.length) return null;
    out.push({ arch: ARCH[cpu] || `cpu${cpu.toString(16)}`, data: buf.subarray(off, off + size) });
  }
  return out;
}

/** Every `*.dSYM/Contents/Resources/DWARF/*` file under `dir` (or `dir` itself when it is a .dSYM). */
function findDwarf(dir) {
  const found = [];
  const dwarf = (p) => {
    const dw = path.join(p, 'Contents', 'Resources', 'DWARF');
    try { for (const f of fs.readdirSync(dw)) found.push(path.join(dw, f)); } catch (_) { /* empty dSYM */ }
  };
  const walk = (d, depth) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      if (e.name.endsWith('.dSYM')) dwarf(path.join(d, e.name));
      else if (depth < 4) walk(path.join(d, e.name), depth + 1);
    }
  };
  if (dir.endsWith('.dSYM')) dwarf(dir); else walk(dir, 0);
  return found;
}

async function uploadDsyms(o, env = process.env, opts = {}) {
  const key = env.WT_API_KEY || '';
  if (!key) throw new Error('WT_API_KEY (secret API key) is required to upload dSYMs');
  if (key.startsWith('wtp_')) throw new Error('refusing to upload with a publishable key; use a secret API key');
  const dir = o.dir || env.DWARF_DSYM_FOLDER_PATH;
  for (const [k, v] of [['dir', dir], ['api', o.api], ['project', o.project]]) if (!v) throw new Error(`--${k} is required`);
  const rel = o.release || env.WT_RELEASE || (env.MARKETING_VERSION ? `${env.MARKETING_VERSION}+${env.CURRENT_PROJECT_VERSION || 0}` : '');
  const f = opts.fetch || fetch;
  const base = `${o.api.replace(/\/+$/, '')}/v1/projects/${encodeURIComponent(o.project)}/artifacts`;
  const out = [];
  const send = async (name, data) => {
    const q = new URLSearchParams({ kind: 'macho', name });
    if (rel) q.set('release', rel);
    const res = await f(`${base}?${q}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'gzip' },
      body: zlib.gzipSync(data),
    });
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    out.push({ name, release: rel });
  };
  for (const file of findDwarf(dir)) {
    const buf = fs.readFileSync(file);
    const name = path.basename(file);
    const parts = splitFat(buf);
    if (parts) for (const p of parts) await send(`${name}.${p.arch}`, p.data);
    else if (buf.length >= 4 && [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe].includes(buf.readUInt32BE(0))) await send(name, buf);
  }
  if (!out.length) throw new Error(`no dSYM found under ${dir}`);
  return out;
}

module.exports = { splitFat, findDwarf, uploadDsyms };

if (require.main === module) {
  const o = parseArgs(process.argv.slice(2));
  o.api = o.api || process.env.WT_API_URL;
  o.project = o.project || process.env.WT_PROJECT;
  uploadDsyms(o)
    .then((rs) => rs.forEach((r) => console.log(`watchtower: uploaded ${r.name}${r.release ? ` (release ${r.release})` : ''}`)))
    .catch((e) => { console.error(`watchtower: ${e.message}`); process.exit(o.failOnError === 'false' ? 0 : 1); });
}
