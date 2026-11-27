import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

// Discovery strategy references ModMind buildRuntime.ts (AGPL-3.0-only); snapshot in docs/java-discovery.md.
// Keep the launcher scanner independent of Electron and of Gradle's JDK requirements.
const execute = promisify(execFile)
const executableName = process.platform === 'win32' ? 'java.exe' : 'java'
export const javaPathKey = (value: string) => (process.platform === 'win32' ? value.toLowerCase() : value)
const unquote = (value: string) => value.trim().replace(/^"|"$/g, '')
export interface JavaSearchRoot {
  path: string
  depth: number
}
export interface JavaDiscoveryOptions {
  appData?: string
  home?: string
  env?: NodeJS.ProcessEnv
  minecraftRoots?: string[]
  searchRoots?: JavaSearchRoot[]
  registryHomes?: () => Promise<string[]>
}

export async function normalizeJavaExecutable(value: string): Promise<string | undefined> {
  let candidate = unquote(value)
  if (!candidate) return undefined
  if (candidate === 'java' || candidate === 'java.exe') {
    for (const directory of (process.env.PATH ?? '').split(path.delimiter)) {
      if (!unquote(directory)) continue
      const found = await normalizeJavaExecutable(path.join(path.resolve(unquote(directory)), executableName))
      if (found) return found
    }
    return undefined
  }
  const info = await fs.stat(candidate).catch(() => undefined)
  if (info?.isDirectory())
    candidate = path.join(
      candidate,
      path.basename(candidate).toLowerCase() === 'bin' ? '' : 'bin',
      executableName
    )
  else if (process.platform === 'win32' && path.basename(candidate).toLowerCase() === 'javaw.exe')
    candidate = path.join(path.dirname(candidate), executableName)
  const actual = await fs.realpath(candidate).catch(() => undefined)
  if (!actual || !(await fs.stat(actual).catch(() => undefined))?.isFile()) return undefined
  return actual
}

let registryScan: Promise<string[]> | undefined
async function windowsJavaHomes(): Promise<string[]> {
  if (process.platform !== 'win32') return []
  if (registryScan) return registryScan
  // Read only Java installation values, in both registry views. Never execute registry commands.
  const script = String.raw`
[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)
$found=[System.Collections.Generic.List[string]]::new()
function Read-JavaKey($key,$depth) {
  if($null -eq $key -or $depth -gt 5){return}
  try {
    foreach($name in @('JavaHome','Path','InstallationPath','InstallDir')) {
      $value=$key.GetValue($name)
      if($value -is [string] -and [IO.Path]::IsPathRooted($value)){$found.Add($value)}
    }
    foreach($name in ($key.GetSubKeyNames() | Select-Object -First 64)) {
      $child=$null
      try {$child=$key.OpenSubKey($name); Read-JavaKey $child ($depth+1)} catch {} finally {if($child){$child.Dispose()}}
    }
  } catch {}
}
foreach($hive in @([Microsoft.Win32.RegistryHive]::LocalMachine,[Microsoft.Win32.RegistryHive]::CurrentUser)) {
  foreach($view in @([Microsoft.Win32.RegistryView]::Registry64,[Microsoft.Win32.RegistryView]::Registry32)) {
    $base=$null
    try {
      $base=[Microsoft.Win32.RegistryKey]::OpenBaseKey($hive,$view)
      foreach($name in @('SOFTWARE\JavaSoft','SOFTWARE\Eclipse Adoptium','SOFTWARE\AdoptOpenJDK','SOFTWARE\Azul Systems','SOFTWARE\Microsoft\JDK','SOFTWARE\Amazon Corretto')) {
        $key=$null
        try {$key=$base.OpenSubKey($name); Read-JavaKey $key 0} catch {} finally {if($key){$key.Dispose()}}
      }
    } catch {} finally {if($base){$base.Dispose()}}
  }
}
ConvertTo-Json -InputObject @($found | Select-Object -Unique) -Compress
`
  registryScan = execute(
    path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64')
    ],
    { windowsHide: true, timeout: 6000, maxBuffer: 256 * 1024, encoding: 'utf8' }
  )
    .then(({ stdout }) => {
      const values: unknown = JSON.parse(stdout.trim() || '[]')
      return Array.isArray(values) ? values.filter((v): v is string => typeof v === 'string') : []
    })
    .catch(() => [])
    .finally(() => {
      registryScan = undefined
    })
  return registryScan
}

