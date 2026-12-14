// Self-check for the Gemini API helpers (request body, SSE decoding, errors, models list).
// Run: node --experimental-strip-types scripts/gemini-api.check.ts
import assert from 'node:assert/strict'
import {
  buildGeminiBody, parseGeminiSseLine, geminiHttpError, parseGeminiModels, GEMINI_MODELS, GEMINI_KEY_URL
} from '../electron/services/ai/gemini-stream.ts'

// history maps assistant → model, the system prompt goes to systemInstruction
const body = buildGeminiBody('e ora?', [{ role: 'user', text: 'ciao' }, { role: 'assistant', text: 'ciao!' }], 'sii breve') as any
assert.deepEqual(body.contents.map((c: any) => c.role), ['user', 'model', 'user'])
assert.equal(body.contents[2].parts[0].text, 'e ora?')
assert.equal(body.systemInstruction.parts[0].text, 'sii breve')
assert.equal((buildGeminiBody('x') as any).systemInstruction, undefined)

// streamed chunks: text is joined, thought summaries are skipped, usage is read
const c1 = parseGeminiSseLine('data: {"candidates":[{"content":{"role":"model","parts":[{"text":"pensando","thought":true},{"text":"Ciao"}]}}]}')
assert.equal(c1?.text, 'Ciao')
const c2 = parseGeminiSseLine('data: {"candidates":[{"content":{"parts":[{"text":" mondo"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":12,"candidatesTokenCount":3,"thoughtsTokenCount":5}}')
assert.equal(c2?.text, ' mondo')
assert.deepEqual(c2?.usage, { inputTokens: 12, outputTokens: 8, cacheReadTokens: undefined })
assert.equal(parseGeminiSseLine(''), null)
assert.equal(parseGeminiSseLine(': keepalive'), null)
assert.equal(parseGeminiSseLine('data: not json'), null)
assert.equal(parseGeminiSseLine('data: {"candidates":[{"finishReason":"SAFETY"}]}')?.blocked, 'SAFETY')
assert.equal(parseGeminiSseLine('data: {"promptFeedback":{"blockReason":"PROHIBITED_CONTENT"}}')?.blocked, 'PROHIBITED_CONTENT')
assert.match(parseGeminiSseLine('data: {"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"quota"}}')?.error || '', /quota/)

// HTTP errors become readable messages
assert.equal(geminiHttpError(400, '{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT"}}'), 'API key Gemini non valida')
assert.match(geminiHttpError(403, '{"error":{"code":403,"message":"denied","status":"PERMISSION_DENIED"}}'), /non valida o senza permessi/)
assert.match(geminiHttpError(404, '{"error":{"code":404,"message":"models/foo is not found"}}'), /modello non trovato/)
assert.match(geminiHttpError(500, 'boom'), /500: boom/)

// models list: only chat-capable gemini models, curated first
const models = parseGeminiModels({ models: [
  { name: 'models/gemini-9-ultra', displayName: 'Gemini 9 Ultra', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent', 'countTokens'] },
  { name: 'models/gemini-embedding-001', displayName: 'Embedding', supportedGenerationMethods: ['embedContent'] },
  { name: 'models/gemini-2.5-flash-preview-tts', displayName: 'TTS', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/gemma-3-27b-it', displayName: 'Gemma', supportedGenerationMethods: ['generateContent'] }
] })
assert.deepEqual(models.map(m => m.id), ['gemini-2.5-flash', 'gemini-9-ultra'])
assert.deepEqual(parseGeminiModels({}), [])
assert.ok(GEMINI_MODELS.length > 0)
assert.equal(GEMINI_KEY_URL, 'https://aistudio.google.com/apikey')

console.log('gemini-api: ok')
