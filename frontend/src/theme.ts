import { useCallback, useEffect, useMemo, useState } from 'react'
import { theme as antdTheme, type ThemeConfig } from 'antd'

export type ThemeMode = 'system' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'

const STORAGE_KEY = 'zshtrans.theme.v1'

export function readStoredThemeMode(): ThemeMode {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw
  } catch {
    /* 忽略不可用存储 */
  }
  return 'system'
}

export function getSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'dark'
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function nextThemeMode(mode: ThemeMode): ThemeMode {
  if (mode === 'system') return 'light'
  if (mode === 'light') return 'dark'
  return 'system'
}

export function themeModeLabel(mode: ThemeMode, resolved: ResolvedTheme): string {
  if (mode === 'system') return `跟随系统（当前${resolved === 'dark' ? '深色' : '浅色'}）`
  return mode === 'dark' ? '深色模式' : '浅色模式'
}

export function useThemeMode() {
  const [mode, setModeState] = useState<ThemeMode>(readStoredThemeMode)
  const [system, setSystem] = useState<ResolvedTheme>(getSystemTheme)

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => setSystem(mq.matches ? 'dark' : 'light')
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])

  const resolved: ResolvedTheme = mode === 'system' ? system : mode

  useEffect(() => {
    if (typeof document === 'undefined') return
    document.documentElement.dataset.theme = resolved
    document.documentElement.style.colorScheme = resolved
  }, [resolved])

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next)
    try {
      window.localStorage.setItem(STORAGE_KEY, next)
    } catch {
      /* 忽略不可用存储 */
    }
  }, [])

  const cycleMode = useCallback(() => {
    setMode(nextThemeMode(mode))
  }, [mode, setMode])

  const antdConfig = useMemo<ThemeConfig>(() => buildAntdTheme(resolved), [resolved])

  return { mode, resolved, setMode, cycleMode, antdConfig }
}

export function buildAntdTheme(resolved: ResolvedTheme): ThemeConfig {
  const isDark = resolved === 'dark'
  return {
    algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
    token: {
      colorPrimary: isDark ? '#4C8DFF' : '#2563EB',
      colorInfo: isDark ? '#4C8DFF' : '#2563EB',
      colorSuccess: isDark ? '#2DD4BF' : '#0D9488',
      colorWarning: isDark ? '#F59E0B' : '#D97706',
      colorError: isDark ? '#F87171' : '#DC2626',
      colorBgBase: isDark ? '#0E1117' : '#F4F6F9',
      colorBgContainer: isDark ? '#161B22' : '#FFFFFF',
      colorBgElevated: isDark ? '#1E242E' : '#FFFFFF',
      colorBorder: isDark ? '#2A3240' : '#DCE2EC',
      colorBorderSecondary: isDark ? '#232A36' : '#E7ECF3',
      colorText: isDark ? '#EDF2F7' : '#111827',
      colorTextSecondary: isDark ? '#8D99AE' : '#556275',
      borderRadius: 8,
      controlHeight: 32,
      fontSize: 13,
      fontFamily:
        "'Segoe UI Variable Text','Segoe UI','Microsoft YaHei UI',system-ui,-apple-system,sans-serif",
    },
    components: {
      Button: {
        fontWeight: 500,
        primaryShadow: 'none',
        defaultShadow: 'none',
      },
      Select: {
        optionSelectedBg: isDark ? 'rgba(76, 141, 255, 0.16)' : 'rgba(37, 99, 235, 0.08)',
      },
      Table: {
        headerBg: isDark ? '#1A2029' : '#F8FAFC',
        rowHoverBg: isDark ? '#1E2530' : '#F1F5F9',
        borderColor: isDark ? '#2A3240' : '#E2E8F0',
      },
      Modal: {
        contentBg: isDark ? '#161B22' : '#FFFFFF',
        headerBg: isDark ? '#161B22' : '#FFFFFF',
      },
      Drawer: {
        colorBgElevated: isDark ? '#161B22' : '#FFFFFF',
      },
      Input: {
        activeShadow: isDark ? '0 0 0 2px rgba(76, 141, 255, 0.22)' : '0 0 0 2px rgba(37, 99, 235, 0.14)',
      },
    },
  }
}
