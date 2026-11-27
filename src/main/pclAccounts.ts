import { createDecipheriv } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { profileSkin, officialSkinUrl, type OfficialSkin } from './officialSkin'

// Independent reader for the PCL 2.13.1.1 CacheMsV2 storage format.
// Protocol and local binary verification: docs/existing-launcher-accounts.md.
// Only Minecraft sessions are read; OAuth refresh tokens stay with PCL.
export interface PclSession {
  accessToken: string
  uuid: string
  name: string
  expiresAt: number
  skin?: OfficialSkin
  skinCacheRoot?: string
}
export type PclSessionReader = () => Promise<PclSession | undefined>

function storageHash(value: string): bigint {
  let hash = 5381n
  for (let i = 0; i < value.length; i++)
    hash = BigInt.asUintN(64, (hash << 5n) ^ hash ^ BigInt(value.charCodeAt(i)))
  return hash ^ 0xa98f501bc684032fn
}

export async function readPclSkinCache(
  root: string | undefined,
  texture: OfficialSkin
): Promise<Buffer | undefined> {
  const url = officialSkinUrl(texture.url)
  if (!root || !path.isAbsolute(root) || !url) return
  const file = path.join(root, 'Cache', 'Skin', `${storageHash(url)}.png`)
  const handle = await fs.open(file, 'r').catch(() => undefined)
  if (!handle) return
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size < 33 || stat.size > 1024 * 1024) return
    const bytes = Buffer.alloc(stat.size)
    if ((await handle.read(bytes, 0, bytes.length, 0)).bytesRead === bytes.length) return bytes
  } finally {
    await handle.close()
  }
}

export function decodePclSession(values: Record<string, unknown>): PclSession | undefined {
  if (!values.CacheMsV2Access) return undefined
  try {
    if (typeof values.Identify !== 'string' || values.Identify.length < 3 || values.Identify.length > 4096)
      throw new Error()
    const hardware = String(values.LastConfig ?? 'Unknown')
        .toUpperCase()
        .replace(/^\{|\}$/g, ''),
      hash = storageHash(hardware + values.Identify)
        .toString(16)
        .toUpperCase()
        .padStart(16, '7'),
      identity = [hash.slice(4, 8), hash.slice(12, 16), hash.slice(0, 4), hash.slice(8, 12)].join('-'),
      key = Buffer.from(
        storageHash('PCL' + identity)
          .toString()
          .padStart(8, 'X')
          .slice(0, 8)
      ),
      tripleKey = Buffer.concat([key, key, key])
    const decrypt = (name: string): string => {
      const value = values[name]
      if (typeof value !== 'string' || value.length > 65536 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value))
        throw new Error()
      const cipher = Buffer.from(value, 'base64')
      if (!cipher.length || cipher.length % 8 || cipher.toString('base64') !== value) throw new Error()
      // EDE with three equal keys is DES, available without enabling legacy OpenSSL providers.
      const decipher = createDecipheriv('des-ede3-cbc', tripleKey, Buffer.from('95168702')),
        plain = Buffer.concat([decipher.update(cipher), decipher.final()])
      return new TextDecoder('utf-8', { fatal: true }).decode(plain)
    }
    const accessToken = decrypt('CacheMsV2Access'),
      uuid = decrypt('CacheMsV2Uuid').replaceAll('-', '').toLowerCase(),
      name = decrypt('CacheMsV2Name'),
      expiry = Number(decrypt('CacheMsV2Expires')),
      expiresAt = expiry < 1e12 ? expiry * 1000 : expiry
    if (
      !accessToken ||
      accessToken.length > 32768 ||
      /\s/.test(accessToken) ||
      !/^[a-f0-9]{32}$/.test(uuid) ||
      !/^[A-Za-z0-9_]{1,16}$/.test(name) ||
      !Number.isSafeInteger(expiresAt) ||
      expiresAt <= 0 ||
      expiresAt > 8640000000000000
    )
      throw new Error()
    let skin: OfficialSkin | undefined
    if (values.CacheMsV2ProfileJson) {
      try {
        const profile = JSON.parse(decrypt('CacheMsV2ProfileJson'))
        if (profile?.id?.replaceAll('-', '').toLowerCase() === uuid) skin = profileSkin(profile)
      } catch {
        // A missing or malformed optional profile should not prevent login synchronization.
      }
    }
    return { accessToken, uuid, name, expiresAt, ...(skin ? { skin } : {}) }
  } catch {
    // Crypto and process errors can contain input data; keep them out of UI, MCP and logs.
    throw new Error('读取 PCL 登录信息失败。请在 PCL 中重新登录后重试；当前适配 PCL 2.13 的微软账号缓存。')
  }
}

export const readPclSession: PclSessionReader = async () => {
  if (process.platform !== 'win32') throw new Error('PCL 账号同步目前支持 Windows')
  const script = `
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)
$pclKey=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\\PCL',$false)
if($null -eq $pclKey){[Console]::Write('null');exit}
try {
  $result=@{}
  foreach($name in @('Identify','CacheMsV2Access','CacheMsV2Uuid','CacheMsV2Name','CacheMsV2Expires','CacheMsV2ProfileJson','SystemSystemCache')) {
    $result[$name]=$pclKey.GetValue($name,$null)
  }
  $hardwareKey=[Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SYSTEM\\HardwareConfig',$false)
  try {$result['LastConfig']=if($null -ne $hardwareKey){$hardwareKey.GetValue('LastConfig','Unknown')}else{'Unknown'}}
  finally {if($null -ne $hardwareKey){$hardwareKey.Dispose()}}
  [Console]::Write((ConvertTo-Json -InputObject $result -Compress))
} finally {$pclKey.Dispose()}
`
  let values: Record<string, unknown> | null
  try {
    const executable = path.join(
        process.env.SystemRoot ?? 'C:\\Windows',
        'System32/WindowsPowerShell/v1.0/powershell.exe'
      ),
      { stdout } = await promisify(execFile)(
        executable,
        [
          '-NoLogo',
          '-NoProfile',
          '-NonInteractive',
          '-EncodedCommand',
          Buffer.from(script, 'utf16le').toString('base64')
        ],
        { windowsHide: true, timeout: 5000, maxBuffer: 256 * 1024, encoding: 'utf8' }
      )
    values = JSON.parse(stdout.trim() || 'null')
    if (values !== null && (typeof values !== 'object' || Array.isArray(values))) throw new Error()
  } catch {
    throw new Error('无法读取本机 PCL 登录记录，请稍后重试')
  }
  const session = values ? decodePclSession(values) : undefined
  if (!session) return
  const custom = values?.SystemSystemCache
  session.skinCacheRoot =
    typeof custom === 'string' && path.isAbsolute(custom) ? custom : path.join(os.tmpdir(), 'PCL')
  return session
}
