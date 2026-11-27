/** Rebuild the vector master, or export PNG sizes directly from the saved SVG. */
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const root = fileURLToPath(new URL('../', import.meta.url))
const work = path.join(root, '.local', 'branding-vector')
const stem = 'moko-launcher-logo-v11-eyes'
const output = path.join(root, 'assets', 'branding', stem)
const baseOutput = path.join(root, 'assets', 'branding', 'moko-launcher-logo-v10-vector')
const source = path.join(root, 'assets', 'branding', 'moko-launcher-logo-v9-refined.png')
const traceScript = path.join(root, 'scripts', 'vectorize-branding.py')
const renderOnly = process.argv.includes('--render-only')
const refineOnly = process.argv.includes('--refine-only')

function loadSharp() {
  const candidates = [
    process.env.MOKO_SHARP_MODULE,
    'sharp',
    path.join(root, '..', 'modmind', 'node_modules', 'sharp')
  ].filter(Boolean)
  for (const candidate of candidates) {
    try {
      return require(candidate)
    } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') throw error
    }
  }
  throw new Error('Install sharp for asset authoring, or set MOKO_SHARP_MODULE to its module path.')
}

const sharp = loadSharp()
function python(script, args) {
  const result = spawnSync(process.env.MOKO_PYTHON ?? 'python', [script, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, PYTHONUTF8: '1', OPENBLAS_NUM_THREADS: '1' },
    windowsHide: true
  })
  if (result.status !== 0)
    throw new Error(result.stderr || result.error?.message || 'Vector asset authoring failed')
  if (result.stdout.trim()) process.stdout.write(result.stdout)
}

await mkdir(work, { recursive: true })
if (!renderOnly && !refineOnly) {
  python(traceScript, ['prepare', '--source', source, '--work', work])
  await sharp(path.join(work, 'regions.svg')).png().toFile(path.join(work, 'regions.png'))
  python(traceScript, ['finish', '--work', work, '--output', `${baseOutput}.svg`])
}
if (!renderOnly) python(path.join(root, 'scripts', 'refine-branding-eyes.py'), [])

const svg = await readFile(`${output}.svg`, 'utf8')
if (
  /<(?:image|script|foreignObject)\b|data:image|https?:\/\//i.test(
    svg.replace('http://www.w3.org/2000/svg', '')
  )
) {
  throw new Error('Vector master must contain local SVG geometry only')
}
const sourceWidth = Number(svg.match(/viewBox="0 0 ([\d.]+) /)?.[1])
if (!Number.isFinite(sourceWidth)) throw new Error('SVG requires its original viewBox')

function viewport(size, content = svg) {
  return content.replace(/<svg\b[^>]*>/, (start) =>
    start.replace(/\bwidth="[^"]*"/, `width="${size}"`).replace(/\bheight="[^"]*"/, `height="${size}"`)
  )
}

const exports = []
for (const size of [16, 24, 32, 48, 64, 128, 256, 512, 1024, sourceWidth, 2048]) {
  const file = size === sourceWidth ? `${output}.png` : `${output}-${size}.png`
  // Set the SVG viewport before rendering; each PNG is rasterized from curves
  // at its own resolution, including the 2048px export.
  await sharp(Buffer.from(viewport(size)))
    .png()
    .toFile(file)
  const metadata = await sharp(file).metadata()
  exports.push({
    file: path.relative(root, file).replaceAll('\\', '/'),
    width: metadata.width,
    height: metadata.height,
    alpha: metadata.hasAlpha
  })
}

const preview = path.join(root, 'docs', 'branding', 'vector-v11')
await mkdir(preview, { recursive: true })
for (const [name, background] of [
  ['light', '#eef0f4'],
  ['dark', '#151b25']
]) {
  await sharp(Buffer.from(viewport(768)))
    .flatten({ background })
    .png()
    .toFile(path.join(preview, `${name}.png`))
}
const baseSvg = await readFile(`${baseOutput}.svg`, 'utf8')
for (const [name, content] of [
  ['eyes-before', baseSvg],
  ['eyes-after', svg]
]) {
  // Render eye details from the curves at 3x; do not enlarge an existing PNG.
  await sharp(Buffer.from(viewport(sourceWidth * 3, content)))
    .extract({ left: 1005, top: 2025, width: 1710, height: 615 })
    .png()
    .toFile(path.join(preview, `${name}.png`))
}
await writeFile(
  path.join(preview, 'exports.json'),
  JSON.stringify(
    {
      svg: path.relative(root, `${output}.svg`).replaceAll('\\', '/'),
      pngSource: 'SVG viewport rasterization',
      exports
    },
    null,
    2
  ) + '\n'
)
process.stdout.write(`Exported SVG master and ${exports.length} PNG sizes.\n`)
