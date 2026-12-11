// Builds Ideal Setup's window (installer/windows, Rust + WebView2) into
// installer/windows/dist/ideal-setup.exe, where electron-builder.yml picks it up for
// the NSIS package. Windows only: elsewhere it does nothing. --required makes a
// missing toolchain or a failed build an error (the release workflow uses it).
import { spawnSync } from 'child_process'
import { copyFileSync, mkdirSync, readFileSync } from 'fs'
import { join } from 'path'

const required = process.argv.includes('--required')
const crate = join('installer', 'windows')
const fail = (msg) => {
  console[required ? 'error' : 'warn'](`[ideal-setup] ${msg}`)
  process.exit(required ? 1 : 0)
}

if (process.platform !== 'win32') fail('not on Windows: skipped (the setup window is built on Windows only)')
if (spawnSync('cargo', ['--version'], { stdio: 'ignore' }).status !== 0) fail('cargo not found: skipped')

const version = JSON.parse(readFileSync('package.json', 'utf8')).version
const build = spawnSync('cargo', ['build', '--release', '--locked', '--manifest-path', join(crate, 'Cargo.toml')], {
  stdio: 'inherit',
  env: { ...process.env, IDEAL_VERSION: version },
  shell: false
})
if (build.status !== 0) fail('cargo build failed')

mkdirSync(join(crate, 'dist'), { recursive: true })
copyFileSync(join(crate, 'target', 'release', 'ideal-setup.exe'), join(crate, 'dist', 'ideal-setup.exe'))
console.log(`[ideal-setup] ready: ${join(crate, 'dist', 'ideal-setup.exe')} (version ${version})`)
