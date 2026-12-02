import { useEffect, useRef, useState } from 'react'
import { Button, Input, Tooltip } from 'antd'
import { EditOutlined, KeyOutlined, UndoOutlined } from '@ant-design/icons'

type Props = {
  label: string
  value: string
  fallback: string
  onChange: (next: string) => void
}

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta'])

function normalizeKey(e: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null
  const code = e.code
  if (code.startsWith('Key') && code.length === 4) return code.slice(3).toLowerCase()
  if (code.startsWith('Digit') && code.length === 6) return code.slice(5)
  if (/^F([1-9]|1[0-2])$/.test(e.key)) return e.key.toLowerCase()
  const map: Record<string, string> = {
    ' ': 'space',
    Enter: 'enter',
    Tab: 'tab',
    Backspace: 'backspace',
    Delete: 'delete',
    Insert: 'insert',
    Home: 'home',
    End: 'end',
    PageUp: 'pageup',
    PageDown: 'pagedown',
    ArrowUp: 'up',
    ArrowDown: 'down',
    ArrowLeft: 'left',
    ArrowRight: 'right',
    '-': '-',
    '=': '=',
    '[': '[',
    ']': ']',
    ';': ';',
    "'": "'",
    ',': ',',
    '.': '.',
    '/': '/',
    '\\': '\\',
    '`': '`',
  }
  if (map[e.key]) return map[e.key]
  if (e.key.length === 1 && /[a-z0-9]/i.test(e.key)) return e.key.toLowerCase()
  return null
}

export default function HotkeyRecorder({ label, value, fallback, onChange }: Props) {
  const [recording, setRecording] = useState(false)
  const [manual, setManual] = useState(false)
  const boxRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (!recording) return
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        setRecording(false)
        return
      }
      const key = normalizeKey(e)
      if (!key) return
      const mods: string[] = []
      if (e.ctrlKey) mods.push('ctrl')
      if (e.altKey) mods.push('alt')
      if (e.shiftKey) mods.push('shift')
      if (e.metaKey) mods.push('win')
      if (mods.length === 0) return
      onChange([...mods, key].join('+'))
      setRecording(false)
    }
    const onBlur = () => setRecording(false)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [recording, onChange])

  if (manual) {
    return (
      <div className="hotkey-box">
        <Input
          className="mono"
          aria-label={label}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={fallback}
        />
        <Tooltip title="切回按键录制">
          <Button icon={<KeyOutlined />} onClick={() => setManual(false)}>
            录制
          </Button>
        </Tooltip>
      </div>
    )
  }

  return (
    <div className="hotkey-box">
      <button
        ref={boxRef}
        type="button"
        aria-label={`${label}快捷键录制`}
        className={`hotkey-input ${recording ? 'recording' : ''}`}
        onClick={() => setRecording((v) => !v)}
      >
        <span>{recording ? '请按下修饰键 + 主键（Esc 取消）…' : value || '未设置'}</span>
        <span className="count-label">{recording ? '录制中' : '点击录制'}</span>
      </button>
      <Tooltip title="手动输入组合键文本">
        <Button icon={<EditOutlined />} aria-label={`手动编辑${label}`} onClick={() => setManual(true)} />
      </Tooltip>
      <Tooltip title={`恢复默认（${fallback}）`}>
        <Button
          icon={<UndoOutlined />}
          aria-label={`恢复${label}默认快捷键`}
          disabled={value === fallback}
          onClick={() => onChange(fallback)}
        />
      </Tooltip>
    </div>
  )
}
