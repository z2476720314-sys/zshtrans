import { useCallback, useEffect, useMemo, useState } from 'react'
import { Badge, Button, Tooltip } from 'antd'
import { message } from './toast'
import {
  BulbOutlined,
  CheckOutlined,
  CloseOutlined,
  CopyOutlined,
  DesktopOutlined,
  DownOutlined,
  MoonOutlined,
  SettingOutlined,
  SunOutlined,
  TranslationOutlined,
  UnorderedListOutlined,
  UpOutlined,
} from '@ant-design/icons'
import { api, ApiError, type LangOption, type ProviderStatus, type Status, type TranslateResult } from './api'
import { useEvents } from './hooks'
import { themeModeLabel, type ResolvedTheme, type ThemeMode } from './theme'
import Translate from './pages/Translate'
import Phrases from './pages/Phrases'
import Settings, { type SettingsSection } from './pages/Settings'
import UpdatePanel from './components/UpdatePanel'

const TABS = [
  { key: 'translate', label: '翻译', icon: <TranslationOutlined /> },
  { key: 'phrases', label: '常用语', icon: <UnorderedListOutlined /> },
  { key: 'settings', label: '设置', icon: <SettingOutlined /> },
] as const

type TabKey = (typeof TABS)[number]['key']

type Popup = {
  source: string
  text: string
  provider: string
  ms: number
  engine?: string
}

export type InsertSignal = {
  text: string
  n: number
  autoTranslate?: boolean
}

type AppProps = {
  themeMode?: ThemeMode
  resolvedTheme?: ResolvedTheme
  onCycleTheme?: () => void
}

