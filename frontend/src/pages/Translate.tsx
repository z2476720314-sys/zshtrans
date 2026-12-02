import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent } from 'react'
import { Button, Empty, Input, Modal, Popconfirm, Select, Spin, Switch, Tooltip } from 'antd'
import { message } from '../toast'
import {
  BookOutlined,
  CameraOutlined,
  ClearOutlined,
  CloseCircleFilled,
  CloseOutlined,
  CopyOutlined,
  DeleteOutlined,
  DownloadOutlined,
  HistoryOutlined,
  PictureOutlined,
  RetweetOutlined,
  SelectOutlined,
  SendOutlined,
  StarOutlined,
  SwapOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons'
import { api, ApiError, type LangOption, type Phrase, type ProviderStatus, type TranslateResult } from '../api'
import { briefError, type BriefError } from '../errors'
import {
  appendHistory,
  clearHistory,
  formatHistoryTime,
  loadHistory,
  removeHistory,
  type HistoryEntry,
} from '../history'
import type { InsertSignal } from '../App'

type Props = {
  active: boolean
  localAccess: boolean
  initialDirection?: { src: string; tgt: string }
  languages: LangOption[]
  targetLanguages: LangOption[]
  providers?: ProviderStatus[]
  defaultProvider?: string
  switchingProvider?: boolean
  onSelectProvider?: (name: string) => void | Promise<void>
  onTranslated: (res: TranslateResult | null) => void
  /** 常用语「插入」信号：n 变化即插入一次 */
  insert?: InsertSignal | null
  phrasesRev?: number
  onPhrasesChanged?: () => void
}

type SideTab = 'phrases' | 'history'

type BackCheckState = {
  busy: boolean
  text: string
  tgt: string
  provider: string
  ms: number
  error: string
}

const FLIP: Record<string, string> = { zh: 'ru' }
for (const id of ['ru', 'en', 'ja', 'ko', 'fr', 'de', 'es', 'pt', 'it', 'ar', 'tr', 'vi', 'th', 'id']) {
  FLIP[id] = 'zh'
}

/** 本地交换语向，语义同 internal/lang.Swap */
function localSwap(src: string, tgt: string, detected?: string): [string, string] {
  const base = src === 'auto' ? detected || 'ru' : src
  const newTgt = base === tgt ? FLIP[tgt] || 'ru' : base
  const newSrc = tgt === newTgt ? 'auto' : tgt
  return [newSrc, newTgt]
}

function readFileAsDataURL(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}

export default function Translate({
  active,
  localAccess,
  initialDirection,
  languages,
  targetLanguages,
  providers = [],
  defaultProvider = '',
  switchingProvider = false,
  onSelectProvider,
  onTranslated,
  insert,
  phrasesRev = 0,
  onPhrasesChanged,
}: Props) {
  const [src, setSrc] = useState('auto')
  const [tgt, setTgt] = useState('zh')
  const directionLoaded = useRef(false)
  const [text, setText] = useState('')
  const [out, setOut] = useState('')
  const [busy, setBusy] = useState(false)
  const [meta, setMeta] = useState<TranslateResult | null>(null)
  const [ocrBusy, setOcrBusy] = useState(false)
  const [ocrOnly, setOcrOnly] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [err, setErr] = useState<BriefError | null>(null)
  const request = useRef<AbortController | null>(null)
  const backReq = useRef<AbortController | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  // 回译核对
  const [backCheck, setBackCheck] = useState<BackCheckState | null>(null)

  // 侧边工具栏（常用语速查 / 本地翻译历史）
  const [sideOpen, setSideOpen] = useState(false)
  const [sideTab, setSideTab] = useState<SideTab>('history')
  const [sideKeyword, setSideKeyword] = useState('')
  const [history, setHistory] = useState<HistoryEntry[]>(() => loadHistory())
  const [phrases, setPhrases] = useState<Phrase[]>([])
  const [phrasesLoading, setPhrasesLoading] = useState(false)

  // 一键存为常用语弹窗
  const [saveModalOpen, setSaveModalOpen] = useState(false)
  const [saveDesc, setSaveDesc] = useState('')
  const [saveContent, setSaveContent] = useState('')
  const [savingPhrase, setSavingPhrase] = useState(false)

  const cancelBackCheck = useCallback(() => {
    backReq.current?.abort()
    backReq.current = null
    setBackCheck(null)
  }, [])

  const cancel = useCallback(() => {
    request.current?.abort()
    request.current = null
    setBusy(false)
    setOcrBusy(false)
    cancelBackCheck()
  }, [cancelBackCheck])

  useEffect(
    () => () => {
      request.current?.abort()
      backReq.current?.abort()
    },
    [],
  )

  useEffect(() => {
    if (!initialDirection || directionLoaded.current) return
    directionLoaded.current = true
    setSrc(initialDirection.src)
    setTgt(initialDirection.tgt)
  }, [initialDirection])

  // 打开常用语侧栏或常用语有变更时刷新
  useEffect(() => {
    if (!localAccess || !sideOpen || sideTab !== 'phrases') return
    let alive = true
    setPhrasesLoading(true)
    void api
      .phrases()
      .then((res) => {
        if (alive) setPhrases(res.items ?? [])
      })
      .catch(() => {
        /* 静默 */
      })
      .finally(() => {
        if (alive) setPhrasesLoading(false)
      })
    return () => {
      alive = false
    }
  }, [localAccess, sideOpen, sideTab, phrasesRev])

  const direction = (from: string, to: string) => {
    cancel()
    setSrc(from)
    setTgt(to)
    setMeta(null)
    setErr(null)
    if (localAccess) {
      void api
        .saveSettings({ src_lang: from, tgt_lang: to })
        .catch(() => message.error('语向未保存，快捷翻译仍使用上次设置'))
    }
  }

  const chars = useMemo(() => Array.from(text).length, [text])
  const outChars = useMemo(() => Array.from(out).length, [out])

  const recordHistory = useCallback((sourceText: string, res: TranslateResult) => {
    setHistory((prev) =>
      appendHistory(prev, {
        source: sourceText,
        target: res.text,
        src: res.src,
        tgt: res.tgt,
        provider: res.provider,
        ms: res.ms,
      }),
    )
  }, [])

  const runTranslate = useCallback(
    async (overrideText?: string, overrideSrc?: string, overrideTgt?: string) => {
      if (request.current) return
      const body = (overrideText ?? text).trim()
      if (!body) {
        message.warning('请先输入要翻译的文本')
        return
      }
      const useSrc = overrideSrc ?? src
      const useTgt = overrideTgt ?? tgt
      cancelBackCheck()
      setBusy(true)
      setErr(null)
      setOut('')
      setMeta(null)
      const owner = new AbortController()
      request.current = owner
      try {
        const res = await api.translate(body, useSrc, useTgt, owner.signal)
        if (request.current !== owner) return
        setOut(res.text)
        setMeta(res)
        onTranslated(res)
        recordHistory(body, res)
      } catch (e) {
        if (owner.signal.aborted || request.current !== owner) return
        const brief = briefError(e)
        setOut('')
        setMeta(null)
        setErr(brief)
        onTranslated(null)
        message.error(brief.title)
      } finally {
        if (request.current === owner) {
          request.current = null
          setBusy(false)
        }
      }
    },
    [text, src, tgt, cancelBackCheck, onTranslated, recordHistory],
  )

  // Ctrl+Enter 翻译，Ctrl+Shift+C 复制译文
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!active) return
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault()
        void runTranslate()
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'c' && out) {
        e.preventDefault()
        void copy()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // 常用语「插入」信号
  useEffect(() => {
    if (!insert) return
    cancel()
    const nextText = insert.autoTranslate
      ? insert.text
      : text
        ? `${text}\n${insert.text}`
        : insert.text
    setText(nextText)
    if (insert.autoTranslate) {
      setTimeout(() => void runTranslate(nextText), 0)
    }
    // 仅响应新的插入信号，避免用户输入时重复触发
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [insert])

  const swap = () => {
    const detected = meta?.src && meta.src !== 'auto' ? meta.src : undefined
    const [nextSrc, nextTgt] = localSwap(src, tgt, detected)
    direction(nextSrc, nextTgt)
    if (out) {
      setText(out)
      setOut(text)
    }
  }

  const copy = async (content?: string) => {
    const targetText = content ?? out
    if (!targetText) return
    try {
      await api.copyText(targetText)
      message.success('译文已复制')
    } catch {
      message.error('复制失败，请手动选择')
    }
  }

  const runOcrFile = async (file: Blob) => {
    if (!localAccess) return
    if (request.current) return
    const owner = new AbortController()
    request.current = owner
    setOcrBusy(true)
    setErr(null)
    cancelBackCheck()
    try {
      const dataUrl = await readFileAsDataURL(file)
      if (owner.signal.aborted || request.current !== owner) return
      const res = await api.ocr(dataUrl, owner.signal)
      if (owner.signal.aborted || request.current !== owner) return
      const recognized = (res.text ?? '').trim()
      if (!recognized) {
        message.warning('未在图片中识别到文字')
        return
      }
      setText(recognized)
      setOut('')
      setMeta(null)
      if (ocrOnly) {
        message.success(`已识别文字（${res.engine || 'OCR'}）`)
        return
      }
      setBusy(true)
      const translated = await api.translate(recognized, src, tgt, owner.signal)
      if (owner.signal.aborted || request.current !== owner) return
      setOut(translated.text)
      setMeta(translated)
      onTranslated(translated)
      recordHistory(recognized, translated)
      message.success(`图片识字并翻译完成（${res.engine || translated.provider}）`)
    } catch (e) {
      if (owner.signal.aborted || request.current !== owner) return
      const brief = briefError(e)
      setErr(brief)
      message.error(brief.title)
    } finally {
      if (request.current === owner) {
        request.current = null
        setOcrBusy(false)
        setBusy(false)
      }
    }
  }

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!localAccess) return
    const items = e.clipboardData?.items
    if (!items) return
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile()
        if (file) {
          e.preventDefault()
          void runOcrFile(file)
          return
        }
      }
    }
  }

  const onDragOver = (e: DragEvent<HTMLElement>) => {
    if (!localAccess) return
    if (Array.from(e.dataTransfer?.types ?? []).includes('Files')) {
      e.preventDefault()
      setDragOver(true)
    }
  }

  const onDragLeave = (e: DragEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setDragOver(false)
    }
  }

  const onDrop = (e: DragEvent<HTMLElement>) => {
    setDragOver(false)
    if (!localAccess) return
    const file = Array.from(e.dataTransfer?.files ?? []).find((f) => f.type.startsWith('image/'))
    if (file) {
      e.preventDefault()
      void runOcrFile(file)
    }
  }

  const shot = async () => {
    if (request.current) return
    const owner = new AbortController()
    request.current = owner
    setOcrBusy(true)
    cancelBackCheck()
    try {
      const res = await api.capture(undefined, owner.signal)
      if (request.current !== owner || res.action === 'cancel' || res.action === 'complete') return
      setText(res.source)
      setOut(res.action === 'ocr' ? '' : res.text)
      setMeta(res.action === 'ocr' ? null : res)
      setErr(null)
      onTranslated(res.action === 'ocr' ? null : res)
      if (res.action !== 'ocr' && res.text) recordHistory(res.source, res)
      message.success(res.action === 'ocr' ? '识别文字已填入原文' : `截图翻译完成（${res.engine || res.provider}）`)
    } catch (e) {
      if (owner.signal.aborted || request.current !== owner) return
      message.error(briefError(e).title)
    } finally {
      if (request.current === owner) {
        request.current = null
        setOcrBusy(false)
      }
    }
  }

  const grab = async () => {
    if (request.current) return
    const owner = new AbortController()
    request.current = owner
    setOcrBusy(true)
    cancelBackCheck()
    try {
      const res = await api.selection(owner.signal)
      if (request.current !== owner) return
      setText(res.source)
      setOut(res.text)
      setMeta(res)
      setErr(null)
      onTranslated(res)
      if (res.text) recordHistory(res.source, res)
      message.success(`已取到选中文本（${res.provider}）`)
    } catch (e) {
      if (owner.signal.aborted || request.current !== owner) return
      message.error(briefError(e).title)
    } finally {
      if (request.current === owner) {
        request.current = null
        setOcrBusy(false)
      }
    }
  }

  // 一键反向回译核对
  const runBackCheck = async () => {
    if (!out.trim()) return
    backReq.current?.abort()
    const owner = new AbortController()
    backReq.current = owner
    const currentTgt = meta?.tgt || tgt
    const backTgt =
      meta?.src && meta.src !== 'auto' && meta.src !== currentTgt
        ? meta.src
        : currentTgt === 'zh'
          ? 'ru'
          : 'zh'
    setBackCheck({ busy: true, text: '', tgt: backTgt, provider: '', ms: 0, error: '' })
    try {
      const res = await api.translate(out, currentTgt, backTgt, owner.signal)
      if (backReq.current !== owner) return
      setBackCheck({
        busy: false,
        text: res.text,
        tgt: res.tgt || backTgt,
        provider: res.provider,
        ms: res.ms,
        error: '',
      })
    } catch (e) {
      if (owner.signal.aborted || backReq.current !== owner) return
      setBackCheck({
        busy: false,
        text: '',
        tgt: backTgt,
        provider: '',
        ms: 0,
        error: briefError(e).title,
      })
    } finally {
      if (backReq.current === owner) {
        backReq.current = null
      }
    }
  }

  const openSavePhrase = (content: string) => {
    setSaveDesc('')
    setSaveContent(content)
    setSaveModalOpen(true)
  }

  const submitSavePhrase = async () => {
    const body = saveContent.trim()
    if (!body) {
      message.warning('内容不能为空')
      return
    }
    setSavingPhrase(true)
    try {
      await api.phrase({ action: 'add', desc: saveDesc.trim(), content: body })
      setSaveModalOpen(false)
      onPhrasesChanged?.()
      message.success('已保存到常用语')
    } catch (e) {
      message.error(e instanceof ApiError ? e.message : '保存常用语失败')
    } finally {
      setSavingPhrase(false)
    }
  }

  const exportHistory = () => {
    if (history.length === 0) {
      message.info('当前没有可导出的翻译历史')
      return
    }
    const blob = new Blob([JSON.stringify(history, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `zshtrans-history-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
    message.success(`已导出 ${history.length} 条翻译历史`)
  }

  const langLabel = useCallback(
    (code: string) =>
      targetLanguages.find((l) => l.value === code)?.label ||
      languages.find((l) => l.value === code)?.label ||
      code,
    [languages, targetLanguages],
  )

  const providerLabel = useCallback(
    (name: string) => {
      if (name === 'cache') return '本地缓存'
      return providers.find((p) => p.name === name)?.label || name
    },
    [providers],
  )

  const modelOptions = useMemo(() => {
    const llm = providers.filter((p) => p.name.includes(':'))
    const direct = providers.filter((p) => !p.name.includes(':'))
    const groups: { label: string; options: { value: string; label: string }[] }[] = [
      { label: '路由策略', options: [{ value: '', label: '自动路由（按健康度轮转）' }] },
    ]
    if (llm.length > 0) {
      groups.push({
        label: '已配置大模型',
        options: llm.map((p) => ({
          value: p.name,
          label: `${p.healthy ? '' : '[冷却] '}${p.label || p.name}`,
        })),
      })
    }
    if (direct.length > 0) {
      groups.push({
        label: '直连翻译引擎',
        options: direct.map((p) => ({
          value: p.name,
          label: `${p.healthy ? '' : '[冷却] '}${p.label || p.name}`,
        })),
      })
    }
    return groups
  }, [providers])

  const filteredHistory = useMemo(() => {
    const k = sideKeyword.trim().toLowerCase()
    if (!k) return history
    return history.filter(
      (item) => item.source.toLowerCase().includes(k) || item.target.toLowerCase().includes(k),
    )
  }, [history, sideKeyword])

  const filteredPhrases = useMemo(() => {
    const k = sideKeyword.trim().toLowerCase()
    if (!k) return phrases
    return phrases.filter(
      (item) => item.desc.toLowerCase().includes(k) || item.content.toLowerCase().includes(k),
    )
  }, [phrases, sideKeyword])

  const toggleSide = (target: SideTab) => {
    if (sideOpen && sideTab === target) {
      setSideOpen(false)
    } else {
      setSideTab(target)
      setSideOpen(true)
    }
  }

  const applySidePhrase = (content: string, immediate: boolean) => {
    cancel()
    const nextText = immediate ? content : text ? `${text}\n${content}` : content
    setText(nextText)
    if (immediate) {
      setTimeout(() => void runTranslate(nextText), 0)
    }
  }

  return (
    <div className="tr-layout">
      <div className="tr-main">
        <div className="tr-toolbar">
          {localAccess && onSelectProvider ? (
            <>
              <span className="count-label">生效引擎</span>
              <Select
                size="small"
                className="tr-model-select"
                aria-label="当前生效翻译引擎"
                value={defaultProvider || ''}
                loading={switchingProvider}
                showSearch
                optionFilterProp="label"
                popupMatchSelectWidth={false}
                options={modelOptions}
                onChange={(v) => void onSelectProvider(v)}
              />
            </>
          ) : (
            <span className="count-label">
              引擎：{defaultProvider ? providerLabel(defaultProvider) : '自动路由'}
            </span>
          )}

          <div className="spacer" />

          {localAccess && (
            <Tooltip title="开启后，粘贴或拖入图片仅识别文字填入原文，不自动发起翻译">
              <span className="count-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span>图片仅识字</span>
                <Switch size="small" checked={ocrOnly} onChange={setOcrOnly} aria-label="图片仅识字" />
              </span>
            </Tooltip>
          )}

          {localAccess && (
            <Button
              size="small"
              type={sideOpen && sideTab === 'phrases' ? 'primary' : 'default'}
              icon={<BookOutlined />}
              onClick={() => toggleSide('phrases')}
            >
              常用语
            </Button>
          )}

          <Button
            size="small"
            type={sideOpen && sideTab === 'history' ? 'primary' : 'default'}
            icon={<HistoryOutlined />}
            onClick={() => toggleSide('history')}
          >
            历史{history.length > 0 ? ` (${history.length})` : ''}
          </Button>
        </div>

        <div className="workgrid">
          <section
            className={`panel ${dragOver ? 'drag-over' : ''}`}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
          >
            <div className="panel-head">
              <Select
                size="small"
                variant="borderless"
                className="langsel"
                aria-label="原文语言"
                value={src}
                onChange={(value) => {
                  direction(value, tgt)
                  setOut('')
                }}
                options={languages}
                popupMatchSelectWidth={false}
              />
              {meta?.src && src === 'auto' && meta.src !== 'auto' && (
                <span className="meta-chip">已识别：{langLabel(meta.src)}</span>
              )}
              <div className="spacer" />
              <Tooltip title="交换语向并互换内容">
                <button className="swap-btn" aria-label="交换语向" onClick={() => void swap()} type="button">
                  <SwapOutlined />
                </button>
              </Tooltip>
            </div>

            <div className="panel-body">
              <textarea
                className="editor"
                aria-label="原文"
                value={text}
                onPaste={onPaste}
                onChange={(e) => {
                  cancel()
                  setText(e.target.value)
                }}
                placeholder={
                  localAccess
                    ? '输入或粘贴客户消息、商品标题；支持 Ctrl+V 粘贴或拖入图片直接识字翻译…'
                    : '输入或粘贴要翻译的文本… Ctrl+Enter 翻译'
                }
                spellCheck={false}
              />
              {dragOver && (
                <div className="drop-mask">
                  <PictureOutlined style={{ fontSize: 22 }} />
                  <span>松开鼠标识别图片文字{ocrOnly ? '' : '并翻译'}</span>
                </div>
              )}
            </div>

            <div className="panel-foot">
              <Button
                type="primary"
                icon={<ThunderboltOutlined />}
                loading={busy}
                disabled={ocrBusy}
                onClick={() => void runTranslate()}
              >
                翻译 <kbd>Ctrl+↵</kbd>
              </Button>
              {localAccess && (
                <Button icon={<CameraOutlined />} loading={ocrBusy} onClick={() => void shot()}>
                  截图取词
                </Button>
              )}
              {localAccess && (
                <Button icon={<SelectOutlined />} loading={ocrBusy} onClick={() => void grab()}>
                  划词取词
                </Button>
              )}
              {localAccess && (
                <>
                  <Tooltip title="从本地选择图片进行 OCR 识字">
                    <Button
                      icon={<PictureOutlined />}
                      loading={ocrBusy}
                      aria-label="选择图片识字"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      传图
                    </Button>
                  </Tooltip>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      e.target.value = ''
                      if (f) void runOcrFile(f)
                    }}
                  />
                </>
              )}
              <Button
                icon={<ClearOutlined />}
                onClick={() => {
                  cancel()
                  setText('')
                  setOut('')
                  setMeta(null)
                  setErr(null)
                  onTranslated(null)
                }}
              >
                清空
              </Button>
              <div className="spacer" />
              <span className="mono count-label">{chars} 字符</span>
            </div>
          </section>

          <section className="panel">
            <div className="panel-head">
              <Select
                size="small"
                variant="borderless"
                className="langsel"
                aria-label="译文语言"
                value={tgt}
                onChange={(value) => {
                  direction(src, value)
                  setOut('')
                }}
                options={targetLanguages}
                popupMatchSelectWidth={false}
              />
              <div className="spacer" />
              {meta && (
                <span className="pill meta-chip accent mono">
                  {meta.tgt !== tgt && `译为${langLabel(meta.tgt)} · `}
                  {providerLabel(meta.provider)} · {meta.ms}ms
                </span>
              )}
              <Tooltip title="反向回译核对语气与含义">
                <Button
                  size="small"
                  type="text"
                  aria-label="回译核对"
                  icon={<RetweetOutlined />}
                  loading={backCheck?.busy}
                  disabled={!out || busy}
                  onClick={() => void runBackCheck()}
                >
                  回译
                </Button>
              </Tooltip>
              {localAccess && (
                <Tooltip title="将当前译文存为常用语">
                  <Button
                    size="small"
                    type="text"
                    aria-label="存为常用语"
                    icon={<StarOutlined />}
                    disabled={!out}
                    onClick={() => openSavePhrase(out)}
                  />
                </Tooltip>
              )}
              <Tooltip title="复制译文 (Ctrl+Shift+C)">
                <Button
                  aria-label="复制译文"
                  size="small"
                  type="text"
                  icon={<CopyOutlined />}
                  disabled={!out}
                  onClick={() => void copy()}
                />
              </Tooltip>
            </div>

            <div className="panel-body">
              {out ? (
                <div className="outtext" aria-label="译文" aria-live="polite">
                  {out}
                </div>
              ) : busy || ocrBusy ? (
                <div className="outtext pending">
                  <Spin size="small" />
                  <span>{ocrBusy && !busy ? '正在识别图片文字…' : '正在翻译…'}</span>
                  <Button size="small" onClick={cancel}>
                    取消
                  </Button>
                </div>
              ) : err ? (
                <div className="errbox">
                  <div className="errhead">
                    <CloseCircleFilled />
                    <span>翻译失败</span>
                    <div className="spacer" />
                    <Button size="small" type="text" onClick={() => setErr(null)}>
                      关闭
                    </Button>
                  </div>
                  <ol className="errlist">
                    {err.items.length > 1 ? (
                      err.items.map((t, i) => <li key={i}>{t}</li>)
                    ) : (
                      <li>{err.detail}</li>
                    )}
                  </ol>
                </div>
              ) : (
                <div className="outtext empty">译文会显示在这里</div>
              )}

              {backCheck && (
                <div className="backcheck-box" aria-label="回译核对结果">
                  <div className="backcheck-head">
                    <RetweetOutlined />
                    <span>回译核对（译回{langLabel(backCheck.tgt)}）</span>
                    {!backCheck.busy && !backCheck.error && (
                      <span className="mono count-label">
                        {providerLabel(backCheck.provider)} · {backCheck.ms}ms
                      </span>
                    )}
                    <div className="spacer" />
                    {backCheck.text && (
                      <Tooltip title="复制回译结果">
                        <Button
                          size="small"
                          type="text"
                          aria-label="复制回译结果"
                          icon={<CopyOutlined />}
                          onClick={() => void copy(backCheck.text)}
                        />
                      </Tooltip>
                    )}
                    <Button
                      size="small"
                      type="text"
                      aria-label="关闭回译核对"
                      icon={<CloseOutlined />}
                      onClick={cancelBackCheck}
                    />
                  </div>
                  {backCheck.busy ? (
                    <div className="count-label" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Spin size="small" />
                      <span>正在回译核对…</span>
                    </div>
                  ) : backCheck.error ? (
                    <div className="field-error">{backCheck.error}</div>
                  ) : (
                    <div className="backcheck-text">{backCheck.text}</div>
                  )}
                </div>
              )}
            </div>

            <div className="panel-foot">
              <span className="mono count-label">{out ? `${outChars} 字符` : '等待译文'}</span>
              <div className="spacer" />
              {out && (
                <Button size="small" icon={<CopyOutlined />} onClick={() => void copy()}>
                  复制译文
                </Button>
              )}
            </div>
          </section>
        </div>
      </div>

      {sideOpen && (
        <aside className="tr-side" aria-label="常用语与历史侧栏">
          <div className="tr-side-head">
            <div className="side-tabs">
              {localAccess && (
                <button
                  type="button"
                  className={sideTab === 'phrases' ? 'on' : ''}
                  onClick={() => setSideTab('phrases')}
                >
                  常用语
                </button>
              )}
              <button
                type="button"
                className={sideTab === 'history' ? 'on' : ''}
                onClick={() => setSideTab('history')}
              >
                历史 ({history.length})
              </button>
            </div>
            <div className="spacer" />
            <Button
              size="small"
              type="text"
              aria-label="关闭侧栏"
              icon={<CloseOutlined />}
              onClick={() => setSideOpen(false)}
            />
          </div>

          <div className="tr-side-tools">
            <Input
              size="small"
              allowClear
              placeholder={sideTab === 'phrases' ? '搜索常用语…' : '搜索历史记录…'}
              value={sideKeyword}
              onChange={(e) => setSideKeyword(e.target.value)}
            />
            {sideTab === 'history' && (
              <>
                <Tooltip title="导出历史为 JSON">
                  <Button
                    size="small"
                    icon={<DownloadOutlined />}
                    aria-label="导出历史"
                    onClick={exportHistory}
                  />
                </Tooltip>
                <Popconfirm
                  title="清空全部本地翻译历史？"
                  okText="清空"
                  cancelText="取消"
                  onConfirm={() => {
                    setHistory(clearHistory())
                    message.success('翻译历史已清空')
                  }}
                >
                  <Tooltip title="清空历史">
                    <Button size="small" danger icon={<DeleteOutlined />} aria-label="清空历史" />
                  </Tooltip>
                </Popconfirm>
              </>
            )}
          </div>

          <div className="tr-side-list">
            {sideTab === 'phrases' && localAccess ? (
              phrasesLoading ? (
                <div className="hint" style={{ padding: 12 }}>
                  加载常用语中…
                </div>
              ) : filteredPhrases.length === 0 ? (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={phrases.length === 0 ? '暂无常用语' : '未找到匹配项'}
                />
              ) : (
                filteredPhrases.map((it) => (
                  <div className="side-item" key={it.id}>
                    {it.desc && <div className="side-item-desc">{it.desc}</div>}
                    <div className="side-item-src">{it.content}</div>
                    <div className="side-item-ops">
                      <Button
                        size="small"
                        type="primary"
                        ghost
                        icon={<ThunderboltOutlined />}
                        onClick={() => applySidePhrase(it.content, true)}
                      >
                        插入即译
                      </Button>
                      <Button
                        size="small"
                        icon={<SendOutlined />}
                        onClick={() => applySidePhrase(it.content, false)}
                      >
                        插入
                      </Button>
                      <Tooltip title="复制内容">
                        <Button
                          size="small"
                          type="text"
                          aria-label="复制常用语"
                          icon={<CopyOutlined />}
                          onClick={() => void copy(it.content)}
                        />
                      </Tooltip>
                    </div>
                  </div>
                ))
              )
            ) : filteredHistory.length === 0 ? (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={history.length === 0 ? '暂无翻译历史' : '未找到匹配记录'}
              />
            ) : (
              filteredHistory.map((item) => (
                <div className="side-item" key={item.id}>
                  <div className="side-item-top mono">
                    <span>
                      {langLabel(item.src)} → {langLabel(item.tgt)}
                    </span>
                    <div className="spacer" />
                    <span>{formatHistoryTime(item.createdAt)}</span>
                  </div>
                  <div className="side-item-src">{item.source}</div>
                  <div className="side-item-dst">{item.target}</div>
                  <div className="side-item-ops">
                    <Button
                      size="small"
                      onClick={() => {
                        cancel()
                        setText(item.source)
                        setOut(item.target)
                        setMeta({
                          text: item.target,
                          provider: item.provider,
                          ms: item.ms,
                          src: item.src,
                          tgt: item.tgt,
                        })
                      }}
                    >
                      回填
                    </Button>
                    <Tooltip title="复制译文">
                      <Button
                        size="small"
                        type="text"
                        aria-label="复制历史译文"
                        icon={<CopyOutlined />}
                        onClick={() => void copy(item.target)}
                      />
                    </Tooltip>
                    {localAccess && (
                      <Tooltip title="存为常用语">
                        <Button
                          size="small"
                          type="text"
                          aria-label="保存历史到常用语"
                          icon={<StarOutlined />}
                          onClick={() => openSavePhrase(item.target)}
                        />
                      </Tooltip>
                    )}
                    <div className="spacer" />
                    <Tooltip title="删除此条">
                      <Button
                        size="small"
                        type="text"
                        danger
                        aria-label="删除历史记录"
                        icon={<DeleteOutlined />}
                        onClick={() => setHistory((prev) => removeHistory(prev, item.id))}
                      />
                    </Tooltip>
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>
      )}

      <Modal
        title="保存到常用语"
        open={saveModalOpen}
        onCancel={() => setSaveModalOpen(false)}
        onOk={() => void submitSavePhrase()}
        confirmLoading={savingPhrase}
        okText="保存"
        cancelText="取消"
        destroyOnHidden
      >
        <div className="row" style={{ marginTop: 12 }}>
          <label>备注</label>
          <Input
            value={saveDesc}
            onChange={(e) => setSaveDesc(e.target.value)}
            placeholder="例如：俄语催收货好评回复"
            maxLength={40}
          />
        </div>
        <div className="row" style={{ alignItems: 'start' }}>
          <label style={{ paddingTop: 6 }}>内容</label>
          <Input.TextArea
            value={saveContent}
            onChange={(e) => setSaveContent(e.target.value)}
            rows={5}
          />
        </div>
      </Modal>
    </div>
  )
}
