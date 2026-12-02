import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Empty, Input, Modal, Popconfirm, Tooltip } from 'antd'
import { message } from '../toast'
import {
  CopyOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  PlusOutlined,
  SendOutlined,
  ThunderboltOutlined,
  UploadOutlined,
} from '@ant-design/icons'
import { api, ApiError, type Phrase } from '../api'

type Props = {
  /** 点「插入」或「插入即译」时把常用语塞进翻译输入框 */
  onInsert: (content: string, autoTranslate?: boolean) => void
  onChanged?: () => void
}

export default function Phrases({ onInsert, onChanged }: Props) {
  const [items, setItems] = useState<Phrase[]>([])
  const [loading, setLoading] = useState(true)
  const [keyword, setKeyword] = useState('')
  const [editing, setEditing] = useState<Phrase | null>(null)
  const [creating, setCreating] = useState(false)
  const [desc, setDesc] = useState('')
  const [content, setContent] = useState('')
  const [saving, setSaving] = useState(false)
  const [importing, setImporting] = useState(false)
  const importRef = useRef<HTMLInputElement | null>(null)

  const load = async () => {
    setLoading(true)
    try {
      const res = await api.phrases()
      setItems(res.items ?? [])
    } catch (e) {
      message.error(e instanceof ApiError ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const shown = useMemo(() => {
    const k = keyword.trim().toLowerCase()
    if (!k) return items
    return items.filter(
      (it) => it.desc.toLowerCase().includes(k) || it.content.toLowerCase().includes(k),
    )
  }, [items, keyword])

  const openCreate = () => {
    setEditing(null)
    setDesc('')
    setContent('')
    setCreating(true)
  }

  const openEdit = (it: Phrase) => {
    setEditing(it)
    setDesc(it.desc)
    setContent(it.content)
    setCreating(true)
  }

  const save = async () => {
    if (!content.trim()) {
      message.warning('内容不能为空')
      return
    }
    setSaving(true)
    try {
      const res = editing
        ? await api.phrase({ action: 'update', id: editing.id, desc: desc.trim(), content })
        : await api.phrase({ action: 'add', desc: desc.trim(), content })
      setItems(res.items ?? [])
      setCreating(false)
      onChanged?.()
      message.success(editing ? '常用语已更新' : '常用语已添加')
    } catch (e) {
      message.error(e instanceof ApiError ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (it: Phrase) => {
    try {
      const res = await api.phrase({ action: 'delete', id: it.id })
      setItems(res.items ?? [])
      onChanged?.()
      message.success('已删除')
    } catch (e) {
      message.error(e instanceof ApiError ? e.message : String(e))
    }
  }

  const exportJSON = () => {
    if (items.length === 0) {
      message.info('当前没有可导出的常用语')
      return
    }
    const payload = items.map(({ desc: d, content: c }) => ({ desc: d, content: c }))
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `zshtrans-phrases-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
    message.success(`已导出 ${items.length} 条常用语`)
  }

  const importJSON = async (file: File) => {
    setImporting(true)
    try {
      const text = await file.text()
      const parsed: unknown = JSON.parse(text)
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items)
          ? (parsed as { items: unknown[] }).items
          : null
      if (!list) {
        message.error('导入文件需为常用语 JSON 数组')
        return
      }
      const existing = new Set(items.map((it) => `${it.desc.trim()}\u0000${it.content.trim()}`))
      let added = 0
      let skipped = 0
      let latest = items
      for (const entry of list) {
        if (!entry || typeof entry !== 'object') continue
        const rec = entry as { desc?: unknown; content?: unknown }
        const c = typeof rec.content === 'string' ? rec.content.trim() : ''
        const d = typeof rec.desc === 'string' ? rec.desc.trim() : ''
        if (!c) continue
        const sig = `${d}\u0000${c}`
        if (existing.has(sig)) {
          skipped += 1
          continue
        }
        const res = await api.phrase({ action: 'add', desc: d, content: c })
        latest = res.items ?? latest
        existing.add(sig)
        added += 1
      }
      setItems(latest)
      if (added > 0) onChanged?.()
      message.success(`导入完成：新增 ${added} 条${skipped > 0 ? `，跳过重复 ${skipped} 条` : ''}`)
    } catch (e) {
      message.error(e instanceof ApiError ? e.message : '导入失败，请检查 JSON 格式')
    } finally {
      setImporting(false)
    }
  }

  return (
    <div className="page-wrap">
      <div className="action-bar">
        <Input
          placeholder="搜索备注或常用语内容"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          allowClear
          style={{ width: 260 }}
        />
        <span className="count-label mono">共 {items.length} 条</span>
        <div className="spacer" />
        <input
          ref={importRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void importJSON(f)
          }}
        />
        <Button icon={<UploadOutlined />} loading={importing} onClick={() => importRef.current?.click()}>
          导入 JSON
        </Button>
        <Button icon={<DownloadOutlined />} onClick={exportJSON}>
          导出 JSON
        </Button>
        <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
          添加常用语
        </Button>
      </div>

      {loading ? (
        <div className="hint" style={{ padding: 16 }}>
          加载中…
        </div>
      ) : shown.length === 0 ? (
        <Empty
          description={items.length === 0 ? '还没有常用语，点击右上角添加' : '没有匹配的常用语'}
          style={{ marginTop: 48 }}
        />
      ) : (
        <div className="phrase-grid">
          {shown.map((it) => (
            <div className="phrase-card" key={it.id}>
              <div className="phrase-card-head">
                <span className="phrase-desc">{it.desc || '未命名常用语'}</span>
              </div>
              <div className="phrase-content">{it.content}</div>
              <div className="phrase-ops">
                <Button
                  size="small"
                  type="primary"
                  ghost
                  icon={<ThunderboltOutlined />}
                  onClick={() => onInsert(it.content, true)}
                >
                  插入并翻译
                </Button>
                <Button size="small" icon={<SendOutlined />} onClick={() => onInsert(it.content, false)}>
                  插入
                </Button>
                <div className="spacer" />
                <Tooltip title="复制常用语">
                  <Button
                    size="small"
                    type="text"
                    aria-label="复制常用语"
                    icon={<CopyOutlined />}
                    onClick={() =>
                      void api.copyText(it.content).then(
                        () => message.success('已复制'),
                        () => message.error('复制失败，请手动选择文字'),
                      )
                    }
                  />
                </Tooltip>
                <Tooltip title="编辑常用语">
                  <Button
                    size="small"
                    type="text"
                    aria-label="编辑常用语"
                    icon={<EditOutlined />}
                    onClick={() => openEdit(it)}
                  />
                </Tooltip>
                <Popconfirm title="删除这条常用语？" okText="删除" cancelText="取消" onConfirm={() => void remove(it)}>
                  <Tooltip title="删除常用语">
                    <Button size="small" type="text" danger aria-label="删除常用语" icon={<DeleteOutlined />} />
                  </Tooltip>
                </Popconfirm>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        title={editing ? '编辑常用语' : '添加常用语'}
        open={creating}
        onCancel={() => setCreating(false)}
        onOk={() => void save()}
        confirmLoading={saving}
        okText="保存"
        cancelText="取消"
        destroyOnHidden
      >
        <div className="row" style={{ marginTop: 12 }}>
          <label>备注</label>
          <Input
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            placeholder="例如：物流延迟说明"
            maxLength={40}
          />
        </div>
        <div className="row" style={{ alignItems: 'start' }}>
          <label style={{ paddingTop: 6 }}>内容</label>
          <Input.TextArea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={6}
            placeholder="粘贴常用回复原文，翻译时会带上语境"
          />
        </div>
      </Modal>
    </div>
  )
}