async function commonRoots(options: JavaDiscoveryOptions): Promise<JavaSearchRoot[]> {
  if (options.searchRoots) return options.searchRoots
  const env = options.env ?? process.env,
    home = options.home ?? os.homedir()
  const appData =
    options.appData ??
    env.APPDATA ??
    path.join(home, process.platform === 'darwin' ? 'Library/Application Support' : '.config')
  const roots: JavaSearchRoot[] = []
  const add = (directory: string | undefined, depth: number) => {
    if (directory) roots.push({ path: directory, depth })
  }
  for (const minecraft of new Set([
    path.join(appData, '.minecraft'),
    path.join(home, '.minecraft'),
    ...(options.minecraftRoots ?? [])
  ]))
    add(path.join(minecraft, 'runtime'), 4)
  add(path.join(appData, 'modmind/minecraft-runtime/java'), 3)
  add(path.join(appData, 'modmind/build-jdks'), 2)
  add(path.join(home, '.jdks'), 2)
  add(path.join(home, '.sdkman/candidates/java'), 2)
  if (process.platform === 'win32') {
    const bases = new Set(
      [env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432].filter((v): v is string => Boolean(v))
    )
    // Inspect known install directories on each drive; no whole-drive recursive search.
    for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ')
      for (const folder of ['Program Files', 'Program Files (x86)']) {
        const base = `${letter}:\\${folder}`
        if ((await fs.stat(base).catch(() => undefined))?.isDirectory()) bases.add(base)
      }
    for (const base of bases)
      for (const vendor of [
        'Java',
        'Eclipse Adoptium',
        'AdoptOpenJDK',
        'Microsoft',
        'Zulu',
        'Azul Systems',
        'Amazon Corretto',
        'BellSoft',
        'Semeru'
      ])
        add(path.join(base, vendor), 2)
    add(env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs/Eclipse Adoptium'), 2)
  } else if (process.platform === 'darwin') {
    add('/Library/Java/JavaVirtualMachines', 4)
    add(path.join(home, 'Library/Java/JavaVirtualMachines'), 4)
    add('/opt/homebrew/opt/openjdk', 3)
  } else add('/usr/lib/jvm', 2)
  return roots
}

export async function collectJavaCandidates(
  managedRoot: string,
  configured: string[],
  options: JavaDiscoveryOptions = {}
): Promise<string[]> {
  const env = options.env ?? process.env
  const result = new Map<string, string>()
  const add = async (value: string) => {
    if (result.size >= 256) return
    const candidate = await normalizeJavaExecutable(value)
    if (candidate) result.set(javaPathKey(candidate), candidate)
  }
  for (const value of [...configured, env.JAVA_HOME, env.JDK_HOME].filter((v): v is string => Boolean(v)))
    await add(value)
  for (const entry of (env.PATH ?? '').split(path.delimiter).slice(0, 256))
    if (unquote(entry)) await add(path.join(unquote(entry), executableName))
  for (const value of await (options.registryHomes ?? windowsJavaHomes)().catch(() => [])) await add(value)
  const seen = new Map<string, number>()
  let directories = 0
  const visit = async (directory: string, depth: number): Promise<void> => {
    if (directories >= 1600 || result.size >= 256) return
    const real = await fs.realpath(directory).catch(() => undefined)
    if (!real) return
    const key = javaPathKey(real)
    if ((seen.get(key) ?? -1) >= depth) return
    seen.set(key, depth)
    directories++
    await add(real)
    if (result.has(javaPathKey(path.join(real, 'bin', executableName))) || depth <= 0) return
    const entries = await fs.readdir(real, { withFileTypes: true }).catch(() => [])
    for (const entry of entries.slice(0, 128)) {
      if (entry.name === 'bin' || entry.name === 'lib' || entry.name === 'legal') continue
      if (entry.isDirectory() || entry.isSymbolicLink()) await visit(path.join(real, entry.name), depth - 1)
    }
  }
  for (const root of [{ path: managedRoot, depth: 3 }, ...(await commonRoots(options))])
    await visit(root.path, root.depth)
  return [...result.values()]
}
