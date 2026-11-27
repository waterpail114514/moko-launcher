import { createDecipheriv } from 'node:crypto'
import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { Vault } from './accounts'

export interface ModMindLocalSession {
  token: string
}

async function smallFile(file: string) {
  const handle = await fs.open(file, 'r')
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > 512 * 1024) throw new Error('本机账号记录无效')
    return await handle.readFile()
  } finally {
    await handle.close()
  }
}

/** The protected key is passed on stdin, never as command-line text. */
export async function windowsUnprotect(bytes: Buffer): Promise<Buffer> {
  const source = `Add-Type -AssemblyName System.Security
$ErrorActionPreference = 'Stop'
try {
  $b = [Convert]::FromBase64String([Console]::In.ReadToEnd())
  $k = [Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
  [Console]::Out.Write([Convert]::ToBase64String($k))
  [Array]::Clear($b,0,$b.Length)
  [Array]::Clear($k,0,$k.Length)
} catch { exit 1 }`
  return new Promise((resolve, reject) => {
    const child = spawn(
      path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(source, 'utf16le').toString('base64')],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], signal: AbortSignal.timeout(5000) }
    )
    let output = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (value) => {
      output += value
      if (output.length > 16384) child.kill()
    })
    child.stderr.resume()
    child.on('error', () => reject(new Error('本机 ModMind 凭据读取失败')))
    child.stdin.on('error', () => {})
    child.on('close', (code) => {
      if (code !== 0 || output.length > 16384 || !/^[A-Za-z0-9+/=\r\n]+$/.test(output))
        reject(new Error('本机 ModMind 凭据读取失败'))
      else resolve(Buffer.from(output.trim(), 'base64'))
    })
    child.stdin.end(bytes.toString('base64'))
  })
}

/** Read-only adapter for ModMind device-credentials v1 on the same Windows user. */
export async function readModMindLocalSession(
  profile: string,
  vault: Vault,
  unprotect: (bytes: Buffer) => Promise<Buffer> = windowsUnprotect,
  platform = process.platform
): Promise<ModMindLocalSession | undefined> {
  if (!vault.available()) return
  try {
    const value = JSON.parse(
      (await smallFile(path.join(profile, 'device-credentials.json'))).toString('utf8')
    )
    if (
      value.version !== 1 ||
      value.provider ||
      value.siteUrl !== 'https://ether-studio.top' ||
      typeof value.encryptedApiKey !== 'string' ||
      value.encryptedApiKey.length > 65536
    )
      return
    const encrypted = Buffer.from(value.encryptedApiKey, 'base64')
    let token: string
    try {
      token = vault.decrypt(encrypted)
    } catch {
      if (platform !== 'win32' || encrypted.subarray(0, 3).toString() !== 'v10' || encrypted.length < 32)
        return
      const localState = JSON.parse((await smallFile(path.join(profile, 'Local State'))).toString('utf8'))
      const protectedKey = Buffer.from(localState?.os_crypt?.encrypted_key ?? '', 'base64')
      if (protectedKey.subarray(0, 5).toString() !== 'DPAPI') return
      const key = await unprotect(protectedKey.subarray(5))
      try {
        if (key.length !== 32) return
        const d = createDecipheriv('aes-256-gcm', key, encrypted.subarray(3, 15))
        d.setAuthTag(encrypted.subarray(-16))
        const plain = Buffer.concat([d.update(encrypted.subarray(15, -16)), d.final()])
        try {
          token = plain.toString('utf8')
        } finally {
          plain.fill(0)
        }
      } finally {
        key.fill(0)
      }
    }
    token = token.trim()
    if (!token || token.length > 16384 || /[\s\x00-\x1f\x7f]/.test(token)) return
    return { token }
  } catch {
    return
  }
}
