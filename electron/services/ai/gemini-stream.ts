// Pure helpers for the Google Gemini API (no Electron import, so the check
// script can exercise them under plain Node).

export const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta'
// where a user creates a Gemini API key (Google AI Studio)
export const GEMINI_KEY_URL = 'https://aistudio.google.com/apikey'

// fallback catalog when the key is missing or the models list cannot be read
export const GEMINI_MODELS: { id: string; label: string }[] = [
  { id: 'gemini-3-pro-preview', label: 'Gemini 3 Pro (preview)' },
  { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash (preview)' },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
  { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite' }
]

export interface GeminiTurn { role: 'user' | 'assistant'; text: string }

export interface GeminiChunk {
  text: string
  usage?: { inputTokens?: number; outputTokens?: number; cacheReadTokens?: number }
  blocked?: string
  error?: string
}

/** Request body for `generateContent` / `streamGenerateContent`. */
export function buildGeminiBody(prompt: string, history: GeminiTurn[] = [], system?: string): Record<string, unknown> {
  const contents = [
    ...history.filter(t => t.text).map(t => ({ role: t.role === 'assistant' ? 'model' : 'user', parts: [{ text: t.text }] })),
    { role: 'user', parts: [{ text: prompt }] }
  ]
  const body: Record<string, unknown> = { contents }
  if (system && system.trim()) body.systemInstruction = { parts: [{ text: system }] }
  return body
}

/**
 * Decodes one SSE line of `streamGenerateContent?alt=sse`. Returns null for
 * anything that is not a `data:` payload. Thought summaries are skipped: only
 * the visible answer is streamed.
 */
export function parseGeminiSseLine(line: string): GeminiChunk | null {
  const trimmed = line.trim()
  if (!trimmed.startsWith('data:')) return null
  const raw = trimmed.slice(5).trim()
  if (!raw || raw === '[DONE]') return null
  let msg: any
  try { msg = JSON.parse(raw) } catch { return null }
  const out: GeminiChunk = { text: '' }
  if (msg.error) {
    out.error = geminiErrorMessage(msg.error.code, msg.error.message, msg.error.status)
    return out
  }
  const cand = Array.isArray(msg.candidates) ? msg.candidates[0] : undefined
  const parts = cand?.content?.parts
  if (Array.isArray(parts)) {
    out.text = parts.filter((p: any) => typeof p?.text === 'string' && !p.thought).map((p: any) => p.text).join('')
  }
  const reason = cand?.finishReason
  if (reason === 'SAFETY' || reason === 'PROHIBITED_CONTENT' || reason === 'BLOCKLIST' || reason === 'RECITATION') {
    out.blocked = reason
  }
  if (msg.promptFeedback?.blockReason) out.blocked = msg.promptFeedback.blockReason
  const u = msg.usageMetadata
  if (u) {
    out.usage = {
      inputTokens: u.promptTokenCount,
      outputTokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) || undefined,
      cacheReadTokens: u.cachedContentTokenCount
    }
  }
  return out
}

/** Human message for an HTTP/API failure. */
export function geminiErrorMessage(code?: number, message?: string, status?: string): string {
  const detail = (message || '').trim()
  if (code === 400 && /api key/i.test(detail)) return 'API key Gemini non valida'
  if (code === 401 || code === 403 || status === 'PERMISSION_DENIED' || status === 'UNAUTHENTICATED') {
    return 'API key Gemini non valida o senza permessi'
  }
  if (code === 404) return `modello non trovato: ${detail || 'controlla il nome del modello'}`
  if (code === 429 || status === 'RESOURCE_EXHAUSTED') return 'quota o rate limit Gemini esauriti, riprova tra poco'
  return `errore API Gemini${code ? ` ${code}` : ''}: ${detail || status || 'sconosciuto'}`
}

/** Parses the error body of a non-2xx response (JSON or plain text). */
export function geminiHttpError(status: number, body: string): string {
  try {
    const e = JSON.parse(body)?.error
    if (e) return geminiErrorMessage(e.code ?? status, e.message, e.status)
  } catch { /* not JSON */ }
  return geminiErrorMessage(status, body.slice(0, 300))
}

/** `GET /models` → chat-capable Gemini models, curated ones first. */
export function parseGeminiModels(json: any): { id: string; label: string }[] {
  const list: any[] = Array.isArray(json?.models) ? json.models : []
  const ids = list
    .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
    .map(m => ({ id: String(m.name || '').replace(/^models\//, ''), label: String(m.displayName || m.name || '') }))
    .filter(m => /^gemini-/.test(m.id) && !/(embedding|image|tts|audio|live|robotics|computer-use)/i.test(m.id))
  if (!ids.length) return []
  const curated = GEMINI_MODELS.filter(c => ids.some(m => m.id === c.id))
  const rest = ids.filter(m => !GEMINI_MODELS.some(c => c.id === m.id)).map(m => ({ id: m.id, label: m.label || m.id }))
  return [...curated, ...rest]
}
