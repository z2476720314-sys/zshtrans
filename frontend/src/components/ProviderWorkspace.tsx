import { useMemo, useRef, useState } from 'react'
import {
  Alert,
  Button,
  Dropdown,
  Empty,
  Input,
  InputNumber,
  Popconfirm,
  Select,
  Switch,
  Tag,
  Tooltip,
} from 'antd'
import {
  ApiOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  DeleteOutlined,
  DownOutlined,
  ExperimentOutlined,
  PlusOutlined,
  RightOutlined,
  SettingOutlined,
  StarFilled,
  StarOutlined,
  UndoOutlined,
} from '@ant-design/icons'
import {
  api,
  ApiError,
  type Config,
  type Model,
  type PresetsPayload,
  type Provider,
} from '../api'
import { message } from '../toast'

type ModelTestState = {
  ok: boolean
  ms?: number
  error?: string
}

type Props = {
  cfg: Config
  meta: PresetsPayload | null
  providers: Provider[]
  savedProviders: Provider[]
  keys: Record<string, string>
  clearKeys: Set<string>
  defaultProvider: string
  ocrModel: string
  draftVersion: number
  onProvidersChange: (updater: (list: Provider[]) => Provider[]) => void
  onKeyChange: (keyRef: string, value: string) => void
  onToggleClearKey: (keyRef: string, clear: boolean) => void
  onDefaultProviderChange: (next: string) => void
  onOcrModelChange: (next: string) => void
  onRestoreSeed: () => void
}

export function validateBaseUrl(raw: string): string | null {
  const s = raw.trim()
  if (!s) return '接口地址不能为空'
  try {
    const u = new URL(s)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '仅支持 http 或 https 协议'
    if (u.username || u.password) return '接口地址不能包含账号或密码凭据'
    if (u.search || u.hash) return '接口地址不能包含查询参数或 # 片段'
    if (!u.hostname) return '接口地址缺少主机名'
    return null
  } catch {
    return '请输入合法的 HTTP(S) 接口地址，例如 https://api.example.com/v1'
  }
}

export function isModelEnabled(m: Model): boolean {
  return m.enabled !== false
}

