// Puts the NSIS package inside Ideal Setup: dist/Ideal-Setup-<version>.exe =
// installer/windows/dist/ideal-setup.exe + dist/Ideal-Package-<version>.exe + trailer.
// The trailer layout is read by installer/windows/src/payload.rs:
//   package length u64 LE, installed size u64 LE, reserved u64, magic "IDEALPK1".
// Options: --dist <dir> (default dist), --setup <exe>, --version <v>.
import { createReadStream, createWriteStream, existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { join, resolve } from 'path'
import { fileURLToPath } from 'url'
import { pipeline } from 'stream/promises'

export const MAGIC = 'IDEALPK1'

export function trailer(packageLength, installedSize) {
  const t = Buffer.alloc(32)
  t.writeBigUInt64LE(BigInt(packageLength), 0)
  t.writeBigUInt64LE(BigInt(installedSize), 8)
  t.writeBigUInt64LE(0n, 16)
  t.write(MAGIC, 24, 'ascii')
  return t
}

export function dirSize(dir) {
  if (!existsSync(dir)) return 0
  let total = 0
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    total += e.isDirectory() ? dirSize(p) : statSync(p).size
  }
  return total
}

export async function makeSetup({ setupExe, packageExe, unpackedDir, out }) {
  for (const f of [setupExe, packageExe]) if (!existsSync(f)) throw new Error(`missing ${f}`)
  const ws = createWriteStream(out)
  await pipeline(createReadStream(setupExe), ws, { end: false })
  await pipeline(createReadStream(packageExe), ws, { end: false })
  const packageLength = statSync(packageExe).size
  await new Promise((resolve, reject) => ws.end(trailer(packageLength, dirSize(unpackedDir)), (e) => (e ? reject(e) : resolve())))
  return { out, size: statSync(out).size, packageLength }
}

const isMain = !!process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const arg = (name, fallback) => {
    const i = process.argv.indexOf(`--${name}`)
    return i > 0 ? process.argv[i + 1] : fallback
  }
  const dist = arg('dist', 'dist')
  const version = arg('version', JSON.parse(readFileSync('package.json', 'utf8')).version)
  const setupExe = arg('setup', join('installer', 'windows', 'dist', 'ideal-setup.exe'))
  const packageExe = join(dist, `Ideal-Package-${version}.exe`)
  const out = join(dist, `Ideal-Setup-${version}.exe`)
  // --if-present: `npm run package` on macOS/Linux builds no Windows package
  if (process.argv.includes('--if-present') && !existsSync(packageExe)) {
    console.log(`[ideal-setup] ${packageExe} not built: skipped`)
    process.exit(0)
  }
  makeSetup({ setupExe, packageExe, unpackedDir: join(dist, 'win-unpacked'), out })
    .then((r) => console.log(`[ideal-setup] ${r.out}: ${(r.size / 1048576).toFixed(1)} MB (package ${(r.packageLength / 1048576).toFixed(1)} MB)`))
    .catch((e) => {
      console.error(`[ideal-setup] ${e.message}`)
      process.exit(1)
    })
}
