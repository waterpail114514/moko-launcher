import { afterEach, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { collectJavaCandidates, javaPathKey, normalizeJavaExecutable } from '../src/main/javaDiscovery'
import { JavaManager, probeJava } from '../src/main/java'
import { Store } from '../src/main/storage'
const roots: string[] = []
const javaName = process.platform === 'win32' ? 'java.exe' : 'java'
async function fixture() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'moko-java-')))
  roots.push(root)
  return root
}
async function javaAt(home: string) {
  const file = path.join(home, 'bin', javaName)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, 'not an executable; discovery must still probe it before use')
  return fs.realpath(file)
}
afterEach(async () => {
  const temp = await fs.realpath(os.tmpdir())
  for (const root of roots.splice(0)) {
    if (!root.startsWith(path.join(temp, 'moko-java-'))) throw new Error('清理范围错误')
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
it('finds every PATH Java, quoted homes and saved executables, then deduplicates', async () => {
  const root = await fixture(),
    home = path.join(root, '中文 Java 21')
  const a = await javaAt(home),
    b = await javaAt(path.join(root, '第二个 JDK'))
  const values = await collectJavaCandidates(path.join(root, 'managed'), [a, home, path.dirname(a)], {
    env: { JAVA_HOME: `"${home}"`, PATH: `"${path.dirname(a)}"${path.delimiter}${path.dirname(b)}` },
    searchRoots: [],
    registryHomes: async () => [home]
  })
  expect(values.map(javaPathKey).sort()).toEqual([a, b].map(javaPathKey).sort())
})
it('finds flat and nested official runtimes, other-drive vendor layouts and managed Java', async () => {
  const root = await fixture(),
    runtime = path.join(root, '.minecraft/runtime'),
    vendor = path.join(root, 'D盘/Program Files/Java')
  const a = await javaAt(path.join(runtime, 'java-runtime-delta'))
  const b = await javaAt(path.join(runtime, 'java-runtime-epsilon/windows-x64/java-runtime-epsilon'))
  const c = await javaAt(path.join(vendor, 'jdk-22'))
  const managed = path.join(root, 'managed'),
    d = await javaAt(path.join(managed, '17'))
  const values = await collectJavaCandidates(managed, [], {
    env: {},
    registryHomes: async () => [],
    searchRoots: [
      { path: runtime, depth: 4 },
      { path: vendor, depth: 2 }
    ]
  })
  expect(values.map(javaPathKey).sort()).toEqual([a, b, c, d].map(javaPathKey).sort())
})
it('uses relocated AppData for Minecraft and ModMind runtimes', async () => {
  const root = await fixture(),
    appData = path.join(root, '转移后的 AppData')
  const a = await javaAt(path.join(appData, '.minecraft/runtime/jre-legacy'))
  const b = await javaAt(path.join(appData, 'modmind/build-jdks/temurin-21-x64'))
  const values = await collectJavaCandidates(path.join(root, 'managed'), [], {
    home: root,
    appData,
    env: { PATH: '' },
    registryHomes: async () => []
  })
  expect(values.map(javaPathKey)).toEqual(expect.arrayContaining([a, b].map(javaPathKey)))
})
it('resolves linked installs without duplicate entries or directory loops', async () => {
  const root = await fixture(),
    home = path.join(root, 'actual'),
    actual = await javaAt(home)
  const alias = path.join(root, 'alias')
  await fs.symlink(home, alias, process.platform === 'win32' ? 'junction' : 'dir')
  await fs.symlink(root, path.join(root, 'cycle'), process.platform === 'win32' ? 'junction' : 'dir')
  const values = await collectJavaCandidates(path.join(root, 'managed'), [alias], {
    env: {},
    registryHomes: async () => [],
    searchRoots: [{ path: root, depth: 4 }]
  })
  expect(values).toEqual([actual])
})
it('handles missing directories and registry failures while preserving working candidates', async () => {
  const root = await fixture(),
    actual = await javaAt(path.join(root, 'valid'))
  const values = await collectJavaCandidates(path.join(root, 'missing'), [actual, path.join(root, 'gone')], {
    env: {},
    registryHomes: async () => {
      throw new Error('Registry unavailable')
    },
    searchRoots: [{ path: path.join(root, 'absent'), depth: 4 }]
  })
  expect(values).toEqual([actual])
  expect(await probeJava(actual)).toBeUndefined()
  expect(await normalizeJavaExecutable(path.join(root, 'missing/javaw.exe'))).toBeUndefined()
})
it('coalesces concurrent scans, keeps saved paths and selects the exact required Java', async () => {
  const root = await fixture(),
    store = new Store(root)
  await store.init()
  await store.update((state) => {
    state.settings.javaPaths = [path.join(root, 'temporarily disconnected/bin/java.exe')]
  })
  let registryReads = 0
  const manager = new JavaManager(store, {
    env: {},
    registryHomes: async () => {
      registryReads++
      return []
    },
    searchRoots: []
  })
  expect(manager.status).toBe('idle')
  const pending = manager.scan(false)
  expect(manager.status).toBe('scanning')
  expect(manager.scan()).toBe(pending)
  expect(await pending).toEqual([])
  expect(manager.status).toBe('ready')
  expect(await manager.scan(false)).toEqual([])
  expect(registryReads).toBe(1)
  await manager.scan()
  expect(registryReads).toBe(2)
  expect(store.state.settings.javaPaths).toHaveLength(1)
  manager.found = [
    { path: 'java25', major: 25, version: '25.0.1' },
    { path: 'java21', major: 21, version: '21.0.9' },
    { path: 'java17', major: 17, version: '17.0.17' }
  ]
  expect((await manager.resolve('1.21.1')).path).toBe('java21')
  expect((await manager.resolve('1.20.1')).path).toBe('java17')
  expect((await manager.resolve('26.3')).path).toBe('java25')
})
