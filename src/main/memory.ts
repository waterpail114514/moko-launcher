import os from 'node:os'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { Instance, JavaInfo, MemoryAllocation, Settings } from '../shared/types'

export function validateMemory(input: Record<string, unknown>, inherit = false): void {
  if (
    input.memoryMode !== undefined &&
    !(inherit ? ['inherit', 'auto', 'manual'] : ['auto', 'manual']).includes(input.memoryMode as string)
  )
    throw new Error('内存分配模式无效')
  if (
    input.memory !== undefined &&
    (!Number.isSafeInteger(input.memory) || Number(input.memory) < 512 || Number(input.memory) > 65536)
  )
    throw new Error('内存范围为 512–65536 MB')
}

export function memoryPreference(
  instance: Pick<Instance, 'memory' | 'memoryMode'>,
  settings: Pick<Settings, 'memory' | 'memoryMode'>
) {
  const inherited = instance.memoryMode === 'inherit'
  return {
    inherited,
    mode:
      instance.memoryMode === 'inherit' ? (settings.memoryMode ?? 'auto') : (instance.memoryMode ?? 'manual'),
    memory: inherited ? settings.memory : instance.memory
  }
}

export async function enabledModCount(gamePath: string): Promise<number> {
  try {
    const entries = await fs.readdir(path.join(gamePath, 'mods'), { withFileTypes: true })
    return entries.filter((entry) => entry.isFile() && /\.(jar|zip|litemod)$/i.test(entry.name)).length
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0
    throw new Error('无法读取模组目录，请检查磁盘连接和目录权限', { cause: error })
  }
}

// Independent policy, using physical memory and local content only. Values are MiB.
export function allocateMemory(
  instance: Pick<Instance, 'memory' | 'memoryMode' | 'minecraft' | 'loader'>,
  settings: Pick<Settings, 'memory' | 'memoryMode'>,
  modCount: number,
  java?: Pick<JavaInfo, 'arch'>,
  system = { total: os.totalmem() / 1024 ** 2, available: os.freemem() / 1024 ** 2 }
): MemoryAllocation {
  const preference = memoryPreference(instance, settings)
  const totalMemory = Math.max(512, Math.floor(system.total))
  const availableMemory = Math.max(0, Math.min(totalMemory, Math.floor(system.available)))
  const reservedMemory = Math.max(1024, Math.ceil(totalMemory * 0.1))
  const minor = /^1\.(\d+)/.exec(instance.minecraft)?.[1]
  const baseline = minor
    ? Number(minor) <= 12
      ? 1024
      : Number(minor) <= 16
        ? 1536
        : Number(minor) < 20
          ? 2048
          : 3072
    : 3072
  const targetMemory =
    preference.mode === 'manual'
      ? preference.memory
      : Math.min(
          12288,
          Math.ceil(
            (baseline + (instance.loader !== 'vanilla' || modCount > 0 ? 1024 + modCount * 16 : 0)) / 256
          ) * 256
        )
  const budget = Math.max(
    512,
    Math.floor(Math.min(totalMemory * 0.6, availableMemory - reservedMemory) / 256) * 256
  )
  const javaLimit = java?.arch === '32' ? 1024 : 65536
  if (preference.mode === 'manual' && targetMemory > javaLimit)
    throw new Error('32 位 Java 最多分配 1024 MB，请选择 64 位 Java 或降低手动内存')
  const maxMemory = preference.mode === 'manual' ? targetMemory : Math.min(targetMemory, budget, javaLimit)
  return {
    mode: preference.mode,
    inherited: preference.inherited,
    maxMemory,
    targetMemory,
    totalMemory,
    availableMemory,
    reservedMemory,
    modCount,
    limited: maxMemory < targetMemory,
    javaLimited: javaLimit < targetMemory
  }
}

export function withoutHeapArguments(args: string[]): string[] {
  return args.filter((arg) => !/^(?:-Xm[xs]|-XX:(?:MaxHeapSize|InitialHeapSize)=)/i.test(arg))
}
