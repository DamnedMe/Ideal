import { existsSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { app, safeStorage, BrowserWindow } from 'electron'
import type { ClaudeResult, ClaudeUsage } from './claude.service'
import {
  GEMINI_API_BASE, GEMINI_MODELS, GeminiTurn,
  buildGeminiBody, parseGeminiSseLine, geminiHttpError, parseGeminiModels
} from './gemini-stream'

// Google Gemini through its REST API with a key the user pastes in the
// settings (created on Google AI Studio). No CLI involved: the key is encrypted
// by the OS keystore like the Anthropic one and never leaves the main process.

function keyFile(): string {
  return join(app.getPath('userData'), 'gemini-key.bin')
}

export function hasGeminiKey(): boolean {
  return existsSync(keyFile())
}

export function setGeminiKey(key: string | null): void {
  if (!key) {
    try { rmSync(keyFile()) } catch { /* already absent */ }
    return
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('cifratura di sistema non disponibile: la API key non può essere salvata in sicurezza')
  }
  writeFileSync(keyFile(), safeStorage.encryptString(key), { mode: 0o600 })
}

function getGeminiKey(): string | null {
  try {
    return safeStorage.decryptString(readFileSync(keyFile()))
  } catch {
    return null
  }
}

export interface GeminiSendRequest {
  chatKey: string
  prompt: string
  model?: string
  system?: string
  history?: GeminiTurn[]
  timeoutMs?: number
}

export class GeminiService {
  private runs = new Map<string, AbortController>()

  private emit(win: BrowserWindow | null, payload: unknown): void {
    const targets = win ? [win] : BrowserWindow.getAllWindows()
    for (const w of targets) {
      try { w.webContents.send('ai:chunk', payload) } catch { /* closed */ }
    }
  }

  async listModels(): Promise<{ id: string; label: string }[]> {
    const key = getGeminiKey()
    if (!key) return GEMINI_MODELS
    try {
      const res = await fetch(`${GEMINI_API_BASE}/models?pageSize=1000`, {
        headers: { 'x-goog-api-key': key },
        signal: AbortSignal.timeout(15000)
      })
      if (!res.ok) return GEMINI_MODELS
      const list = parseGeminiModels(await res.json())
      return list.length ? list : GEMINI_MODELS
    } catch {
      return GEMINI_MODELS
    }
  }

  cancel(chatKey: string): boolean {
    const abort = this.runs.get(chatKey)
    if (!abort) return false
    this.runs.delete(chatKey)
    abort.abort()
    return true
  }

  cancelAll(): void {
    for (const key of [...this.runs.keys()]) this.cancel(key)
  }

  async send(req: GeminiSendRequest, win: BrowserWindow | null): Promise<ClaudeResult> {
    const key = getGeminiKey()
    if (!key) return { ok: false, error: 'nessuna API key Gemini configurata nelle impostazioni' }
    const model = req.model || GEMINI_MODELS[0].id
    const abort = new AbortController()
    this.runs.set(req.chatKey, abort)
    let timedOut = false
    const deadline = req.timeoutMs ? setTimeout(() => { timedOut = true; abort.abort() }, req.timeoutMs) : null
    let text = ''
    let usage: ClaudeUsage | undefined
    let blocked = ''
    try {
      const res = await fetch(`${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(buildGeminiBody(req.prompt, req.history, req.system)),
        signal: abort.signal
      })
      if (!res.ok || !res.body) {
        return { ok: false, error: `${geminiHttpError(res.status, await res.text().catch(() => ''))} (modello: ${model})` }
      }
      const decoder = new TextDecoder()
      let buffer = ''
      const handle = (line: string): string | null => {
        const chunk = parseGeminiSseLine(line)
        if (!chunk) return null
        if (chunk.error) return chunk.error
        if (chunk.text) {
          text += chunk.text
          this.emit(win, { chatKey: req.chatKey, text: chunk.text })
        }
        if (chunk.usage) usage = chunk.usage
        if (chunk.blocked) blocked = chunk.blocked
        return null
      }
      const reader = res.body.getReader()
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let nl: number
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl)
          buffer = buffer.slice(nl + 1)
          const err = handle(line)
          if (err) return { ok: false, error: `${err} (modello: ${model})` }
        }
      }
      const err = handle(buffer)
      if (err) return { ok: false, error: `${err} (modello: ${model})` }
      if (!text && blocked) return { ok: false, error: `risposta bloccata da Gemini (${blocked})` }
      return { ok: true, text, usage }
    } catch (e) {
      if (timedOut) return { ok: false, error: `Gemini non ha risposto entro ${Math.round(req.timeoutMs! / 1000)}s (modello: ${model})` }
      if (abort.signal.aborted) return { ok: false, error: 'annullato dall\'utente' }
      return { ok: false, error: `connessione alle API Gemini fallita: ${(e as Error).message}` }
    } finally {
      if (deadline) clearTimeout(deadline)
      if (this.runs.get(req.chatKey) === abort) this.runs.delete(req.chatKey)
    }
  }
}
