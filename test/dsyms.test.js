'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { splitFat, uploadDsyms } = require('../scripts/upload-dsyms');
const withWatchtower = require('../plugin/withWatchtower');

function fat(slices) {
  const head = Buffer.alloc(8 + 20 * slices.length);
  head.writeUInt32BE(0xcafebabe, 0);
  head.writeUInt32BE(slices.length, 4);
  let off = head.length;
  slices.forEach(([cpu, data], i) => {
    head.writeUInt32BE(cpu, 8 + i * 20);
    head.writeUInt32BE(off, 16 + i * 20);
    head.writeUInt32BE(data.length, 20 + i * 20);
    off += data.length;
  });
  return Buffer.concat([head, ...slices.map((s) => s[1])]);
}

const thin = (tag) => { const b = Buffer.alloc(8); b.writeUInt32BE(0xcffaedfe, 0); b.write(tag, 4); return b; };

test('splits universal binaries per arch; a Java class is not one', () => {
  const parts = splitFat(fat([[0x0100000c, thin('a')], [0x01000007, thin('x')]]));
  expect(parts.map((p) => p.arch)).toEqual(['arm64', 'x86_64']);
  expect(parts[1].data.toString('latin1', 4, 5)).toBe('x');
  const cls = Buffer.alloc(8); cls.writeUInt32BE(0xcafebabe, 0); cls.writeUInt32BE(52, 4);
  expect(splitFat(cls)).toBeNull();
});

test('uploads every DWARF file under the dSYM folder as kind=macho with the Xcode release', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-dsym-'));
  for (const [name, data] of [['App', thin('a')], ['hermes', fat([[0x0100000c, thin('h')], [0x01000007, thin('i')]])]]) {
    const dw = path.join(dir, `${name}.dSYM`, 'Contents', 'Resources', 'DWARF');
    fs.mkdirSync(dw, { recursive: true });
    fs.writeFileSync(path.join(dw, name), data);
  }
  const calls = [];
  const fetch = async (url, init) => { calls.push({ url, init }); return { ok: true, status: 201 }; };
  const env = { WT_API_KEY: 'wts_secret', DWARF_DSYM_FOLDER_PATH: dir, MARKETING_VERSION: '1.2.3', CURRENT_PROJECT_VERSION: '45' };
  const out = await uploadDsyms({ api: 'https://api.test/', project: 'prj_1' }, env, { fetch });
  expect(out.map((r) => r.name).sort()).toEqual(['App', 'hermes.arm64', 'hermes.x86_64']);
  const u = new URL(calls[0].url);
  expect(u.pathname).toBe('/v1/projects/prj_1/artifacts');
  expect(u.searchParams.get('kind')).toBe('macho');
  expect(u.searchParams.get('release')).toBe('1.2.3+45');
  expect(calls[0].init.headers.Authorization).toBe('Bearer wts_secret');
  expect(zlib.gunzipSync(calls[0].init.body).readUInt32BE(0)).toBe(0xcffaedfe);
  await expect(uploadDsyms({ api: 'a', project: 'p' }, { ...env, WT_API_KEY: 'wtp_pub' }, { fetch })).rejects.toThrow(/publishable/);
});

test('dSYM build phase skips Debug and never prints the key', () => {
  const s = withWatchtower.dsymPhase({ api: 'https://api', project: 'p' });
  expect(s).toContain('upload-dsyms.js');
  expect(s).toContain('"$CONFIGURATION" = "Debug"');
  expect(s).not.toMatch(/echo .*\$WT_API_KEY/);
  expect(() => withWatchtower({}, { key: 'wtp_x', uploadDsyms: true })).toThrow(/uploadSourceMaps/);
});
