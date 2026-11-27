import {
  app,
  BrowserWindow,
  ipcMain,
  shell,
  dialog,
  Menu,
  nativeImage,
  clipboard,
  protocol,
  session
} from 'electron'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import type { LauncherService } from './service'
import { LauncherAppUpdater } from './appUpdate'
import { presentDeviceLogin } from './loginPresentation'
import { McpServer } from './mcp'
import { backgroundExtensions, serveBackgroundMedia } from './appearanceMedia'
import { normalizeBackground } from '../shared/vendor/modmind/appTheme'
protocol.registerSchemesAsPrivileged([
  { scheme: 'moko-art', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'moko-media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } },
  {
    scheme: 'moko-skin',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true }
  }
])
app.setName('Moko Launcher')
if (process.env.MOKO_DATA_ROOT)
  app.setPath('userData', path.join(process.env.MOKO_DATA_ROOT, 'desktop-profile'))
const root = process.env.MOKO_DATA_ROOT ?? path.join(app.getPath('userData'), 'data')
let window: BrowserWindow | undefined,
  service: LauncherService,
  mcp: McpServer,
  quitting = false,
  timer: NodeJS.Timeout | undefined
const requestedLinks: string[] = []
function sendEvent(type: string, data?: unknown) {
  if (window && !window.isDestroyed() && !window.webContents.isDestroyed())
    window.webContents.send('moko:event', { type, data })
}
function onLink(value: string) {
  if (!value.startsWith('mokolauncher:')) return
  requestedLinks.push(value)
  if (window?.webContents && !window.webContents.isLoading()) sendEvent('protocol', value)
}
if (!app.requestSingleInstanceLock()) app.quit()
app.on('second-instance', (_event, argv) => {
  if (window) {
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  }
  for (const value of argv) onLink(value)
})
app.on('open-url', (event, url) => {
  event.preventDefault()
  onLink(url)
})
app
  .whenReady()
  .then(async () => {
    Menu.setApplicationMenu(null)
    if (app.isPackaged && !process.env.MOKO_DATA_ROOT && !app.isDefaultProtocolClient('mokolauncher'))
      app.setAsDefaultProtocolClient('mokolauncher')
    const icon = app.isPackaged
      ? path.join(process.resourcesPath, 'icon.png')
      : path.resolve('assets/branding/moko-launcher-logo-v11-eyes-256.png')
    const startupWindow = new BrowserWindow({
      width: 1260,
      height: 820,
      minWidth: 1000,
      minHeight: 680,
      frame: false,
      backgroundColor: '#f6f7f9',
      icon: nativeImage.createFromPath(icon),
      show: false,
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      }
    })
    startupWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    startupWindow.webContents.on('will-navigate', (event) => event.preventDefault())
    const notify = (type: string, data?: unknown) => {
      if (type === 'settings.changed') void syncMcp().catch((e) => service.log(String(e), 'error'))
      if (type === 'state.changed') {
        if (timer) return
        timer = setTimeout(() => {
          timer = undefined
          sendEvent(type)
        }, 250)
      } else sendEvent(type, data)
    }
    const { createDesktopService } = await import('./desktopService')
    service = await createDesktopService(root, notify)
    service.appUpdater = new LauncherAppUpdater(
      app.getVersion(),
      app.isPackaged,
      (state) => sendEvent('app.update', state),
      async () => {
        if (service.tasks.controllers.size || service.game.processes.size || service.friendRooms.room)
          throw new Error('请先结束下载、游戏和联机任务，再重启安装')
        await Promise.all([service.shutdown(), mcp.close()])
        quitting = true
      }
    )
    protocol.handle('moko-media', (request) =>
      serveBackgroundMedia(
        request,
        root,
        normalizeBackground(service.store.state.settings.background).media?.file
      )
    )
    protocol.handle('moko-skin', async (request) => {
      const url = new URL(request.url),
        match = /^\/([a-f0-9-]{36})\/([a-f0-9]{64}\.png)$/.exec(url.pathname)
      if (url.hostname !== 'account' || url.username || url.password || !match)
        return new Response(null, { status: 404 })
      try {
        const bytes = await service.skins.read(match[1], match[2])
        return new Response(new Uint8Array(bytes), {
          headers: {
            'Content-Type': 'image/png',
            'Cache-Control': 'public,max-age=3600',
            'Access-Control-Allow-Origin': '*'
          }
        })
      } catch {
        return new Response(null, { status: 404 })
      }
    })
    protocol.handle('moko-art', async (request) => {
      const url = new URL(request.url),
        match = /^\/([a-f0-9-]{36})\/((?:cover|icon|project)-[a-f0-9]{64}\.png)$/.exec(url.pathname)
      if (url.hostname !== 'instance' || url.username || url.password || !match)
        return new Response(null, { status: 404 })
      try {
        const bytes = await service.artwork.read(match[1], match[2])
        return new Response(new Uint8Array(bytes), {
          headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=31536000, immutable' }
        })
      } catch {
        return new Response(null, { status: 404 })
      }
    })
    mcp = new McpServer(service)
    await syncMcp()
    window = startupWindow
    window.once('ready-to-show', () => {
      window?.show()
      service.discoverLocalGames()
    })
    let modmindRefreshedAt = 0
    window.on('focus', () => {
      if (!service.modmind.native.connected || Date.now() - modmindRefreshedAt < 60000) return
      modmindRefreshedAt = Date.now()
      void service.modmind.refresh()
    })
    service.modmind.openBrowser = (url) => shell.openExternal(url)
    service.modmind.browserLogout = () =>
      session.fromPartition('persist:moko-modmind-account').clearStorageData()
    ipcMain.handle('moko:invoke', async (event, command: string, input: Record<string, unknown> = {}) => {
      try {
        if (event.sender !== window?.webContents || event.senderFrame !== window.webContents.mainFrame)
          throw new Error('请求来源无效')
        let data: unknown
        if (command === 'dialog.directory') {
          const result = await dialog.showOpenDialog(window!, {
            properties: ['openDirectory'],
            title: '选择 .minecraft 文件夹'
          })
          data = result.canceled ? null : result.filePaths[0]
        } else if (command === 'dialog.claimHelper') {
          const result = await dialog.showSaveDialog(window!, {
            title: '保存服务器校验插件',
            defaultPath: 'MokoClaim.jar',
            filters: [{ name: '服务器校验插件', extensions: ['jar'] }]
          })
          data =
            result.canceled || !result.filePath
              ? null
              : await service.invoke('server.claim.helper', { claim: input.claim, path: result.filePath })
        } else if (command === 'dialog.pack') {
          const result = await dialog.showOpenDialog(window!, {
            properties: ['openFile'],
            filters: [{ name: 'Minecraft 整合包', extensions: ['mrpack', 'zip'] }]
          })
          data = result.canceled ? null : result.filePaths[0]
        } else if (command === 'dialog.java') {
          const result = await dialog.showOpenDialog(window!, {
            properties: ['openFile'],
            title: '选择 Java 可执行文件'
          })
          data = result.canceled ? null : result.filePaths[0]
        } else if (command === 'dialog.image') {
          const result = await dialog.showOpenDialog(window!, {
            properties: ['openFile'],
            title: '选择封面或实例图标',
            filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
          })
          data = result.canceled ? null : result.filePaths[0]
        } else if (command === 'appearance.background.choose') {
          const result = await dialog.showOpenDialog(window!, {
            properties: ['openFile'],
            title: '选择启动器背景',
            filters: [{ name: '图片或视频', extensions: backgroundExtensions }]
          })
          data = result.canceled
            ? null
            : await service.invoke('appearance.background.import', { path: result.filePaths[0] })
        } else if (command === 'dialog.skin') {
          const result = await dialog.showOpenDialog(window!, {
            properties: ['openFile'],
            title: '选择 Minecraft 皮肤',
            filters: [{ name: 'Minecraft 皮肤', extensions: ['png'] }]
          })
          data = result.canceled ? null : result.filePaths[0]
        } else if (command === 'dialog.content') {
          const result = await dialog.showOpenDialog(window!, {
            properties: ['openFile', 'multiSelections'],
            filters: [{ name: 'Minecraft 资源', extensions: input.kind === 'mods' ? ['jar'] : ['zip'] }]
          })
          data = result.canceled ? [] : result.filePaths
        } else if (command === 'dialog.export') {
          const result = await dialog.showSaveDialog(window!, {
            defaultPath: String(input.name ?? 'Moko') + '.mrpack',
            filters: [{ name: 'Modrinth 整合包', extensions: ['mrpack'] }]
          })
          data = result.canceled ? null : result.filePath
        } else if (command === 'dialog.multiplayer') {
          const result = await dialog.showSaveDialog(window!, {
            defaultPath: input.release ? 'release.json' : 'server.json',
            filters: [{ name: 'JSON', extensions: ['json'] }]
          })
          data = result.canceled ? null : result.filePath
        } else if (command === 'dialog.serverCard') {
          const result = await dialog.showOpenDialog(window!, {
            properties: ['openFile'],
            filters: [{ name: '服务器卡片', extensions: ['json'] }]
          })
          if (result.canceled) data = null
          else {
            const { readServerCardFile } = await import('./serverRelease')
            data = await readServerCardFile(result.filePaths[0])
          }
        } else if (command === 'clipboard.copy') {
          if (typeof input.text !== 'string' || input.text.length > 8192) throw new Error('复制内容无效')
          clipboard.writeText(input.text)
          data = true
        } else if (command === 'dialog.diagnostics') {
          const result = await dialog.showSaveDialog(window!, {
            defaultPath: 'Moko-diagnostics.zip',
            filters: [{ name: '诊断报告', extensions: ['zip'] }]
          })
          data = result.canceled ? null : result.filePath
        } else if (command === 'folder.open') {
          const kind = input.kind
          if (kind && !['mods', 'resourcepacks', 'shaderpacks'].includes(String(kind)))
            throw new Error('内容目录无效')
          const target = input.id
            ? kind
              ? await service.store.gameFile(String(input.id), String(kind))
              : await service.store.ensureGame(String(input.id))
            : root
          await fs.mkdir(target, { recursive: true })
          const error = await shell.openPath(target)
          if (error) throw new Error(error)
          data = true
        } else if (command === 'creation.reveal') {
          const target = await service.invoke('creation.directory', input)
          const error = await shell.openPath(target)
          if (error) throw new Error(error)
          data = true
        } else if (command === 'modmind.login' || command === 'modmind.openLogin') {
          data = await service.invoke(command, input)
        } else if (command === 'modmind.logout') {
          data = await service.invoke(command, input)
        } else if (command === 'account.microsoft') {
          data = await presentDeviceLogin(await service.invoke(command, input), {
            copy: (text) => clipboard.writeText(text),
            open: (url) => shell.openExternal(url)
          })
        } else if (command === 'account.copyCode') {
          await clipboard.writeText(service.accounts.currentLogin().code)
          data = true
        } else if (command === 'account.openLogin') {
          data = await presentDeviceLogin(service.accounts.currentLogin(), {
            copy: (text) => clipboard.writeText(text),
            open: (url) => shell.openExternal(url)
          })
        } else if (command === 'url.open') {
          const url = new URL(String(input.url))
          if (url.protocol !== 'https:' || url.username || url.password) throw new Error('链接需要 HTTPS')
          await shell.openExternal(url.href)
          data = true
        } else if (command === 'about.licenses') {
          const directory = app.isPackaged ? app.getAppPath() : path.resolve(__dirname, '../..')
          data = (
            await Promise.all(
              ['LICENSE', 'THIRD_PARTY_NOTICES.md'].map((file) =>
                fs.readFile(path.join(directory, file), 'utf8')
              )
            )
          ).join('\n\n')
        } else if (command === 'mcp.copy') {
          if (!service.store.state.settings.enableMcp) throw new Error('请先启用本机 MCP')
          await clipboard.writeText(JSON.stringify(mcp.config(service.store.state.settings.mcpPort), null, 2))
          data = true
        } else if (command === 'protocol.pending') {
          data = requestedLinks.splice(0)
        } else {
          data = await service.invoke(command, input)
          if (
            command === 'game.launch' &&
            service.store.state.settings.closeOnLaunch &&
            input.dryRun !== true
          )
            window?.minimize()
        }
        return { ok: true, data }
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    })
    ipcMain.on('moko:window', (event, action) => {
      if (event.sender !== window?.webContents) return
      if (action === 'minimize') window.minimize()
      else if (action === 'maximize') {
        if (window.isMaximized()) window.unmaximize()
        else window.maximize()
      } else if (action === 'close') window.close()
    })
    window.on('close', (event) => {
      if (quitting) return
      if (service.tasks.controllers.size || service.game.processes.size || service.friendRooms.room) {
        const choice = dialog.showMessageBoxSync(window!, {
          type: 'question',
          buttons: ['继续使用', '关闭启动器'],
          defaultId: 0,
          cancelId: 0,
          title: 'Moko Launcher',
          message: '下载任务将取消，正在运行的游戏继续运行。',
          detail: service.friendRooms.room ? '当前好友联机房间将断开。' : '已校验的下载可在下次重试时继续。'
        })
        if (choice === 0) {
          event.preventDefault()
          return
        }
      }
      event.preventDefault()
      quitting = true
      void Promise.all([service.shutdown(), mcp.close()]).finally(() => app.quit())
    })
    window.on('closed', () => {
      window = undefined
      if (timer) clearTimeout(timer)
      timer = undefined
    })
    if (process.env.ELECTRON_RENDERER_URL) await window.loadURL(process.env.ELECTRON_RENDERER_URL)
    else await window.loadFile(path.join(__dirname, '../renderer/index.html'))
    for (const value of process.argv) onLink(value)
    if (app.isPackaged) void service.appUpdater.invoke('check').catch(() => {})
  })
  .catch((error) => {
    dialog.showErrorBox('Moko Launcher 启动失败', error instanceof Error ? error.message : String(error))
    app.exit(1)
  })
async function syncMcp() {
  if (!mcp) return
  await mcp.close()
  if (service.store.state.settings.enableMcp) await mcp.start(service.store.state.settings.mcpPort)
}
app.on('window-all-closed', () => {
  if (quitting || !window) app.quit()
})
