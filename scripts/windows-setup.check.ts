// Self-check for scripts/make-windows-setup.mjs: the setup exe, then the NSIS package,
// then a 32-byte trailer that installer/windows/src/payload.rs reads back.
// Run: node --experimental-strip-types scripts/windows-setup.check.ts
// (the Rust side has its own tests: cargo test --manifest-path installer/windows/Cargo.toml)
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// @ts-expect-error plain .mjs module without types
import { makeSetup, MAGIC, dirSize } from './make-windows-setup.mjs'

const dir = mkdtempSync(join(tmpdir(), 'ideal-setup-check-'))
try {
  const setupExe = join(dir, 'ideal-setup.exe')
  const packageExe = join(dir, 'Ideal-Package-1.0.0.exe')
  const unpacked = join(dir, 'win-unpacked')
  mkdirSync(join(unpacked, 'resources'), { recursive: true })
  writeFileSync(join(unpacked, 'Ideal.exe'), Buffer.alloc(1000, 1))
  writeFileSync(join(unpacked, 'resources', 'app.asar'), Buffer.alloc(2345, 2))
  const ui = Buffer.from('MZ setup window')
  const pkg = Buffer.alloc(3 * 1024 * 1024 + 7).map((_, i) => i % 251)
  writeFileSync(setupExe, ui)
  writeFileSync(packageExe, pkg)

  const out = join(dir, 'Ideal-Setup-1.0.0.exe')
  const r = await makeSetup({ setupExe, packageExe, unpackedDir: unpacked, out })
  const bytes = readFileSync(out)
  assert.equal(r.size, ui.length + pkg.length + 32)
  assert.deepEqual(bytes.subarray(0, ui.length), ui, 'the setup window comes first, so the file runs as it')
  assert.deepEqual(bytes.subarray(ui.length, ui.length + pkg.length), pkg, 'the package follows unchanged')
  const t = bytes.subarray(bytes.length - 32)
  assert.equal(t.readBigUInt64LE(0), BigInt(pkg.length), 'package length')
  assert.equal(t.readBigUInt64LE(8), 3345n, 'installed size = win-unpacked size')
  assert.equal(t.toString('ascii', 24), MAGIC)
  assert.equal(dirSize(join(dir, 'missing')), 0)

  await assert.rejects(makeSetup({ setupExe: join(dir, 'nope.exe'), packageExe, unpackedDir: unpacked, out }), /missing/)
  console.log('windows-setup: ok')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
