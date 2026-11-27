import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { MokoBridge } from '../shared/types'
const bridge: MokoBridge = {
  async invoke<T>(command: string, input?: Record<string, unknown>): Promise<T> {
    const result = await ipcRenderer.invoke('moko:invoke', command, input)
    if (!result.ok) throw new Error(result.error)
    return result.data
  },
  subscribe(listener) {
    const callback = (_event: unknown, event: { type: string; data?: unknown }) => listener(event)
    ipcRenderer.on('moko:event', callback)
    return () => ipcRenderer.removeListener('moko:event', callback)
  },
  window(action) {
    ipcRenderer.send('moko:window', action)
  },
  droppedFilePath(file) {
    const value = webUtils.getPathForFile(file)
    if (!value) throw new Error('请从文件管理器拖入本机整合包文件')
    return value
  }
}
contextBridge.exposeInMainWorld('moko', bridge)
