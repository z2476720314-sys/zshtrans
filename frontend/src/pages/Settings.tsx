import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button, Input, Select } from 'antd'
import { message } from '../toast'
import {
  ApiOutlined,
  CameraOutlined,
  CheckCircleOutlined,
  CloudServerOutlined,
  KeyOutlined,
  ReloadOutlined,
  SaveOutlined,
  UndoOutlined,
} from '@ant-design/icons'
import {
  api,
  ApiError,
  type Config,
  type Hotkeys,
  type PresetsPayload,
  type Provider,
} from '../api'
import ProviderWorkspace, { isModelEnabled, validateBaseUrl } from '../components/ProviderWorkspace'
import HotkeyRecorder from '../components/HotkeyRecorder'
import DiagnosticsPanel from '../components/DiagnosticsPanel'

export type SettingsSection = 'providers' | 'ocr' | 'hotkeys' | 'direct' | 'diagnostics'

const SECTIONS: { key: SettingsSection; label: string; icon: React.ReactNode; hint: string }[] = [
  {
    key: 'providers',
    label: '模型提供方',
    icon: <ApiOutlined />,
    hint: '左侧切换编辑对象不影响当前运行；密钥仅存本地，改完后点击右上角保存生效。',
  },
  {
    key: 'ocr',
    label: '截图与 OCR',
    icon: <CameraOutlined />,
    hint: '截图与粘贴图片识字会并行尝试视觉模型与内置 OCR 引擎，择优返回。',
  },
  {
    key: 'hotkeys',
    label: '全局快捷键',
    icon: <KeyOutlined />,
    hint: '点击录制框直接按组合键即可录入，保存后立即热更新生效。',
  },
  {
    key: 'direct',
    label: '直连翻译接口',
    icon: <CloudServerOutlined />,
    hint: '内置直连引擎密钥不回显，留空保留原值，可点击清除显式移除。',
  },
  {
    key: 'diagnostics',
    label: '运行与诊断',
    icon: <CheckCircleOutlined />,
    hint: '查看运行环境、路径、缓存状态与版本更新设置。',
  },
]

const OTHER_KEYS: { key: string; label: string }[] = [
  { key: 'deepl', label: 'DeepL Free' },
  { key: 'baidu_appid', label: '百度翻译 AppID' },
  { key: 'baidu_key', label: '百度翻译 密钥' },
  { key: 'niutrans', label: '小牛翻译 apikey' },
  { key: 'agnes', label: 'Agnes 2.5 Flash API Key' },
]

const OCR_KEYS: { key: string; label: string }[] = [
  { key: 'ocrspace', label: 'OCR.space key' },
  { key: 'baidu_ocr_ak', label: '百度 OCR AK' },
  { key: 'baidu_ocr_sk', label: '百度 OCR SK' },
]

const HOTKEY_FIELDS: { key: keyof Hotkeys; label: string; fallback: string }[] = [
  { key: 'selection', label: '划词翻译', fallback: 'ctrl+alt+t' },
  { key: 'screenshot', label: '截图翻译', fallback: 'ctrl+alt+s' },
  { key: 'window', label: '主窗口显隐', fallback: 'ctrl+alt+m' },
]

type Props = {
  section?: SettingsSection
  onSectionChange?: (next: SettingsSection) => void
  onSaved: () => void
}

function buildSnapshot(
  cfg: Config,
  providers: Provider[],
  hotkeys: Hotkeys,
  keys: Record<string, string>,
  clearKeys: Set<string>,
): string {
  const nonEmptyKeys: Record<string, string> = {}
  for (const [k, v] of Object.entries(keys)) {
    if (v.trim()) nonEmptyKeys[k] = v.trim()
  }
  return JSON.stringify({
    default_provider: cfg.default_provider || '',
    ocr_model: cfg.ocr_model || '',
    update_check: cfg.update_check,
    hotkeys,
    providers,
    keys: nonEmptyKeys,
    clearKeys: [...clearKeys].sort(),
  })
}

