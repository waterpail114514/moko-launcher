import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import type { ResolvedVersion } from '@xmcl/core'

// XMCL installs hash-named indexes; PCL and other launchers often use the public ID.
// Select an existing, verified index without renaming another launcher's files.
export async function launchUsesHashedAssets(
  root: string,
  version: Pick<ResolvedVersion, 'assets' | 'assetIndex'>
) {
  const expected = version.assetIndex?.sha1?.toLowerCase(),
    id = version.assets || version.assetIndex?.id
  if (!id && !expected) return false
  const candidates = [
    ...(expected && /^[a-f0-9]{40}$/.test(expected) ? [{ name: expected, hashed: true }] : []),
    ...(id && /^[a-zA-Z0-9_.-]{1,120}$/.test(id) && id !== '.' && id !== '..'
      ? [{ name: id, hashed: false }]
      : [])
  ]
  for (const candidate of candidates) {
    try {
      const file = path.join(root, 'assets/indexes', candidate.name + '.json'),
        stat = await fs.stat(file)
      if (!stat.isFile() || stat.size > 32 * 1024 * 1024) continue
      const bytes = await fs.readFile(file)
      if (expected && createHash('sha1').update(bytes).digest('hex') !== expected) continue
      const index = JSON.parse(bytes.toString('utf8'))
      if (!index.objects || typeof index.objects !== 'object' || Array.isArray(index.objects)) continue
      return candidate.hashed
    } catch {
      /* Try the other naming convention. */
    }
  }
  throw new Error('游戏资源索引缺失或校验失败，请先执行“校验并修复”')
}

export async function prepareFirstLaunchOptions(gamePath: string) {
  try {
    await fs.writeFile(path.join(gamePath, 'options.txt'), 'narrator:0\nonboardAccessibility:false\n', {
      flag: 'wx'
    })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
}
