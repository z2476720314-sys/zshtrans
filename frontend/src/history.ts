export type HistoryEntry = {
  id: string
  source: string
  target: string
  src: string
  tgt: string
  provider: string
  ms: number
  createdAt: number
}

const STORAGE_KEY = 'zshtrans.history.v1'
export const HISTORY_LIMIT = 200

export function loadHistory(): HistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (item): item is HistoryEntry =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          typeof item.source === 'string' &&
          typeof item.target === 'string',
      )
      .slice(0, HISTORY_LIMIT)
  } catch {
    return []
  }
}

export function saveHistory(list: HistoryEntry[]): HistoryEntry[] {
  const next = list.slice(0, HISTORY_LIMIT)
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    /* 隐私或配额满时静默忽略 */
  }
  return next
}

export function appendHistory(
  current: HistoryEntry[],
  entry: Omit<HistoryEntry, 'id' | 'createdAt'>,
): HistoryEntry[] {
  const source = entry.source.trim()
  const target = entry.target.trim()
  if (!source || !target) return current
  const deduped = current.filter(
    (item) => !(item.source === source && item.src === entry.src && item.tgt === entry.tgt),
  )
  const record: HistoryEntry = {
    ...entry,
    source,
    target,
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: Date.now(),
  }
  return saveHistory([record, ...deduped])
}

export function removeHistory(current: HistoryEntry[], id: string): HistoryEntry[] {
  return saveHistory(current.filter((item) => item.id !== id))
}

export function clearHistory(): HistoryEntry[] {
  return saveHistory([])
}

export function formatHistoryTime(ts: number): string {
  const d = new Date(ts)
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return hm
  }
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`
}
