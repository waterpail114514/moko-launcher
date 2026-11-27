import { assertReleaseManifest } from '../shared/releaseCatalog'
import type { AppUpdater } from 'electron-updater'
import type { AppRelease, ReleaseSource } from '../shared/releaseCatalog'
import configuration from '../../resources/release-config.json'
import { fetchAppRelease } from './releaseCatalogClient'
import { decideAppUpdate } from './appUpdatePolicy'

export interface LauncherUpdateState {
  phase: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'downloaded' | 'installing' | 'error'
  currentVersion: string
  latestVersion?: string
  percent?: number
  message?: string
}

export class LauncherAppUpdater {
  private state: LauncherUpdateState
  private release?: AppRelease
  private busy = false
  private readonly source = configuration as ReleaseSource

  constructor(private readonly version: string, private readonly packaged: boolean,
    private readonly changed: (state: LauncherUpdateState) => void,
    private readonly beforeInstall: () => Promise<void>, private readonly providedUpdater?: AppUpdater) {
    this.state = { phase: 'idle', currentVersion: version }
  }

  private updater?: AppUpdater

  private async downloadClient(): Promise<AppUpdater> {
    if (this.updater) return this.updater
    const updater = this.providedUpdater ?? (await import('electron-updater')).default.autoUpdater
    updater.autoDownload = false
    updater.autoInstallOnAppQuit = false
    updater.on('download-progress', progress => this.set({ phase: 'downloading', percent: progress.percent }))
    updater.on('error', () => { /* The invoking promise presents the download failure. */ })
    return (this.updater = updater)
  }

  snapshot(): LauncherUpdateState { return { ...this.state } }

  private set(patch: Partial<LauncherUpdateState>) {
    this.state = { ...this.state, message: undefined, ...patch }
    this.changed(this.snapshot())
  }

  async invoke(operation: string, confirmed = false): Promise<LauncherUpdateState> {
    if (operation === 'status') return this.snapshot()
    if (!['check', 'download', 'install'].includes(operation)) throw new Error('更新操作无效')
    if (this.busy || this.state.phase === 'installing') throw new Error('更新正在进行')
    this.busy = true
    try {
      if (operation === 'check') {
        this.set({ phase: 'checking', percent: undefined })
        const release = await fetchAppRelease(this.source, process.platform, process.arch)
        this.release = release
        this.set({ phase: decideAppUpdate(this.version, release.version)?.updateAvailable ? 'available' : 'current', latestVersion: release.version })
      } else if (operation === 'download') {
        if (!this.packaged) throw new Error('请使用已安装的启动器执行更新')
        const release = this.release
        if (!release?.feedUrl || !decideAppUpdate(this.version, release.version)?.updateAvailable) throw new Error('请先检查可用更新')
        const updater = await this.downloadClient()
        updater.setFeedURL({ provider: 'generic', url: release.feedUrl, channel: release.channel === 'snapshot' ? 'beta' : 'latest', useMultipleRangeRequest: false })
        updater.channel = release.channel === 'snapshot' ? 'beta' : 'latest'
        updater.allowPrerelease = release.channel === 'snapshot'
        updater.allowDowngrade = false
        this.set({ phase: 'downloading', percent: 0 })
        const result = await updater.checkForUpdates()
        if (!result?.isUpdateAvailable || result.updateInfo.version !== release.version) throw new Error('安装清单与发行目录版本不一致')
        assertReleaseManifest(release, result.updateInfo)
        await updater.downloadUpdate()
        this.set({ phase: 'downloaded', percent: 100 })
      } else {
        if (!confirmed || this.state.phase !== 'downloaded' || !this.updater) throw new Error('请先下载更新并在界面确认重启')
        await this.beforeInstall()
        this.set({ phase: 'installing' })
        this.updater.quitAndInstall(false, true)
      }
      return this.snapshot()
    } catch (error) {
      this.set({ phase: 'error', message: error instanceof Error ? error.message : String(error) })
      throw error
    } finally { this.busy = false }
  }
}
