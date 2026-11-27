import { useEffect, useState } from 'react'
import type { LauncherUpdateState } from '../../main/appUpdate'

export default function LauncherUpdates({ compact = false }: { compact?: boolean }) {
  const [state, setState] = useState<LauncherUpdateState>({ phase: 'idle', currentVersion: '' })
  useEffect(() => {
    let live = true
    let received = false
    const unsubscribe = window.moko.subscribe(event => {
      if (event.type === 'app.update') { received = true; if (live) setState(event.data as LauncherUpdateState) }
    })
    void window.moko.invoke<LauncherUpdateState>('app.update.status').then(value => { if (live && !received) setState(value) }).catch(() => {})
    return () => { live = false; unsubscribe() }
  }, [])
  if (compact && !['available', 'downloading', 'downloaded', 'installing'].includes(state.phase)) return null
  const busy = ['checking', 'downloading', 'installing'].includes(state.phase)
  const action = state.phase === 'downloaded' ? 'install' : state.phase === 'available' ? 'download' : 'check'
  const status = state.phase === 'available' ? `发现 ${state.latestVersion}`
    : state.phase === 'downloaded' ? `${state.latestVersion} 已准备好`
    : state.phase === 'current' ? '当前已是最新版'
    : state.phase === 'checking' ? '正在检查更新'
    : state.phase === 'downloading' ? `正在下载 ${Math.floor(state.percent ?? 0)}%`
    : state.phase === 'installing' ? '正在重启安装' : state.message
  return <div className={compact ? 'notice' : 'launcher-updates'}>
    <div className="actions"><span role="status">{status}</span><button className="button small" disabled={busy} onClick={() => {
      void window.moko.invoke<LauncherUpdateState>('app.update.' + action, action === 'install' ? { confirmed: true } : {}).then(setState).catch(error => setState(value => ({ ...value, phase: 'error', message: error.message })))
    }}>{action === 'install' ? '重启并安装' : action === 'download' ? '下载更新' : '检查更新'}</button></div>
    {state.phase === 'downloading' && <progress aria-label="启动器更新下载进度" max={100} value={state.percent ?? 0} />}
  </div>
}
