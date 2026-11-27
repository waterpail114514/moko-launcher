import { readFile, readdir, writeFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
const packages = new Map()

async function locate(name, parent) {
  for (let current = parent; ; current = path.dirname(current)) {
    const directory = path.join(current, 'node_modules', name)
    if (await stat(path.join(directory, 'package.json')).catch(() => false)) return directory
    if (path.dirname(current) === current) throw new Error(`Dependency missing: ${name}`)
  }
}
async function visit(name, parent, optional = false) {
  let directory
  try {
    directory = await locate(name, parent)
  } catch (error) {
    if (optional) return
    throw error
  }
  if (packages.has(directory)) return
  const pkg = JSON.parse(await readFile(path.join(directory, 'package.json'), 'utf8'))
  packages.set(directory, { pkg, texts: [] })
  for (const file of await readdir(directory)) {
    if (
      /^(licen[sc]e|copying|notice)([.-]|$)/i.test(file) &&
      (await stat(path.join(directory, file))).isFile()
    ) {
      packages.get(directory).texts.push({ file, text: await readFile(path.join(directory, file), 'utf8') })
    }
  }
  for (const dependency of Object.keys(pkg.dependencies ?? {})) {
    await visit(dependency, directory, Boolean(pkg.optionalDependencies?.[dependency]))
  }
  for (const dependency of Object.keys(pkg.optionalDependencies ?? {}))
    await visit(dependency, directory, true)
}

for (const dependency of [
  ...Object.keys(manifest.dependencies),
  'electron',
  'react',
  'react-dom',
  'lucide-react'
]) {
  await visit(dependency, root)
}
const rows = [...packages.values()].sort((a, b) => a.pkg.name.localeCompare(b.pkg.name))
let document = `# Third-party notices\n\nGenerated from installed, locked dependencies by scripts/third-party-notices.mjs.\n\nMoko Launcher is licensed AGPL-3.0-only. The ModMind-derived modules in src/main/vendor/modmind retain that license; their source snapshot and checksums are recorded in docs/reuse-source-files.json. The complete AGPL text is provided in LICENSE.\n\nElectron also ships its upstream LICENSE and LICENSES.chromium.html with the executable. Minecraft, Java runtimes and game content are downloaded only for user-selected installation tasks and are not included in this distribution.\n\n| Package | Version | License |\n| --- | --- | --- |\n`
for (const { pkg } of rows)
  document += `| ${pkg.name} | ${pkg.version} | ${typeof pkg.license === 'string' ? pkg.license : JSON.stringify(pkg.license)} |\n`
document += '\n## Bundled offline skin component\n\nauthlib-injector 1.2.8, official build 56, unmodified (349,681 bytes), AGPL-3.0-or-later. Copyright Haowei Wen and contributors. Source and license: https://github.com/yushijinhun/authlib-injector/tree/v1.2.8 ; https://github.com/yushijinhun/authlib-injector/blob/v1.2.8/COPYING.md . SHA-256: 9c7f4343e6c82034958ffb48c14a2cb0c85928be7283103ce17da00c6d5a7b10. Full AGPL license is also included in LICENSE. Used only with a selected offline account and local custom skin; official accounts use their existing authentication.\n'
document += '\n## Moko server claim helper\n\nThe bundled moko-claim-helper.jar is built from tools/claim-helper/src in this repository, AGPL-3.0-only. It compiles against the provided Spigot API 1.20.1-R0.1-20230921.163938-66; the API and its dependencies are not included in the helper. Spigot API source and GPL-3.0 license: https://hub.spigotmc.org/stash/projects/SPIGOT/repos/bukkit/browse . Build dependency SHA-256: d8aa356781e32896e7d78490813975cac7ca8d99126adc41c2836c56c68b9c3e . Build command: node scripts/build-claim-helper.mjs .\n'
for (const { pkg, texts } of rows) {
  document += `\n## ${pkg.name} ${pkg.version}\n\nSource: ${typeof pkg.repository === 'string' ? pkg.repository : (pkg.repository?.url ?? pkg.homepage ?? 'See package metadata')}\n`
  if (!texts.length)
    document += '\nLicense identifier is recorded above. See upstream package for additional notices.\n'
  for (const item of texts) document += `\n${item.file}:\n\n\`\`\`text\n${item.text.trim()}\n\`\`\`\n`
}
await writeFile(path.join(root, 'THIRD_PARTY_NOTICES.md'), document)
process.stdout.write(`Recorded ${rows.length} dependencies and their available license texts.\n`)
