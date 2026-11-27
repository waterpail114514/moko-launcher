// Public names only. Cached, resumable, sequential requests; honors Retry-After.
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../', import.meta.url)),
  cache = path.join(root, '.local/mcmod-name-pages'),
  output = path.join(root, 'src/shared/data/mcmod-names.json'),
  pages = Number(process.env.MOKO_MCMOD_PAGES ?? 240),
  packPages = Number(process.env.MOKO_MCMOD_PACK_PAGES ?? 60),
  delay = Math.max(1200, Number(process.env.MOKO_MCMOD_DELAY ?? 1400)),
  rows = new Map(),
  failures = []
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const clean = (value) =>
  value
    .replace(/<[^>]*>/g, '')
    .replace(/&(?:nbsp|#160);/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .trim()
await fs.mkdir(cache, { recursive: true })
await fs.mkdir(path.dirname(output), { recursive: true })
try {
  for (const row of JSON.parse(await fs.readFile(output, 'utf8'))) rows.set(row[0] + ':' + row[1], row)
} catch {}
async function page(url) {
  const file = path.join(cache, createHash('sha256').update(url).digest('hex') + '.html')
  const cached = await fs.readFile(file, 'utf8').catch(() => '')
  if (cached) return cached
  for (let attempt = 0; attempt < 4; attempt++) {
    await sleep(delay)
    const response = await fetch(url, {
      headers: { 'User-Agent': 'MokoLauncher/0.1 (public resource-name index)' },
      signal: AbortSignal.timeout(20000)
    })
    if (response.status === 429 || response.status === 503) {
      const retry = response.headers.get('retry-after'),
        seconds = Number(retry)
      await response.body?.cancel()
      await sleep(
        Math.max(
          5000 * (attempt + 1),
          Number.isFinite(seconds) ? seconds * 1000 : retry ? Date.parse(retry) - Date.now() : 0
        )
      )
      continue
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const html = await response.text()
    if (/captcha|人机验证|安全验证/i.test(html.slice(0, 2000))) throw new Error('Site verification requested')
    await fs.writeFile(file, html)
    return html
  }
  throw new Error('Rate limited; cached progress retained')
}
async function save() {
  const result = [...rows.values()].sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1]),
    text = JSON.stringify(result)
  await fs.writeFile(output, text + '\n')
  await fs.writeFile(
    path.join(root, 'src/shared/data/mcmod-names.source.json'),
    JSON.stringify(
      {
        source: 'https://www.mcmod.cn/',
        retrievedAt: new Date().toISOString(),
        sourceNotice:
          'Source pages state CC BY-NC-SA 3.0; names, aliases and source identifiers only; original articles are not bundled.',
        schema: ['kind', 'mcmodId', 'chinese', 'original', 'abbreviation'],
        entries: result.length,
        byKind: Object.fromEntries(
          ['mod', 'modpack', 'resourcepack', 'shader'].map((kind) => [
            kind,
            result.filter((row) => row[0] === kind).length
          ])
        ),
        bytes: Buffer.byteLength(text + '\n'),
        gzipBytes: gzipSync(text).length,
        sha256: createHash('sha256')
          .update(text + '\n')
          .digest('hex'),
        pagesRequested: { mods: pages, modpacks: packPages },
        failures
      },
      null,
      2
    ) + '\n'
  )
  console.log(
    JSON.stringify({ entries: result.length, bytes: Buffer.byteLength(text), gzip: gzipSync(text).length })
  )
}
const robots = await page('https://www.mcmod.cn/robots.txt')
for (const prefix of ['/modlist.html', '/modpack.html'])
  if (robots.split(/\r?\n/).some((line) => line.trim() === 'Disallow: ' + prefix))
    throw new Error('Source disallows ' + prefix)
try {
  for (const [kind, endpoint, count] of [
    ['mod', 'modlist.html', pages],
    ['modpack', 'modpack.html', packPages]
  ]) {
    for (let index = 1; index <= count; index++) {
      const url = `https://www.mcmod.cn/${endpoint}?page=${index}`
      let html
      try {
        html = await page(url)
      } catch (error) {
        failures.push({ url, error: error.message })
        if (/limited|verification|403/.test(error.message)) throw error
        continue
      }
      const names = [
        ...html.matchAll(
          /<p class="name">\s*<a[^>]*href="(?:https?:)?(?:\/\/www\.mcmod\.cn)?\/(?:class|modpack)\/(\d+)\.html"[^>]*>([\s\S]*?)<\/a>\s*<\/p>\s*<p class="ename">\s*<a[^>]*>([\s\S]*?)<\/a>/g
        )
      ]
      if (!names.length && index === 1) {
        failures.push({ url, error: 'No list names found' })
        break
      }
      for (const [, id, name, english] of names) {
        const full = clean(name),
          chinese = full.replace(/^\[[^\]]+\]\s*/, ''),
          original = clean(english),
          abbreviation = /^\[([^\]]+)\]/.exec(full)?.[1] ?? ''
        if (!/[\u3400-\u9fff]/.test(chinese) || !chinese || chinese.length > 150 || original.length > 200)
          continue
        rows.set(kind + ':' + id, [kind, Number(id), chinese, original, abbreviation])
      }
      if (index % 10 === 0) {
        console.log(`${kind} page ${index}`)
        await save()
      }
      const last = Math.max(1, ...[...html.matchAll(/data-page="(\d+)"/g)].map((match) => Number(match[1])))
      if (index >= last) break
    }
  }
} finally {
  await save()
}