export default function Settings({ section, onSectionChange, onSaved }: Props) {
  const [innerSection, setInnerSection] = useState<SettingsSection>(section ?? 'providers')
  const activeSection = section ?? innerSection
  const setSection = (next: SettingsSection) => {
    setInnerSection(next)
    onSectionChange?.(next)
  }

  const [cfg, setCfg] = useState<Config | null>(null)
  const [savedProviders, setSavedProviders] = useState<Provider[]>([])
  const [meta, setMeta] = useState<PresetsPayload | null>(null)
  const [providers, setProviders] = useState<Provider[]>([])
  const [keys, setKeys] = useState<Record<string, string>>({})
  const [clearKeys, setClearKeys] = useState<Set<string>>(() => new Set())
  const [hotkeys, setHotkeys] = useState<Hotkeys | null>(null)
  const [saving, setSaving] = useState(false)
  const [savedSnapshot, setSavedSnapshot] = useState('')
  const [draftVersion, setDraftVersion] = useState(0)

  const load = useCallback(async () => {
    try {
      const [c, p] = await Promise.all([api.config(), api.presets()])
      const nextProviders = c.providers ?? []
      const blank: Record<string, string> = {}
      for (const k of Object.keys(c.api_keys ?? {})) blank[k] = ''
      const emptyClear = new Set<string>()
      setCfg(c)
      setMeta(p)
      setProviders(nextProviders)
      setSavedProviders(nextProviders)
      setHotkeys(c.hotkeys)
      setKeys(blank)
      setClearKeys(emptyClear)
      setSavedSnapshot(buildSnapshot(c, nextProviders, c.hotkeys, blank, emptyClear))
      setDraftVersion((v) => v + 1)
    } catch (e) {
      message.error(e instanceof ApiError ? e.message : String(e))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const dirty = useMemo(() => {
    if (!cfg || !hotkeys || !savedSnapshot) return false
    return buildSnapshot(cfg, providers, hotkeys, keys, clearKeys) !== savedSnapshot
  }, [cfg, providers, hotkeys, keys, clearKeys, savedSnapshot])

  /** 视觉模型（截图 OCR 用）：仅启用提供方 + 已启用且支持图片的模型 */
  const visionModels = useMemo(() => {
    const rows: { value: string; label: string }[] = []
    for (const p of providers) {
      if (!p.enabled) continue
      const cleared = clearKeys.has(p.key_ref)
      const hasKey = Boolean(keys[p.key_ref]?.trim() || (!cleared && cfg?.api_keys?.[p.key_ref]))
      if (!hasKey && !p.key_env) continue
      for (const m of p.models ?? []) {
        if (!isModelEnabled(m) || !m.image) continue
        rows.push({ value: `${p.id}:${m.id}`, label: `${p.label} · ${m.label || m.id}` })
      }
    }
    return rows
  }, [providers, cfg, keys, clearKeys])

  const setKeyVal = (keyRef: string, val: string) => {
    setKeys((prev) => ({ ...prev, [keyRef]: val }))
    setDraftVersion((v) => v + 1)
  }

  const toggleClearKey = (keyRef: string, shouldClear: boolean) => {
    setClearKeys((prev) => {
      const next = new Set(prev)
      if (shouldClear) next.add(keyRef)
      else next.delete(keyRef)
      return next
    })
    setDraftVersion((v) => v + 1)
  }

  const updateProviders = (updater: (list: Provider[]) => Provider[]) => {
    setProviders(updater)
    setDraftVersion((v) => v + 1)
  }

  const restoreSeed = () => {
    if (!meta) return
    setProviders(meta.seed.map((p) => ({ ...p, models: p.models.map((m) => ({ ...m })) })))
    setDraftVersion((v) => v + 1)
    message.success('已恢复默认提供方，请保存生效')
  }

  const save = async () => {
    if (!cfg || !hotkeys) return
    for (const p of providers) {
      const err = validateBaseUrl(p.base_url)
      if (err) {
        message.error(`提供方「${p.label || p.id}」${err}`)
        setSection('providers')
        return
      }
    }
    setSaving(true)
    try {
      const res = await api.saveSettings({
        src_lang: cfg.src_lang,
        tgt_lang: cfg.tgt_lang,
        default_provider: cfg.default_provider,
        ocr_model: cfg.ocr_model,
        hotkeys,
        providers,
        api_keys: keys,
        clear_keys: [...clearKeys],
        update_check: cfg.update_check,
      })
      if (res.hotkey_error) message.warning(res.message)
      else message.success(res.message)
      await load()
      onSaved()
    } catch (e) {
      message.error(e instanceof ApiError ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  const renderSecretRow = (item: { key: string; label: string }) => {
    const isCleared = clearKeys.has(item.key)
    const hasSaved = Boolean(cfg?.api_keys?.[item.key])
    return (
      <div className="row" key={item.key}>
        <label>{item.label}</label>
        <div className="key-input-row">
          <Input.Password
            autoComplete="new-password"
            value={keys[item.key] ?? ''}
            onChange={(e) => {
              setKeyVal(item.key, e.target.value)
              if (e.target.value.trim()) toggleClearKey(item.key, false)
            }}
            placeholder={
              isCleared
                ? '已标记清除，保存后移除'
                : hasSaved
                  ? `${cfg?.key_saved}（留空保持不变）`
                  : cfg?.key_missing
            }
          />
          {hasSaved && (
            <Button
              size="small"
              danger={!isCleared}
              onClick={() => {
                toggleClearKey(item.key, !isCleared)
                if (!isCleared) setKeyVal(item.key, '')
              }}
            >
              {isCleared ? '撤销' : '清除'}
            </Button>
          )}
        </div>
      </div>
    )
  }

  if (!cfg || !hotkeys) {
    return <div className="hint">正在加载配置…</div>
  }

  const sectionMeta = SECTIONS.find((s) => s.key === activeSection) ?? SECTIONS[0]

  return (
    <div className="settings-shell">
      <div className="settings-head">
        <span className="hint" style={{ margin: 0 }}>
          {sectionMeta.hint}
        </span>
        <div className="spacer" />
        {dirty && (
          <span className="dirty-badge" role="status">
            <i />
            有未保存更改
          </span>
        )}
        <Button size="small" icon={dirty ? <UndoOutlined /> : <ReloadOutlined />} onClick={() => void load()}>
          {dirty ? '放弃改动' : '重新载入'}
        </Button>
        <Button
          size="small"
          type="primary"
          icon={<SaveOutlined />}
          loading={saving}
          onClick={() => void save()}
        >
          保存并生效
        </Button>
      </div>

      <div className="settings-body">
        <nav className="settings-nav" aria-label="设置分类">
          {SECTIONS.map((s) => (
            <button
              key={s.key}
              type="button"
              className={activeSection === s.key ? 'on' : ''}
              onClick={() => setSection(s.key)}
            >
              {s.icon}
              <span>{s.label}</span>
            </button>
          ))}
        </nav>

        <div className="settings-pane">
          {activeSection === 'providers' && (
            <ProviderWorkspace
              cfg={cfg}
              meta={meta}
              providers={providers}
              savedProviders={savedProviders}
              keys={keys}
              clearKeys={clearKeys}
              defaultProvider={cfg.default_provider || ''}
              ocrModel={cfg.ocr_model || ''}
              draftVersion={draftVersion}
              onProvidersChange={updateProviders}
              onKeyChange={setKeyVal}
              onToggleClearKey={toggleClearKey}
              onDefaultProviderChange={(next) => setCfg({ ...cfg, default_provider: next })}
              onOcrModelChange={(next) => setCfg({ ...cfg, ocr_model: next })}
              onRestoreSeed={restoreSeed}
            />
          )}

          {activeSection === 'ocr' && (
            <div className="card">
              <div className="card-head">
                <span className="card-title">截图与图片 OCR 配置</span>
              </div>
              <div className="row">
                <label>视觉识别模型</label>
                <Select
                  value={cfg.ocr_model || ''}
                  onChange={(v) => setCfg({ ...cfg, ocr_model: v })}
                  options={[{ value: '', label: cfg.ocr_unset }, ...visionModels]}
                  showSearch
                  optionFilterProp="label"
                  placeholder={cfg.ocr_unset}
                />
              </div>
              <div className="hint" style={{ marginBottom: 16 }}>
                仅列出已启用且勾选了「支持图片输入」的模型；未配置视觉模型时，将自动使用 OCR.space 与百度 OCR。
              </div>
              {OCR_KEYS.map(renderSecretRow)}
            </div>
          )}

          {activeSection === 'hotkeys' && (
            <div className="card">
              <div className="card-head">
                <span className="card-title">全局快捷键</span>
              </div>
              {HOTKEY_FIELDS.map((f) => (
                <div className="row" key={f.key}>
                  <label>{f.label}</label>
                  <HotkeyRecorder
                    label={f.label}
                    value={hotkeys[f.key]}
                    fallback={f.fallback}
                    onChange={(next) => setHotkeys({ ...hotkeys, [f.key]: next })}
                  />
                </div>
              ))}
              <div className="hint">
                点击输入框后直接按组合键即可录入（修饰键 ctrl / alt / shift / win + 主键）。若与其他软件冲突，保存时会明确提示。
              </div>
            </div>
          )}

          {activeSection === 'direct' && (
            <div className="card">
              <div className="card-head">
                <span className="card-title">直连翻译引擎密钥</span>
              </div>
              {OTHER_KEYS.map(renderSecretRow)}
              <div className="hint">
                Google 网页翻译、MyMemory、Lingva 无需密钥开箱可用；填写以上密钥后对应直连引擎将自动加入轮转链路。
              </div>
            </div>
          )}

          {activeSection === 'diagnostics' && (
            <DiagnosticsPanel
              autoUpdate={cfg.update_check}
              onAutoUpdateChange={(checked) => setCfg({ ...cfg, update_check: checked })}
              onChanged={onSaved}
            />
          )}
        </div>
      </div>
    </div>
  )
}
