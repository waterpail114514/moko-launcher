// Explicit recovery of one existing, user-selected installation. No new instance is created.
import { _electron as electron } from 'playwright'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../', import.meta.url)),
  id = process.argv[2]
if (!id || !/^[a-f0-9-]{36}$/.test(id)) throw new Error('Pass the existing instance ID to recover')
const evidence = path.join(root, 'docs/verification/pack-recovery'),
  data = path.join(process.env.APPDATA, 'Moko Launcher/data')
await mkdir(evidence, { recursive: true })
const original = JSON.parse(await readFile(path.join(data, 'state.json'), 'utf8'))
if (!original.instances.some((i) => i.id === id)) throw new Error('Existing instance not found')
const backup = path.join(root, '.local', 'pack-recovery-' + Date.now())
await mkdir(backup, { recursive: true })
await writeFile(path.join(backup, 'state-before.json'), JSON.stringify(original, null, 2))
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
delete env.MOKO_DATA_ROOT
const application = await electron.launch({
  executablePath: path.join(root, 'release/win-unpacked/Moko Launcher.exe'),
  args: [],
  cwd: root,
  env,
  timeout: 45000
})
let page, task
try {
  page = await application.firstWindow()
  const call = (command, input) =>
    page.evaluate(({ command, input }) => window.moko.invoke(command, input), { command, input })
  await page.waitForFunction(() => Boolean(window.moko))
  const state = await call('state'),
    item = state.instances.find((i) => i.id === id)
  if (
    state.root !== data ||
    !item ||
    item.pack?.complete !== false ||
    state.jobs.some((j) => j.status === 'running') ||
    Object.keys(state.running).length
  )
    throw new Error('Recovery precondition failed')
  await page
    .getByRole('button')
    .filter({ has: page.getByRole('heading', { name: item.name, exact: true }) })
    .first()
    .click()
  await page.getByText('整合包安装尚未完成', { exact: false }).waitFor()
  await page.getByRole('button', { name: '安装 / 重试', exact: true }).click()
  let current = await call('state')
  task = [...current.jobs]
    .reverse()
    .find((j) => j.instanceId === id && j.kind === item.pack.kind && j.status === 'running')
  if (!task) throw new Error('Pack continuation task was not created')
  await page.getByRole('button', { name: '下载任务', exact: true }).click()
  await page.screenshot({ path: path.join(evidence, 'resuming-pack.png') })
  const end = Date.now() + 10 * 60 * 1000
  let previous = '',
    completed = false
  while (Date.now() < end) {
    current = await call('state')
    const job = current.jobs.find((j) => j.id === task.id)
    if (!job) throw new Error('Recovery task missing')
    if (job.detail !== previous) {
      previous = job.detail
      process.stdout.write(
        JSON.stringify({ status: job.status, detail: job.detail, progress: job.progress, total: job.total }) +
          '\n'
      )
    }
    if (job.status === 'failed' || job.status === 'cancelled') throw new Error(job.error ?? job.detail)
    if (job.status === 'success') {
      const files = await call('content.list', { id, kind: 'mods' }),
        instance = current.instances.find((i) => i.id === id)
      if (!files.length || instance.status !== 'ready' || instance.pack?.complete !== true)
        throw new Error('Pack completed without mods or ready marker')
      await page.getByRole('button', { name: '我的游戏', exact: true }).click()
      await page
        .getByRole('button')
        .filter({ has: page.getByRole('heading', { name: item.name, exact: true }) })
        .first()
        .click()
      await page.getByRole('button', { name: '模组', exact: true }).click()
      await page.getByText(`${files.length} 个模组`, { exact: true }).waitFor()
      await page.screenshot({ path: path.join(evidence, 'installed-mods.png') })
      const result = {
        status: 'passed',
        instance: {
          id,
          name: instance.name,
          minecraft: instance.minecraft,
          loader: instance.loader,
          loaderVersion: instance.loaderVersion
        },
        job: { id: job.id, kind: job.kind, status: job.status },
        mods: files.length,
        stateBackup: backup
      }
      await writeFile(path.join(evidence, 'result.json'), JSON.stringify(result, null, 2))
      process.stdout.write(JSON.stringify(result, null, 2) + '\n')
      completed = true
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 2000))
  }
  if (!completed) throw new Error('Recovery is still running after ten minutes')
} catch (error) {
  await page?.screenshot({ path: path.join(evidence, 'failure.png') }).catch(() => {})
  await writeFile(
    path.join(evidence, 'failure.json'),
    JSON.stringify({ error: error.stack, task: task?.id, stateBackup: backup }, null, 2)
  )
  throw error
} finally {
  if (page && task) {
    const state = await page.evaluate(() => window.moko.invoke('state')).catch(() => null)
    if (state?.jobs.find((j) => j.id === task.id)?.status === 'running')
      await page.evaluate((id) => window.moko.invoke('task.cancel', { id }), task.id).catch(() => {})
  }
  await application.close().catch(() => {})
}
