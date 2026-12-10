// URLs handed to the OS (shell.openExternal) come from the renderer, which also shows
// repository files, Azure DevOps descriptions and SQL data. Only web and mail links may
// leave the app: file:, smb:, custom protocol handlers and the like could launch programs.
const ALLOWED = new Set(['http:', 'https:', 'mailto:'])

export function isSafeExternalUrl(url: unknown): url is string {
  if (typeof url !== 'string' || url.length > 8192) return false
  try {
    return ALLOWED.has(new URL(url).protocol)
  } catch {
    return false
  }
}
