/** 与 Go 后端通信的极薄封装：所有接口集中在此，组件不直接 fetch */

export type LangOption = { value: string; label: string }

export type ProviderStatus = { name: string; label: string; healthy: boolean }

export type Status = {
  app: string
  version: string
  providers: ProviderStatus[]
  src: string
  tgt: string
  default: string
  cache: number
  desktop: boolean
  update_check: boolean
  local: boolean
}

export type TranslateResult = {
  text: string
  provider: string
  ms: number
  src: string
  tgt: string
}

export type CaptureResult = TranslateResult & {
  source: string
  engine?: string
  action?: 'translate' | 'ocr' | 'complete' | 'cancel'
}

export type Model = {
  id: string
  label?: string
  enabled?: boolean
  image: boolean
  reasoning: string
  thinking_param?: string
  thinking_budget?: number
  temperature: number | null
  output_limit?: number
  /** 以下为模型目录返回的元数据，缺省表示未知 */
  context_window?: number
  max_output_tokens?: number
  reasoning_levels?: string[]
  thinking_types?: string[]
  metadata_source?: string
}

export type Provider = {
  id: string
  preset_id?: string
  label: string
  group?: string
  base_url: string
  protocol: string
  enabled: boolean
  builtin?: boolean
  key_ref: string
  key_env: string
  thinking_style: string
  timeout: number
  stream: boolean
  models: Model[]
  docs_url?: string
  notice?: string
}

export type Hotkeys = {
  selection: string
  screenshot: string
  window: string
}

export type Config = {
  app: string
  version: string
  src_lang: string
  tgt_lang: string
  default_provider: string
  ocr_model: string
  hotkeys: Hotkeys
  providers: Provider[]
  api_keys: Record<string, string>
  key_saved: string
  key_missing: string
  ocr_unset: string
  /** 启动时自动检查更新 */
  update_check: boolean
  /** 覆盖默认 GitHub 仓库 owner/name */
  update_repo: string
  /** 已选择「跳过此版本」的版本号 */
  update_skipped: string
}

export type Preset = Provider & { description?: string }

export type PresetsPayload = {
  groups: string[]
  presets: Preset[]
  seed: Provider[]
  protocols: { values: string[]; labels: Record<string, string> }
  reasoning: { values: string[]; labels: Record<string, string> }
  thinking: { params: string[]; styles: string[]; labels: Record<string, string> }
}

export type Phrase = { id: string; desc: string; content: string }

export type SelfCheck = {
  app: string
  version: string
  language_count: number
  provider_preset_count: number
  direct_provider_count: number
  ui_toolkit: string
  phrases_count: number
  phrases_sha256: string
  font_glyphs_ok: boolean | null
  providers: number
  usable: number
  cache: number
  config_path: string
  phrases_path: string
  log_path: string
  ok: boolean
}

export type UpdateInfo = {
  ok: boolean
  error?: string
  current: string
  latest?: string
  tag?: string
  name?: string
  notes?: string
  page?: string
  size?: number
  has_new?: boolean
  skipped?: boolean
}

export type UpdateProgress = {
  ok: boolean
  busy: boolean
  done: number
  total: number
  ready: boolean
  error: string
}

export class ApiError extends Error {}

declare global {
  interface Window {
    zshDesktop?: {
      request(id: string, method: string, path: string, body: string): Promise<void>
      cancel(id: string): Promise<void>
    }
  }
}

export const isDesktop = () => typeof window !== 'undefined' && !!window.zshDesktop
let nextRequest = 0
const requestSession = crypto.getRandomValues(new Uint32Array(4)).join('-')

