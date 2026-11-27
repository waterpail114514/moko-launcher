import { app, safeStorage } from 'electron'
import path from 'node:path'
import { LauncherService } from './service'
import { configureNetwork } from './network'
import { minecraftDownloadDispatcher } from './vendor/modmind/minecraftDownloadNetwork'
import { normalizeImage, normalizeSkin } from './imageCodec'

export async function createDesktopService(root: string, notify: (type: string, data?: unknown) => void) {
  configureNetwork(minecraftDownloadDispatcher())
  const service = new LauncherService(
    root,
    {
      available: () =>
        safeStorage.isEncryptionAvailable() &&
        (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend?.() !== 'basic_text'),
      encrypt: (text) => safeStorage.encryptString(text),
      decrypt: (value) => safeStorage.decryptString(value)
    },
    notify,
    {
      onlyDirectories:
        process.env.MOKO_DATA_ROOT && process.env.MOKO_DISCOVERY_ROOTS
          ? (() => {
              const directories: unknown = JSON.parse(process.env.MOKO_DISCOVERY_ROOTS!)
              if (
                !Array.isArray(directories) ||
                directories.some((directory) => typeof directory !== 'string' || !path.isAbsolute(directory))
              )
                throw new Error('MOKO_DISCOVERY_ROOTS 需要绝对路径数组')
              return directories as string[]
            })()
          : undefined,
      appData: app.getPath('appData'),
      documents: app.getPath('documents'),
      launcherDirectory: app.isPackaged ? path.dirname(app.getPath('exe')) : process.cwd()
    },
    normalizeImage,
    {
      codec: normalizeSkin,
      agentPath: app.isPackaged
        ? path.join(process.resourcesPath, 'skin/authlib-injector-1.2.8.jar')
        : path.resolve('assets/runtime/authlib-injector-1.2.8.jar')
    }
  )
  await service.init({ discoverLocal: false })
  return service
}
