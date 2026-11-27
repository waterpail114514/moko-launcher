import { lstat, realpath, rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = await realpath(fileURLToPath(new URL('../', import.meta.url)))
const output = path.join(root, 'out')
try {
  const info = await lstat(output)
  if (info.isSymbolicLink() || (await realpath(output)) !== output)
    throw new Error('Refusing to clean a redirected build output directory')
  await rm(output, { recursive: true, force: true })
} catch (error) {
  if (error.code !== 'ENOENT') throw error
}
