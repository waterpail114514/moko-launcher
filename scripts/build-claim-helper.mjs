import { promises as fs } from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
const root = path.resolve(import.meta.dirname, '..'),
  work = path.join(root, '.local/claim-helper-build'),
  classes = path.join(work, 'classes')
await fs.mkdir(classes, { recursive: true })
const version = '1.20.1-R0.1-20230921.163938-66',
  api = path.join(work, 'spigot-api-' + version + '.jar')
const url =
  'https://hub.spigotmc.org/nexus/content/repositories/snapshots/org/spigotmc/spigot-api/1.20.1-R0.1-SNAPSHOT/spigot-api-' +
  version +
  '.jar'
try {
  await fs.access(api)
} catch {
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) })
  if (!response.ok) throw new Error('Spigot API download failed')
  await fs.writeFile(api, Buffer.from(await response.arrayBuffer()))
}
function run(command, args) {
  const r = spawnSync(command, args, { cwd: root, encoding: 'utf8', windowsHide: true })
  if (r.status !== 0) throw new Error(r.stderr || 'Java compilation failed')
}
run('javac', [
  '--release',
  '8',
  '-encoding',
  'UTF-8',
  '-cp',
  api,
  '-d',
  classes,
  path.join(root, 'tools/claim-helper/src/dev/modmind/moko/MokoClaim.java')
])
await fs.writeFile(
  path.join(classes, 'plugin.yml'),
  'name: MokoClaim\nversion: 1.0.0\nmain: dev.modmind.moko.MokoClaim\napi-version: "1.13"\nauthor: Moko Launcher\ndescription: Temporary Moko server ownership verification\n'
)
await fs.writeFile(
  path.join(classes, 'moko-claim.properties'),
  'challenge=unconfigured\nclaimId=unconfigured\nexpiresAt=0\n'
)
const output = path.join(root, 'assets/runtime/moko-claim-helper.jar')
run('jar', ['cf', output, '-C', classes, '.'])
console.log(
  JSON.stringify({
    template: output,
    bytes: (await fs.stat(output)).size,
    spigotVersion: version,
    spigotSha256: createHash('sha256')
      .update(await fs.readFile(api))
      .digest('hex'),
    templateSha256: createHash('sha256')
      .update(await fs.readFile(output))
      .digest('hex')
  })
)
