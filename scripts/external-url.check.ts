import assert from 'node:assert/strict'
import { isSafeExternalUrl } from '../electron/external-url.ts'

for (const ok of ['https://github.com/DamnedMe/Ideal', 'http://127.0.0.1:8765/', 'mailto:a@b.c', 'HTTPS://EXAMPLE.COM'])
  assert.equal(isSafeExternalUrl(ok), true, ok)
for (const ko of ['file:///C:/Windows/System32/calc.exe', 'smb://host/share', 'javascript:alert(1)', 'ms-msdt:/id', 'vscode://x', '', 'not a url', 42, null, 'https://' + 'a'.repeat(9000)])
  assert.equal(isSafeExternalUrl(ko), false, String(ko))
console.log('ok — external url')
