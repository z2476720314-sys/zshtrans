import React from 'react'
import { createRoot } from 'react-dom/client'
import { ConfigProvider, App as AntApp } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import App from './App'
import { bindMessage } from './toast'
import { useThemeMode } from './theme'
import './styles.css'

/** 把 AntApp 上下文里的 message 实例桥接给模块级 toast，供任意组件直接调用 */
function ToastBridge() {
  const { message } = AntApp.useApp()
  React.useEffect(() => {
    bindMessage(message)
    return () => bindMessage(null)
  }, [message])
  return null
}

function Root() {
  const { mode, resolved, cycleMode, antdConfig } = useThemeMode()
  return (
    <ConfigProvider locale={zhCN} theme={antdConfig}>
      <AntApp>
        <ToastBridge />
        <App themeMode={mode} resolvedTheme={resolved} onCycleTheme={cycleMode} />
      </AntApp>
    </ConfigProvider>
  )
}

const root = createRoot(document.getElementById('root')!)

root.render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
)