function nativeFetch(path: string, init?: RequestInit): Promise<Response> {
  const bridge = window.zshDesktop!
  const id = `${requestSession}-${++nextRequest}`
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      window.removeEventListener('zsh-response', receive)
      init?.signal?.removeEventListener('abort', abort)
    }
    const fail = (error: unknown) => { cleanup(); reject(error) }
    const receive = (event: Event) => {
      const response = (event as CustomEvent<{ id: string; status: number; body: string }>).detail
      if (response.id !== id) return
      cleanup()
      resolve(new Response(response.body, { status: response.status }))
    }
    const abort = () => {
      fail(new DOMException('请求已取消', 'AbortError'))
      void bridge.cancel(id).catch(() => {})
    }
    if (init?.signal?.aborted) { reject(new DOMException('请求已取消', 'AbortError')); return }
    window.addEventListener('zsh-response', receive)
    init?.signal?.addEventListener('abort', abort, { once: true })
    void bridge.request(id, init?.method ?? 'GET', path, String(init?.body ?? '')).catch(fail)
  })
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await (isDesktop() ? nativeFetch : fetch)(path, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
  const raw = await res.text()
  let data: unknown = null
  if (raw) {
    try {
      data = JSON.parse(raw)
    } catch {
      data = { error: raw }
    }
  }
  if (!res.ok) {
    const msg =
      data && typeof data === 'object' && 'error' in data
        ? String((data as { error: unknown }).error)
        : `HTTP ${res.status}`
    throw new ApiError(msg)
  }
  return data as T
}

export const api = {
  copyText: (text: string) => isDesktop()
    ? call('/api/clipboard', { method: 'POST', body: JSON.stringify({ text }) }).then(() => {})
    : navigator.clipboard.writeText(text),
  status: () => call<Status>('/api/status'),
  translate: (text: string, src: string, tgt: string, signal?: AbortSignal) =>
    call<TranslateResult>('/api/translate', {
      method: 'POST',
      body: JSON.stringify({ text, src, tgt }),
      signal,
    }),
  config: () => call<Config>('/api/config'),
  saveSettings: (body: Record<string, unknown>) =>
    call<{ ok: boolean; message: string; usable: number; hotkey_error?: string }>('/api/settings', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  languages: () =>
    call<{ all: LangOption[]; target: LangOption[]; flip: Record<string, string> }>(
      '/api/languages',
    ),
  presets: () => call<PresetsPayload>('/api/presets'),
  models: (providerID: string, key: string, provider?: Provider) =>
    call<{ models: Model[] }>('/api/models', {
      method: 'POST',
      body: JSON.stringify(provider ? { provider_id: providerID, key, provider } : { provider_id: providerID, key }),
    }),
  test: (providerID: string, modelID: string, key: string, provider?: Provider, model?: Model) =>
    call<{ ok: boolean; ms?: number; error?: string }>('/api/test', {
      method: 'POST',
      body: JSON.stringify({
        provider_id: providerID,
        model_id: modelID,
        key,
        ...(provider ? { provider } : {}),
        ...(model ? { model } : {}),
      }),
    }),
  phrases: () => call<{ items: Phrase[] }>('/api/phrases'),
  phrase: (body: Record<string, unknown>) =>
    call<{ ok?: boolean; items: Phrase[] }>('/api/phrases', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  ocr: (image: string, signal?: AbortSignal) =>
    call<{ text: string; engine: string }>('/api/ocr', {
      method: 'POST',
      body: JSON.stringify({ image }),
      signal,
    }),
  capture: (region?: { x: number; y: number; w: number; h: number }, signal?: AbortSignal) =>
    call<CaptureResult>(
      '/api/capture',
      {
        method: 'POST',
        body: JSON.stringify(region ?? {}),
        signal,
      },
    ),
  selection: (signal?: AbortSignal) =>
    call<CaptureResult>('/api/selection', {
      method: 'POST',
      body: '{}',
      signal,
    }),
  selfcheck: () => call<SelfCheck>('/api/selfcheck'),
  clearCache: () =>
    call<{ ok: boolean; cache: number }>('/api/cache/clear', {
      method: 'POST',
      body: '{}',
    }),
  updateCheck: (force = false) =>
    call<UpdateInfo>(`/api/update/check${force ? '?force=1' : ''}`),
  updateApply: (action: 'download' | 'install' | 'status' | 'cancel', skip = '') =>
    call<{ ok: boolean; state?: string; skipped?: string }>('/api/update/apply', {
      method: 'POST',
      body: JSON.stringify({ action, skip }),
    }),
  swap: (from: string, to: string, detected?: string) =>
    call<{ from: string; to: string }>(
      `/api/swap?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}` +
        (detected ? `&detected=${encodeURIComponent(detected)}` : ''),
    ),
}