function formatTokens(n?: number): string {
  if (!n || n <= 0) return ''
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, '')}M`
  if (n >= 1000) return `${Math.round(n / 1000)}K`
  return String(n)
}

function thinkingModeOf(m: Model): 'none' | 'reasoning_effort' | 'thinking_budget' {
  if (m.thinking_param === 'thinking_budget') return 'thinking_budget'
  if (m.thinking_param === 'reasoning_effort') return 'reasoning_effort'
  if (m.thinking_param === 'none') return 'none'
  return m.reasoning && m.reasoning !== 'off' ? 'reasoning_effort' : 'none'
}

export default function ProviderWorkspace({
  cfg,
  meta,
  providers,
  savedProviders,
  keys,
  clearKeys,
  defaultProvider,
  ocrModel,
  draftVersion,
  onProvidersChange,
  onKeyChange,
  onToggleClearKey,
  onDefaultProviderChange,
  onOcrModelChange,
  onRestoreSeed,
}: Props) {
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string>(() => providers[0]?.id ?? '')
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [expandedModel, setExpandedModel] = useState<string>('')
  const [manualModelId, setManualModelId] = useState('')
  const [fetchingId, setFetchingId] = useState('')
  const [testingKey, setTestingKey] = useState('')
  const [testResults, setTestResults] = useState<Record<string, ModelTestState>>({})
  const latestDraftRef = useRef({ version: draftVersion, providers })
  latestDraftRef.current = { version: draftVersion, providers }

  // 保证当前选中提供方始终有效
  const activeProvider = useMemo(() => {
    if (providers.length === 0) return null
    return providers.find((p) => p.id === selectedId) ?? providers[0]
  }, [providers, selectedId])

  const savedActive = useMemo(
    () => (activeProvider ? savedProviders.find((p) => p.id === activeProvider.id) ?? null : null),
    [activeProvider, savedProviders],
  )

  const filteredProviders = useMemo(() => {
    const k = search.trim().toLowerCase()
    if (!k) return providers
    return providers.filter(
      (p) =>
        p.label.toLowerCase().includes(k) ||
        p.id.toLowerCase().includes(k) ||
        p.base_url.toLowerCase().includes(k),
    )
  }, [providers, search])

  const patchProvider = (id: string, next: Partial<Provider>) => {
    onProvidersChange((list) => list.map((p) => (p.id === id ? { ...p, ...next } : p)))
  }

  const patchModel = (pid: string, mid: string, next: Partial<Model>) => {
    onProvidersChange((list) =>
      list.map((p) =>
        p.id !== pid
          ? p
          : { ...p, models: (p.models ?? []).map((m) => (m.id === mid ? { ...m, ...next } : m)) },
      ),
    )
  }

  const addPreset = (preset: Provider) => {
    if (providers.some((p) => p.id === preset.id)) {
      setSelectedId(preset.id)
      message.warning(`提供方 ${preset.label} 已存在，已为你定位`)
      return
    }
    onProvidersChange((list) => [...list, { ...preset, enabled: true }])
    setSelectedId(preset.id)
    setManualModelId('')
    message.success(`已添加 ${preset.label}`)
  }

  const addCustomProvider = () => {
    let idx = 1
    while (providers.some((p) => p.id === `custom-${idx}`)) idx += 1
    const id = `custom-${idx}`
    const created: Provider = {
      id,
      label: `自定义提供方 ${idx}`,
      group: '自定义',
      base_url: 'https://api.example.com/v1',
      protocol: 'openai-completions',
      enabled: true,
      key_ref: id,
      key_env: '',
      thinking_style: 'none',
      timeout: 20,
      stream: true,
      models: [],
    }
    onProvidersChange((list) => [...list, created])
    setSelectedId(id)
    setManualModelId('')
    message.success(`已新增 ${created.label}，请完善接口地址与密钥`)
  }

  const removeProvider = (p: Provider) => {
    if (defaultProvider.startsWith(`${p.id}:`)) {
      onDefaultProviderChange('')
      message.info('已移除当前默认模型所在提供方，默认引擎已切回自动路由')
    }
    if (ocrModel.startsWith(`${p.id}:`)) {
      onOcrModelChange('')
      message.info('已移除截图 OCR 模型所在提供方，识别模型已清除')
    }
    onProvidersChange((list) => list.filter((item) => item.id !== p.id))
  }

  const resetProvider = (id: string) => {
    const orig = savedProviders.find((p) => p.id === id)
    if (!orig) {
      message.info('该提供方尚未保存过，无法重置')
      return
    }
    patchProvider(id, { ...orig, models: orig.models.map((m) => ({ ...m })) })
    onKeyChange(orig.key_ref, '')
    onToggleClearKey(orig.key_ref, false)
    message.success('已重置回已保存配置')
  }

  const toggleProviderEnabled = (p: Provider, enabled: boolean) => {
    patchProvider(p.id, { enabled })
    if (!enabled) {
      if (defaultProvider.startsWith(`${p.id}:`)) {
        onDefaultProviderChange('')
        message.warning('已禁用默认模型所在提供方，默认引擎已切回自动路由')
      }
      if (ocrModel.startsWith(`${p.id}:`)) {
        onOcrModelChange('')
        message.warning('已禁用截图 OCR 所在提供方，视觉识别模型已清除')
      }
    }
  }

  const toggleModelEnabled = (p: Provider, m: Model, enabled: boolean) => {
    patchModel(p.id, m.id, { enabled })
    const full = `${p.id}:${m.id}`
    if (!enabled) {
      if (defaultProvider === full) {
        onDefaultProviderChange('')
        message.warning('当前默认模型已禁用，默认引擎已切回自动路由')
      }
      if (ocrModel === full) {
        onOcrModelChange('')
        message.warning('当前截图 OCR 模型已禁用，视觉识别模型已清除')
      }
    }
  }

  const removeModel = (p: Provider, m: Model) => {
    const full = `${p.id}:${m.id}`
    if (defaultProvider === full) {
      onDefaultProviderChange('')
      message.warning('已删除默认模型，默认引擎已切回自动路由')
    }
    if (ocrModel === full) {
      onOcrModelChange('')
      message.warning('已删除截图 OCR 模型，视觉识别模型已清除')
    }
    patchProvider(p.id, { models: (p.models ?? []).filter((x) => x.id !== m.id) })
  }

  const hasCredentialFor = (p: Provider): boolean => {
    const typed = (keys[p.key_ref] ?? '').trim()
    if (typed) return true
    if (clearKeys.has(p.key_ref)) return false
    const orig = savedProviders.find((item) => item.id === p.id)
    const sameBase =
      orig &&
      orig.base_url.replace(/\/+$/, '').toLowerCase() === p.base_url.replace(/\/+$/, '').toLowerCase() &&
      orig.key_ref === p.key_ref
    if (sameBase && cfg.api_keys?.[p.key_ref]) return true
    return Boolean(p.key_env)
  }

  const isUrlChangedFromSaved = (p: Provider): boolean => {
    const orig = savedProviders.find((item) => item.id === p.id)
    if (!orig) return false
    return orig.base_url.replace(/\/+$/, '').toLowerCase() !== p.base_url.replace(/\/+$/, '').toLowerCase()
  }

  const fetchModels = async (p: Provider) => {
    const urlErr = validateBaseUrl(p.base_url)
    if (urlErr) {
      message.error(urlErr)
      return
    }
    const reqProviderId = p.id
    const reqBaseUrl = p.base_url
    const typedKey = (keys[p.key_ref] ?? '').trim()
    if (!typedKey && clearKeys.has(p.key_ref)) {
      message.warning('密钥已标记清除，请填写新密钥后再识别模型')
      return
    }
    setFetchingId(reqProviderId)
    try {
      const res = await api.models(reqProviderId, typedKey, p)
      const currentEntry = latestDraftRef.current.providers.find((x) => x.id === reqProviderId)
      if (!currentEntry || currentEntry.base_url !== reqBaseUrl) return
      if (!res.models?.length) {
        message.warning('接口没有返回任何模型')
        return
      }
      const catalogue = new Map(res.models.map((m) => [m.id, m]))
      onProvidersChange((current) =>
        current.map((entry) => {
          if (entry.id !== reqProviderId || entry.base_url !== reqBaseUrl) return entry
          const rows = [...(entry.models ?? [])]
          const existing = new Set(rows.map((m) => m.id))
          for (const [id, incoming] of catalogue) {
            if (!existing.has(id)) {
              rows.push({
                id,
                label: incoming.label || id,
                enabled: true,
                image: incoming.image === true,
                reasoning: incoming.reasoning_levels?.includes(incoming.reasoning)
                  ? incoming.reasoning
                  : incoming.reasoning_levels?.[0] ?? 'off',
                thinking_param: incoming.thinking_param || 'none',
                thinking_budget: incoming.thinking_budget,
                temperature: incoming.temperature ?? 0.3,
                context_window: incoming.context_window,
                max_output_tokens: incoming.max_output_tokens,
                reasoning_levels: incoming.reasoning_levels,
                thinking_types: incoming.thinking_types,
                metadata_source: incoming.metadata_source ?? 'provider',
              })
            } else {
              const idx = rows.findIndex((m) => m.id === id)
              const cur = rows[idx]
              rows[idx] = {
                ...cur,
                image: incoming.image === true ? true : cur.image,
                context_window: incoming.context_window || cur.context_window,
                max_output_tokens: incoming.max_output_tokens || cur.max_output_tokens,
                reasoning_levels: incoming.reasoning_levels?.length
                  ? incoming.reasoning_levels
                  : cur.reasoning_levels,
                thinking_types: incoming.thinking_types ?? cur.thinking_types,
                metadata_source: incoming.metadata_source ?? 'provider',
              }
            }
          }
          return { ...entry, models: rows }
        }),
      )
      message.success(`已获取 ${catalogue.size} 个模型，已有手动配置已保留`)
    } catch (e) {
      message.error(e instanceof ApiError ? e.message : String(e))
    } finally {
      setFetchingId((cur) => (cur === reqProviderId ? '' : cur))
    }
  }

  const testSingleModel = async (p: Provider, m: Model) => {
    const urlErr = validateBaseUrl(p.base_url)
    if (urlErr) {
      message.error(urlErr)
      return
    }
    const typedKey = (keys[p.key_ref] ?? '').trim()
    if (!typedKey && clearKeys.has(p.key_ref)) {
      message.warning('密钥已标记清除，请先填写新密钥再测试')
      return
    }
    const resultKey = `${p.id}|${p.base_url}|${m.id}`
    const reqDraftVer = draftVersion
    setTestingKey(resultKey)
    try {
      const res = await api.test(p.id, m.id, typedKey, p, m)
      const latest = latestDraftRef.current.providers.find((x) => x.id === p.id)
      if (!latest || latest.base_url !== p.base_url) return
      if (reqDraftVer !== latestDraftRef.current.version && !latest.models.some((x) => x.id === m.id)) return
      setTestResults((prev) => ({
        ...prev,
        [resultKey]: { ok: res.ok, ms: res.ms, error: res.error },
      }))
      if (res.ok) message.success(`连通正常：${p.label} · ${m.label || m.id}（${res.ms ?? 0}ms）`)
      else message.error(res.error || '连通测试失败')
    } catch (e) {
      const errMsg = e instanceof ApiError ? e.message : String(e)
      setTestResults((prev) => ({ ...prev, [resultKey]: { ok: false, error: errMsg } }))
      message.error(errMsg)
    } finally {
      setTestingKey((cur) => (cur === resultKey ? '' : cur))
    }
  }

  const addManualModel = (p: Provider, raw: string) => {
    const id = raw.trim()
    if (!id) return
    if ((p.models ?? []).some((m) => m.id === id)) {
      message.warning('该模型 ID 已存在')
      return
    }
    patchProvider(p.id, {
      models: [
        ...(p.models ?? []),
        {
          id,
          label: id,
          enabled: true,
          image: false,
          reasoning: 'off',
          thinking_param: 'none',
          temperature: null,
        },
      ],
    })
    setManualModelId('')
  }

  const groupMenu = useMemo(() => {
    const items: {
      key: string
      label: string
      onClick?: () => void
      children?: { key: string; label: string; onClick: () => void }[]
    }[] = [
      {
        key: '__custom__',
        label: '自定义提供方（空白模板）',
        onClick: addCustomProvider,
      },
    ]
    if (!meta) return items
    const byGroup = new Map<string, Provider[]>()
    for (const preset of meta.presets) {
      const g = preset.group || '其他'
      if (!byGroup.has(g)) byGroup.set(g, [])
      byGroup.get(g)!.push(preset)
    }
    const order = meta.groups?.length ? meta.groups : [...byGroup.keys()]
    for (const g of order) {
      if (!byGroup.has(g)) continue
      items.push({
        key: g,
        label: g,
        children: byGroup.get(g)!.map((p) => ({
          key: `${g}/${p.id}`,
          label: p.label,
          onClick: () => addPreset(p),
        })),
      })
    }
    return items
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta, providers])

  const activeUrlError = activeProvider ? validateBaseUrl(activeProvider.base_url) : null
  const activeUrlChanged = activeProvider ? isUrlChangedFromSaved(activeProvider) : false
  const activeHasSavedKey = Boolean(
    activeProvider && cfg.api_keys?.[activeProvider.key_ref] && !clearKeys.has(activeProvider.key_ref),
  )

  return (
    <div className="provider-split">
      {/* 左侧：可搜索供应商列表 */}
      <aside className="provider-list-col" aria-label="模型提供方列表">
        <div className="provider-list-head">
          <Input
            size="small"
            allowClear
            placeholder="搜索提供方名称或地址…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="provider-list-actions">
            <Dropdown menu={{ items: groupMenu }} trigger={['click']}>
              <Button size="small" type="primary" icon={<PlusOutlined />} style={{ flex: 1 }}>
                新增提供方 <DownOutlined />
              </Button>
            </Dropdown>
            <Popconfirm
              title="恢复默认提供方？"
              description="会重置为内置默认提供方列表，未保存的自定义卡片将被替换"
              okText="恢复"
              cancelText="取消"
              onConfirm={onRestoreSeed}
            >
              <Tooltip title="恢复默认提供方">
                <Button size="small" icon={<UndoOutlined />} aria-label="恢复默认提供方" />
              </Tooltip>
            </Popconfirm>
          </div>
        </div>

        <div className="provider-list">
          {filteredProviders.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="无匹配提供方" />
          ) : (
            filteredProviders.map((p) => {
              const selected = activeProvider?.id === p.id
              const isInUse = defaultProvider.startsWith(`${p.id}:`)
              const enabledModels = (p.models ?? []).filter(isModelEnabled).length
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`provider-item ${selected ? 'on' : ''}`}
                  aria-current={selected ? 'true' : undefined}
                  onClick={() => {
                    setSelectedId(p.id)
                    setExpandedModel('')
                    setManualModelId('')
                  }}
                >
                  <div className="provider-item-top">
                    <i className={`status-dot ${p.enabled ? 'on' : 'off'}`} />
                    <span className="provider-item-name">{p.label || p.id}</span>
                    {isInUse && <span className="active-mark">使用中</span>}
                  </div>
                  <div className="provider-item-meta mono">
                    <span>{p.id}</span>
                    <span>·</span>
                    <span>
                      {enabledModels}/{(p.models ?? []).length} 模型
                    </span>
                    {!p.enabled && <span>· 已禁用</span>}
                  </div>
                </button>
              )
            })
          )}
        </div>
      </aside>

      {/* 右侧：当前选中提供方详情 */}
      <div className="provider-detail-col">
        {!activeProvider ? (
          <div className="card">
            <Empty description="还没有模型提供方，请在左侧点击新增" />
          </div>
        ) : (
          <>
            <div className="card">
              <div className="card-head">
                <span className="card-title">{activeProvider.label || activeProvider.id}</span>
                <Tag className="mono">{activeProvider.id}</Tag>
                {activeProvider.builtin && <Tag color="blue">内置</Tag>}
                <Switch
                  size="small"
                  checked={activeProvider.enabled}
                  checkedChildren="启用"
                  unCheckedChildren="禁用"
                  onChange={(v) => toggleProviderEnabled(activeProvider, v)}
                />
                <div className="spacer" />
                <Tooltip title="从远端接口拉取可用模型目录（支持未保存草稿）">
                  <Button
                    size="small"
                    icon={<ApiOutlined />}
                    loading={fetchingId === activeProvider.id}
                    onClick={() => void fetchModels(activeProvider)}
                  >
                    识别模型
                  </Button>
                </Tooltip>
                <Tooltip title="测试第一个已启用模型连通性">
                  <Button
                    size="small"
                    icon={<ExperimentOutlined />}
                    disabled={!(activeProvider.models ?? []).some(isModelEnabled)}
                    loading={testingKey.startsWith(`${activeProvider.id}|`)}
                    onClick={() => {
                      const first = (activeProvider.models ?? []).find(isModelEnabled)
                      if (first) void testSingleModel(activeProvider, first)
                    }}
                  >
                    测试连通
                  </Button>
                </Tooltip>
                {savedActive && (
                  <Tooltip title="重置此提供方回已保存值">
                    <Button
                      size="small"
                      aria-label="重置此提供方"
                      icon={<UndoOutlined />}
                      onClick={() => resetProvider(activeProvider.id)}
                    />
                  </Tooltip>
                )}
                <Popconfirm
                  title={`删除提供方「${activeProvider.label || activeProvider.id}」？`}
                  okText="删除"
                  cancelText="取消"
                  onConfirm={() => removeProvider(activeProvider)}
                >
                  <Tooltip title="删除该提供方">
                    <Button size="small" danger aria-label="删除该提供方" icon={<DeleteOutlined />} />
                  </Tooltip>
                </Popconfirm>
              </div>

              <div className="form-grid">
                <div className="form-field">
                  <label>提供方名称</label>
                  <Input
                    value={activeProvider.label}
                    onChange={(e) => patchProvider(activeProvider.id, { label: e.target.value })}
                    placeholder="例如：阿里云百炼"
                  />
                </div>

                <div className="form-field">
                  <label>接口协议</label>
                  <Select
                    value={activeProvider.protocol}
                    onChange={(v) => patchProvider(activeProvider.id, { protocol: v })}
                    options={(meta?.protocols.values ?? []).map((v) => ({
                      value: v,
                      label: meta?.protocols.labels?.[v] || v,
                    }))}
                  />
                </div>

                <div className="form-field full">
                  <label>Base URL（HTTP/HTTPS，不含查询参数与凭据）</label>
                  <Input
                    className="mono"
                    status={activeUrlError ? 'error' : undefined}
                    value={activeProvider.base_url}
                    onChange={(e) => {
                      patchProvider(activeProvider.id, { base_url: e.target.value })
                    }}
                    placeholder="https://api.example.com/v1"
                  />
                  {activeUrlError && <div className="field-error">{activeUrlError}</div>}
                  {!activeUrlError && activeUrlChanged && (
                    <Alert
                      type="warning"
                      showIcon
                      style={{ marginTop: 4 }}
                      message="已修改接口地址：为保护密钥安全，测活与拉取模型不会自动复用旧地址的已保存密钥，请填写目标接口的密钥。"
                    />
                  )}
                </div>

                <div className="form-field full">
                  <label>API Key（密码存储，不回显）</label>
                  <div className="key-input-row">
                    <Input.Password
                      autoComplete="new-password"
                      value={keys[activeProvider.key_ref] ?? ''}
                      onChange={(e) => {
                        onKeyChange(activeProvider.key_ref, e.target.value)
                        if (e.target.value.trim()) onToggleClearKey(activeProvider.key_ref, false)
                      }}
                      placeholder={
                        clearKeys.has(activeProvider.key_ref)
                          ? '已标记清除，保存后将移除本地密钥'
                          : activeHasSavedKey
                            ? `${cfg.key_saved}（留空保持不变）`
                            : activeProvider.key_env
                              ? `未单独填写时读取环境变量 ${activeProvider.key_env}`
                              : cfg.key_missing
                      }
                    />
                    {cfg.api_keys?.[activeProvider.key_ref] && (
                      <Button
                        danger={!clearKeys.has(activeProvider.key_ref)}
                        onClick={() => {
                          const nextClear = !clearKeys.has(activeProvider.key_ref)
                          onToggleClearKey(activeProvider.key_ref, nextClear)
                          if (nextClear) onKeyChange(activeProvider.key_ref, '')
                        }}
                      >
                        {clearKeys.has(activeProvider.key_ref) ? '撤销清除' : '清除密钥'}
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              <button
                type="button"
                className="advanced-toggle"
                aria-expanded={advancedOpen}
                onClick={() => setAdvancedOpen((v) => !v)}
              >
                {advancedOpen ? <DownOutlined /> : <RightOutlined />}
                <span>提供方默认连接与思考风格参数</span>
                <span className="count-label mono">
                  （超时 {activeProvider.timeout}s · {activeProvider.stream ? '流式' : '整包'}）
                </span>
              </button>

              {advancedOpen && (
                <div className="advanced-box form-grid">
                  <div className="form-field">
                    <label>思考参数风格</label>
                    <Select
                      value={activeProvider.thinking_style}
                      onChange={(v) => patchProvider(activeProvider.id, { thinking_style: v })}
                      options={(meta?.thinking.styles ?? []).map((v) => ({
                        value: v,
                        label: meta?.thinking.labels?.[v] || v,
                      }))}
                    />
                  </div>
                  <div className="form-field">
                    <label>请求超时 / 传输方式</label>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <InputNumber
                        min={1}
                        max={300}
                        value={activeProvider.timeout}
                        onChange={(v) => patchProvider(activeProvider.id, { timeout: Number(v) || 20 })}
                        suffix="秒"
                        style={{ width: 120 }}
                      />
                      <Switch
                        checked={activeProvider.stream}
                        checkedChildren="流式"
                        unCheckedChildren="整包"
                        onChange={(v) => patchProvider(activeProvider.id, { stream: v })}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* 模型目录 */}
            <div className="card">
              <div className="card-head">
                <span className="card-title">模型目录</span>
                <span className="count-label mono">
                  {(activeProvider.models ?? []).filter(isModelEnabled).length} /{' '}
                  {(activeProvider.models ?? []).length} 已启用
                </span>
                <div className="spacer" />
                <span className="hint">单模型可独立启停、设默认、测活并覆盖思考参数</span>
              </div>

              <div className="manual-model-row">
                <Input.Search
                  aria-label={`${activeProvider.label} 添加模型`}
                  placeholder="输入真实 Model ID 手动添加（如 deepseek-chat / qwen-plus）"
                  enterButton="添加模型"
                  value={manualModelId}
                  onChange={(e) => setManualModelId(e.target.value)}
                  onSearch={(value) => addManualModel(activeProvider, value)}
                />
              </div>

              <div className="model-list">
                {(activeProvider.models ?? []).length === 0 ? (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description="暂无模型，请点击上方「识别模型」拉取或手动输入 Model ID 添加"
                  />
                ) : (
                  (activeProvider.models ?? []).map((m) => {
                    const enabled = isModelEnabled(m)
                    const fullId = `${activeProvider.id}:${m.id}`
                    const isDefault = defaultProvider === fullId
                    const isExpanded = expandedModel === m.id
                    const resultKey = `${activeProvider.id}|${activeProvider.base_url}|${m.id}`
                    const testState = testResults[resultKey]
                    const mode = thinkingModeOf(m)
                    const levels = m.reasoning_levels?.length
                      ? m.reasoning_levels.filter((lv) => lv !== 'off')
                      : (meta?.reasoning.values ?? []).filter((lv) => lv !== 'off')
                    const canSetDefault = activeProvider.enabled && enabled && hasCredentialFor(activeProvider)

                    return (
                      <div key={m.id} className={`model-row ${enabled ? '' : 'disabled'}`}>
                        <div className="model-row-main">
                          <Switch
                            size="small"
                            aria-label={`启用模型 ${m.id}`}
                            checked={enabled}
                            onChange={(v) => toggleModelEnabled(activeProvider, m, v)}
                          />

                          <div className="model-id-col">
                            <span className="model-id mono">{m.id}</span>
                            <div className="model-meta-line">
                              {m.label && m.label !== m.id && <span>{m.label}</span>}
                              {m.image && <Tag color="cyan" style={{ marginInlineEnd: 0 }}>视觉</Tag>}
                              {m.context_window ? (
                                <span className="mono">上下文 {formatTokens(m.context_window)}</span>
                              ) : null}
                              {m.max_output_tokens ? (
                                <span className="mono">最大输出 {formatTokens(m.max_output_tokens)}</span>
                              ) : null}
                              {mode === 'reasoning_effort' && (
                                <span>推理强度：{meta?.reasoning.labels?.[m.reasoning] || m.reasoning}</span>
                              )}
                              {mode === 'thinking_budget' && (
                                <span className="mono">思考预算：{m.thinking_budget || 4096}</span>
                              )}
                              {isDefault && <Tag color="blue" style={{ marginInlineEnd: 0 }}>当前默认</Tag>}
                            </div>
                          </div>

                          {testState && (
                            <Tooltip title={testState.ok ? `响应耗时 ${testState.ms ?? 0}ms` : testState.error}>
                              <span className={`model-test-badge mono ${testState.ok ? 'ok' : 'err'}`}>
                                {testState.ok ? (
                                  <>
                                    <CheckCircleOutlined /> {testState.ms ?? 0}ms
                                  </>
                                ) : (
                                  <>
                                    <CloseCircleOutlined /> 失败
                                  </>
                                )}
                              </span>
                            </Tooltip>
                          )}

                          <div className="model-row-ops">
                            <Tooltip
                              title={
                                isDefault
                                  ? '已是当前默认模型（点击切回自动路由）'
                                  : canSetDefault
                                    ? '设为当前默认翻译模型（保存后生效）'
                                    : '需先启用提供方与模型并配置密钥'
                              }
                            >
                              <Button
                                size="small"
                                type={isDefault ? 'primary' : 'default'}
                                ghost={isDefault}
                                disabled={!isDefault && !canSetDefault}
                                aria-label={`将 ${m.id} 设为默认模型`}
                                icon={isDefault ? <StarFilled /> : <StarOutlined />}
                                onClick={() => onDefaultProviderChange(isDefault ? '' : fullId)}
                              >
                                {isDefault ? '已设默认' : '设默认'}
                              </Button>
                            </Tooltip>

                            <Tooltip title="单独测试该模型连通性">
                              <Button
                                size="small"
                                aria-label={`测试模型 ${m.id}`}
                                icon={<ExperimentOutlined />}
                                loading={testingKey === resultKey}
                                onClick={() => void testSingleModel(activeProvider, m)}
                              >
                                测试
                              </Button>
                            </Tooltip>

                            <Tooltip title="展开或收起模型独立参数" trigger={['hover']}>
                              <Button
                                size="small"
                                type={isExpanded ? 'primary' : 'default'}
                                ghost={isExpanded}
                                aria-label={`配置模型 ${m.id} 参数`}
                                icon={<SettingOutlined />}
                                onClick={() => setExpandedModel(isExpanded ? '' : m.id)}
                              >
                                参数
                              </Button>
                            </Tooltip>

                            <Popconfirm
                              title={`删除模型 ${m.id}？`}
                              okText="删除"
                              cancelText="取消"
                              onConfirm={() => removeModel(activeProvider, m)}
                            >
                              <Tooltip title="删除模型">
                                <Button
                                  size="small"
                                  type="text"
                                  danger
                                  aria-label={`删除模型 ${m.id}`}
                                  icon={<DeleteOutlined />}
                                />
                              </Tooltip>
                            </Popconfirm>
                          </div>
                        </div>

                        {isExpanded && (
                          <div className="model-params-grid">
                            <div className="form-field">
                              <label>显示名</label>
                              <Input
                                size="small"
                                value={m.label || ''}
                                placeholder={m.id}
                                onChange={(e) => patchModel(activeProvider.id, m.id, { label: e.target.value })}
                              />
                            </div>

                            <div className="form-field">
                              <label>温度（留空不发送）</label>
                              <InputNumber
                                size="small"
                                min={0}
                                max={2}
                                step={0.1}
                                placeholder="默认"
                                style={{ width: '100%' }}
                                value={m.temperature ?? undefined}
                                onChange={(x) =>
                                  patchModel(activeProvider.id, m.id, {
                                    temperature: x === null ? null : Number(x),
                                  })
                                }
                              />
                            </div>

                            <div className="form-field">
                              <label>
                                请求输出上限{m.max_output_tokens ? `（≤ ${m.max_output_tokens}）` : ''}
                              </label>
                              <InputNumber
                                size="small"
                                min={1}
                                max={m.max_output_tokens || undefined}
                                aria-label={`${m.id} 输出上限`}
                                placeholder="自动"
                                style={{ width: '100%' }}
                                value={m.output_limit || undefined}
                                onChange={(x) =>
                                  patchModel(activeProvider.id, m.id, { output_limit: Number(x) || 0 })
                                }
                              />
                            </div>

                            <div className="form-field">
                              <label>思考模式（互斥）</label>
                              <Select
                                size="small"
                                value={mode}
                                onChange={(nextMode: 'none' | 'reasoning_effort' | 'thinking_budget') => {
                                  if (nextMode === 'none') {
                                    patchModel(activeProvider.id, m.id, {
                                      thinking_param: 'none',
                                      reasoning: 'off',
                                      thinking_budget: 0,
                                    })
                                  } else if (nextMode === 'reasoning_effort') {
                                    patchModel(activeProvider.id, m.id, {
                                      thinking_param: 'reasoning_effort',
                                      reasoning: m.reasoning && m.reasoning !== 'off' ? m.reasoning : levels[0] || 'medium',
                                      thinking_budget: 0,
                                    })
                                  } else {
                                    patchModel(activeProvider.id, m.id, {
                                      thinking_param: 'thinking_budget',
                                      reasoning: 'off',
                                      thinking_budget: m.thinking_budget && m.thinking_budget >= 1024 ? m.thinking_budget : 4096,
                                    })
                                  }
                                }}
                                options={[
                                  { value: 'none', label: '关闭（不发送）' },
                                  { value: 'reasoning_effort', label: 'Reasoning Effort' },
                                  { value: 'thinking_budget', label: 'Thinking Budget' },
                                ]}
                              />
                            </div>

                            {mode === 'reasoning_effort' && (
                              <div className="form-field">
                                <label>推理强度档位</label>
                                <Select
                                  size="small"
                                  value={m.reasoning === 'off' ? levels[0] || 'medium' : m.reasoning}
                                  onChange={(lv) =>
                                    patchModel(activeProvider.id, m.id, {
                                      thinking_param: 'reasoning_effort',
                                      reasoning: lv,
                                      thinking_budget: 0,
                                    })
                                  }
                                  options={levels.map((r) => ({
                                    value: r,
                                    label: meta?.reasoning.labels?.[r] || r,
                                  }))}
                                />
                              </div>
                            )}

                            {mode === 'thinking_budget' && (
                              <div className="form-field">
                                <label>思考预算 Tokens（≥ 1024）</label>
                                <InputNumber
                                  size="small"
                                  min={1024}
                                  max={128000}
                                  step={512}
                                  style={{ width: '100%' }}
                                  value={m.thinking_budget || 4096}
                                  onChange={(val) =>
                                    patchModel(activeProvider.id, m.id, {
                                      thinking_param: 'thinking_budget',
                                      reasoning: 'off',
                                      thinking_budget: Number(val) || 4096,
                                    })
                                  }
                                />
                              </div>
                            )}

                            <div className="form-field">
                              <label>图片输入能力（用于截图 OCR）</label>
                              <Switch
                                size="small"
                                checked={m.image}
                                checkedChildren="支持图片"
                                unCheckedChildren="仅文本"
                                onChange={(checked) => {
                                  patchModel(activeProvider.id, m.id, { image: checked })
                                  if (!checked && ocrModel === fullId) {
                                    onOcrModelChange('')
                                    message.warning('已关闭当前 OCR 模型的图片能力，视觉识别模型已清除')
                                  }
                                }}
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
