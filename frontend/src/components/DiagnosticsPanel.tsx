import { useEffect, useState } from 'react'
import { Badge, Button, Descriptions, Popconfirm, Switch, Table, Tag } from 'antd'
import { ClearOutlined, ReloadOutlined } from '@ant-design/icons'
import { api, ApiError, type SelfCheck, type UpdateInfo } from '../api'
import { message } from '../toast'
import UpdatePanel from './UpdatePanel'

type Props = {
  autoUpdate: boolean
  onAutoUpdateChange: (next: boolean) => void
  onChanged?: () => void
}

export default function DiagnosticsPanel({ autoUpdate, onAutoUpdateChange, onChanged }: Props) {
  const [data, setData] = useState<SelfCheck | null>(null)
  const [upd, setUpd] = useState<UpdateInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [clearing, setClearing] = useState(false)

  const refresh = async () => {
    setLoading(true)
    try {
      const [sc, u] = await Promise.all([
        api.selfcheck(),
        api.updateCheck(false).catch(() => null),
      ])
      setData(sc)
      setUpd(u)
    } catch (e) {
      message.error(e instanceof ApiError ? e.message : '读取运行信息失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void refresh()
  }, [])

  const clearCache = async () => {
    setClearing(true)
    try {
      const res = await api.clearCache()
      setData((prev) => (prev ? { ...prev, cache: res.cache } : prev))
      onChanged?.()
      message.success('翻译缓存已清空')
    } catch (e) {
      message.error(e instanceof ApiError ? e.message : '清空缓存失败')
    } finally {
      setClearing(false)
    }
  }

  if (loading && !data) {
    return <div className="hint">正在读取运行诊断信息…</div>
  }

  if (!data) {
    return (
      <div className="card">
        <div className="hint">无法读取运行状态，请重试。</div>
        <Button size="small" style={{ marginTop: 10 }} icon={<ReloadOutlined />} onClick={() => void refresh()}>
          重试
        </Button>
      </div>
    )
  }

  const rows = [
    { k: '应用版本', v: `${data.app} ${data.version}` },
    { k: '前端界面', v: data.ui_toolkit },
    { k: '支持语言', v: `${data.language_count} 种` },
    { k: '提供方预设 / 直连引擎', v: `${data.provider_preset_count} / ${data.direct_provider_count}` },
    { k: '已配置提供方 / 可用', v: `${data.providers} / ${data.usable}` },
    { k: '常用语条数', v: `${data.phrases_count} 条` },
    { k: '常用语校验指纹', v: data.phrases_sha256.slice(0, 16) + '…' },
    {
      k: '系统字体字形',
      v: data.font_glyphs_ok == null ? '系统字体（中文 / Русский / English）' : data.font_glyphs_ok ? '完整' : '缺失',
    },
    { k: '当前翻译缓存', v: `${data.cache} 条` },
  ]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="card">
        <div className="card-head">
          <Badge status={data.ok ? 'success' : 'error'} text={data.ok ? '运行状态正常' : '运行状态异常'} />
          <Tag color="blue">{data.version}</Tag>
          <div className="spacer" />
          <Popconfirm
            title="清空当前内存翻译缓存？"
            description="清空后相同文本将重新请求翻译引擎"
            okText="清空"
            cancelText="取消"
            onConfirm={() => void clearCache()}
          >
            <Button size="small" icon={<ClearOutlined />} loading={clearing} disabled={data.cache === 0}>
              清空缓存 ({data.cache})
            </Button>
          </Popconfirm>
          <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={() => void refresh()}>
            刷新
          </Button>
        </div>

        <Table
          size="small"
          rowKey="k"
          pagination={false}
          dataSource={rows}
          columns={[
            { title: '检查项', dataIndex: 'k', width: 200 },
            { title: '当前值', dataIndex: 'v', render: (v: string) => <span className="mono">{v}</span> },
          ]}
        />
      </div>

      <div className="card">
        <Descriptions
          column={1}
          size="small"
          title="数据与日志路径"
          items={[
            { key: '1', label: '配置文件', children: <span className="mono">{data.config_path}</span> },
            { key: '2', label: '常用语文件', children: <span className="mono">{data.phrases_path}</span> },
            { key: '3', label: '运行日志', children: <span className="mono">{data.log_path}</span> },
          ]}
        />
      </div>

      <div className="card">
        <div className="card-head">
          <span className="card-title">版本更新</span>
          <div className="spacer" />
          <UpdatePanel auto={false} version={data.version} />
        </div>
        <div className="row">
          <label htmlFor="diag-auto-update">启动时自动检查更新</label>
          <Switch id="diag-auto-update" checked={autoUpdate} onChange={onAutoUpdateChange} />
        </div>
        <div className="row" style={{ marginBottom: 0 }}>
          <label>当前检查结果</label>
          <span className="mono count-label">
            {upd?.has_new ? (
              <>
                发现新版本 {upd.latest} {upd.skipped ? '（已跳过）' : ''}
              </>
            ) : !upd ? (
              '尚未拉取远程版本信息'
            ) : !upd.ok ? (
              upd.error || '检查失败'
            ) : (
              `${upd.current}（已是最新）`
            )}
          </span>
        </div>
      </div>
    </div>
  )
}