export default function App({
  themeMode = 'system',
  resolvedTheme = 'dark',
  onCycleTheme,
}: AppProps) {
  const [tab, setTab] = useState<TabKey>('translate')
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('providers')
  const [status, setStatus] = useState<Status | null>(null)
  const [languages, setLanguages] = useState<LangOption[]>([])
  const [targetLanguages, setTargetLanguages] = useState<LangOption[]>([])
  const [used, setUsed] = useState<{ provider: string; ms: number } | null>(null)
  const [popup, setPopup] = useState<Popup | null>(null)
  const [insert, setInsert] = useState<InsertSignal | null>(null)
  const [chainOpen, setChainOpen] = useState(false)
  const [switchingModel, setSwitchingModel] = useState(false)
  const [phrasesRev, setPhrasesRev] = useState(0)

  const refresh = useCallback(async () => {
    try {
      const [st, lg] = await Promise.all([api.status(), api.languages()])
      setStatus(st)
      setLanguages(lg.all ?? [])
      setTargetLanguages(lg.target ?? [])
    } catch {
      /* 后端尚未就绪时静默重试 */
    }
  }, [])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => void refresh(), 15000)
    return () => window.clearInterval(timer)
  }, [refresh])

  // 托盘入口通过 URL hash 指定落地页（#settings / #phrases / #selfcheck）
  useEffect(() => {
    const apply = () => {
      const raw = window.location.hash.replace(/^#/, '')
      if (!raw) return
      if (raw === 'selfcheck') {
        setTab('settings')
        setSettingsSection('diagnostics')
        window.history.replaceState(null, '', window.location.pathname + window.location.search)
        return
      }
      if (TABS.some((t) => t.key === raw)) {
        setTab(raw as TabKey)
        window.history.replaceState(null, '', window.location.pathname + window.location.search)
      }
    }
    apply()
    window.addEventListener('hashchange', apply)
    return () => window.removeEventListener('hashchange', apply)
  }, [])

  const online = useEvents((ev) => {
    if (ev.kind === 'ready') {
      // 通道就绪心跳
    } else if (ev.kind === 'popup' && ev.data) {
      if (!status?.desktop) setPopup(ev.data as Popup)
      void refresh()
    } else if (ev.kind === 'log') {
      message.error(typeof ev.data === 'string' ? ev.data : '热键执行失败')
    } else if (ev.kind === 'toggle') {
      message.info('主窗口显隐热键已触发')
    }
  }, status?.local ?? false)

  // 划词弹窗：点击外部 / 按 Esc 关闭
  useEffect(() => {
    if (!popup) return
    const onDown = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null
      if (el?.closest('.popup-wrap')) return
      setPopup(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPopup(null)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    const timer = window.setTimeout(() => setPopup(null), 15000)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [popup])

  // 底部链路浮层：点击外部 / 按 Esc 关闭
  useEffect(() => {
    if (!chainOpen) return
    const onDown = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null
      if (el?.closest('.chain-drawer') || el?.closest('.statusbar')) return
      setChainOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setChainOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [chainOpen])

  const onTranslated = useCallback(
    (res: TranslateResult | null) => {
      setUsed(res ? { provider: res.provider, ms: res.ms } : null)
      if (res) void refresh()
    },
    [refresh],
  )

  const selectDefaultProvider = useCallback(
    async (providerName: string) => {
      if (!status?.local || switchingModel) return
      if ((status.default || '') === providerName) return
      setSwitchingModel(true)
      try {
        await api.saveSettings({ default_provider: providerName })
        await refresh()
        const label =
          providerName === ''
            ? '自动路由'
            : status.providers.find((p) => p.name === providerName)?.label || providerName
        message.success(`默认翻译引擎已切换为 ${label}`)
      } catch (e) {
        message.error(e instanceof ApiError ? e.message : '切换默认引擎失败')
      } finally {
        setSwitchingModel(false)
      }
    },
    [status, switchingModel, refresh],
  )

  const chain: ProviderStatus[] = status?.providers ?? []
  const healthyCount = useMemo(() => chain.filter((p) => p.healthy).length, [chain])
  const currentDefaultLabel = useMemo(() => {
    if (!status?.default) return '自动路由'
    return chain.find((p) => p.name === status.default)?.label || status.default
  }, [status?.default, chain])

  const insertPhrase = (content: string, autoTranslate = false) => {
    setInsert({ text: content, n: Date.now(), autoTranslate })
    setTab('translate')
  }

  const themeIcon =
    themeMode === 'system' ? (
      <DesktopOutlined />
    ) : themeMode === 'light' ? (
      <SunOutlined />
    ) : themeMode === 'dark' ? (
      <MoonOutlined />
    ) : (
      <BulbOutlined />
    )

  return (
    <>
      <div className="shell">
        <header className="topbar">
          <div className="brand-block">
            <span className="brand-name">跨境翻译台</span>
            <span className="brand-ver mono">{status?.version ?? '连接中'}</span>
          </div>

          <nav className="nav-seg" aria-label="主导航">
            {TABS.filter((t) => t.key === 'translate' || status?.local).map((t) => (
              <button
                key={t.key}
                className={tab === t.key ? 'on' : ''}
                aria-pressed={tab === t.key}
                onClick={() => setTab(t.key)}
                type="button"
              >
                <span className="nav-ico" aria-hidden="true">{t.icon}</span>
                <span>{t.label}</span>
              </button>
            ))}
          </nav>

          <div className="spacer" />

          <div className="topbar-actions">
            {status?.local && <UpdatePanel compact auto={status.update_check} version={status.version} />}
            {onCycleTheme && (
              <Tooltip title={`主题：${themeModeLabel(themeMode, resolvedTheme)}（点击切换）`} trigger={['hover']}>
                <Button
                  size="small"
                  type="text"
                  className="top-icon-btn"
                  aria-label="切换界面主题"
                  icon={themeIcon}
                  onClick={onCycleTheme}
                />
              </Tooltip>
            )}
            {status?.local && (
              <Tooltip title={online ? '本机热键与事件通道已连接' : '本机事件通道重连中'}>
                <span
                  className={`live-dot ${online ? 'ok' : 'err'}`}
                  role="status"
                  aria-label={online ? '热键通道在线' : '热键通道离线'}
                >
                  <i />
                  <span className="live-label">{online ? '实时' : '离线'}</span>
                </span>
              </Tooltip>
            )}
          </div>
        </header>

        <main className="body">
          <div className="translate-view" hidden={tab !== 'translate'}>
            <Translate
              active={tab === 'translate'}
              localAccess={status?.local ?? false}
              initialDirection={status ? { src: status.src, tgt: status.tgt } : undefined}
              languages={languages}
              targetLanguages={targetLanguages}
              providers={chain}
              defaultProvider={status?.default ?? ''}
              switchingProvider={switchingModel}
              onSelectProvider={selectDefaultProvider}
              onTranslated={onTranslated}
              insert={insert}
              phrasesRev={phrasesRev}
              onPhrasesChanged={() => setPhrasesRev((n) => n + 1)}
            />
          </div>
          {tab === 'phrases' && (
            <Phrases
              onInsert={(content, autoTranslate) => insertPhrase(content, autoTranslate)}
              onChanged={() => setPhrasesRev((n) => n + 1)}
            />
          )}
          {tab === 'settings' && (
            <Settings
              section={settingsSection}
              onSectionChange={setSettingsSection}
              onSaved={() => void refresh()}
            />
          )}
        </main>

        <footer className="statusbar">
          <div className="status-left">
            <span className="status-item">
              <span className="status-k">当前引擎</span>
              <span className="status-v">{currentDefaultLabel}</span>
            </span>
            {used && (
              <span className="status-item mono">
                <span className="status-sep">/</span>
                <span>最近命中 {chain.find((p) => p.name === used.provider)?.label || used.provider}</span>
                <span className="status-ms">{used.ms}ms</span>
              </span>
            )}
          </div>

          <div className="spacer" />

          <div className="status-right">
            {status && <span className="status-cache mono">缓存 {status.cache}</span>}
            <button
              type="button"
              className={`chain-trigger ${chainOpen ? 'on' : ''}`}
              aria-expanded={chainOpen}
              onClick={() => setChainOpen((v) => !v)}
            >
              <i className={`dot ${healthyCount === chain.length && chain.length > 0 ? 'ok' : 'err'}`} />
              <span className="mono">
                {healthyCount}/{chain.length} 引擎就绪
              </span>
              {chainOpen ? <DownOutlined /> : <UpOutlined />}
            </button>
          </div>
        </footer>

        {chainOpen && (
          <div className="chain-drawer" role="dialog" aria-label="翻译引擎链路">
            <div className="chain-drawer-head">
              <div>
                <span className="chain-drawer-title">翻译引擎链路</span>
                <span className="chain-drawer-sub">
                  {status?.local ? '点击节点可快速设为默认引擎，失败节点自动冷却降级' : '按健康度优先轮转'}
                </span>
              </div>
              {status?.local && (
                <Button
                  size="small"
                  type={!status.default ? 'primary' : 'default'}
                  loading={switchingModel}
                  onClick={() => void selectDefaultProvider('')}
                >
                  自动路由
                </Button>
              )}
            </div>
            <div className="chain-list">
              {chain.length === 0 && <span className="hint">暂无可用提供方，请前往设置页配置模型或密钥。</span>}
              {chain.map((p) => {
                const isDefault = status?.default === p.name
                const isUsed = used?.provider === p.name
                return (
                  <button
                    key={p.name}
                    type="button"
                    disabled={!status?.local || switchingModel}
                    className={`chain-node ${p.healthy ? 'ok' : 'cool'} ${isDefault ? 'default' : ''} ${isUsed ? 'used' : ''}`}
                    onClick={() => void selectDefaultProvider(p.name)}
                    title={status?.local ? `点击将 ${p.label || p.name} 设为默认翻译引擎` : p.label || p.name}
                  >
                    <i className="dot" />
                    <span className="chain-node-name">{p.label || p.name}</span>
                    {isDefault && <CheckOutlined className="chain-check" />}
                    {isUsed && <span className="chain-ms mono">{used.ms}ms</span>}
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </div>

      {popup && (
        <div className="popup-wrap">
          <div className="popup-head">
            <Badge status="processing" />
            <span>划词翻译</span>
            <span className="meta-chip mono">
              {popup.provider} · {popup.ms}ms
            </span>
            <div className="spacer" />
            <Tooltip title="复制译文">
              <Button
                size="small"
                type="text"
                aria-label="复制弹窗译文"
                icon={<CopyOutlined />}
                onClick={() =>
                  void api.copyText(popup.text).then(
                    () => message.success('已复制'),
                    () => message.error('复制失败'),
                  )
                }
              />
            </Tooltip>
            <Button aria-label="关闭译文弹窗" size="small" type="text" icon={<CloseOutlined />} onClick={() => setPopup(null)} />
          </div>
          <div className="popup-body">
            <div className="src">{popup.source}</div>
            <div className="dst">{popup.text}</div>
          </div>
        </div>
      )}
    </>
  )
}
