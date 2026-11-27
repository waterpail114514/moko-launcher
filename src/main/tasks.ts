import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { Job } from '../shared/types'
import { Store } from './storage'
export interface TaskContext {
  signal: AbortSignal
  report(detail: string, progress?: number, total?: number): void
  claimInstance?(id: string): Promise<void>
}
export class Tasks {
  readonly controllers = new Map<string, AbortController>()
  private readonly locks = new Set<string>()
  private pending = new Set<Promise<unknown>>()
  constructor(
    private store: Store,
    private changed: () => void,
    private log: (text: string, level?: 'info' | 'error' | 'warn', instanceId?: string) => void
  ) {}
  handlers = new Map<string, (input: Record<string, unknown>, context: TaskContext) => Promise<void>>()
  private scope(id: string): string {
    const item = this.store.state.instances.find((item) => item.id === id)
    return item?.local ? 'local:' + path.resolve(this.store.game(id)).toLowerCase() : id
  }
  async start(
    kind: string,
    title: string,
    input: Record<string, unknown>,
    instanceId?: string
  ): Promise<string> {
    const handler = this.handlers.get(kind)
    if (!handler) throw new Error('操作类型无效')
    const scope = instanceId ? this.scope(instanceId) : undefined
    if (scope && this.locks.has(scope)) throw new Error('这个游戏目录有任务正在执行，请先完成或取消')
    const id = randomUUID(),
      controller = new AbortController()
    if (scope) this.locks.add(scope)
    const claimed = new Set(scope ? [scope] : [])
    this.controllers.set(id, controller)
    const job: Job = {
      id,
      title,
      kind,
      input,
      instanceId,
      status: 'running',
      detail: '正在准备',
      progress: 0,
      total: 0,
      createdAt: Date.now()
    }
    try {
      await this.store.update((s) => s.jobs.push(job))
    } catch (e) {
      this.controllers.delete(id)
      if (scope) this.locks.delete(scope)
      throw e
    }
    let lastReport = 0,
      latest: Partial<Job> = {},
      timer: NodeJS.Timeout | undefined
    const flush = async () => {
      clearTimeout(timer)
      timer = undefined
      await this.store.update((s) => {
        const target = s.jobs.find((x) => x.id === id)
        if (target?.status === 'running') Object.assign(target, latest)
      })
    }
    const report = (detail: string, progress = 0, total = 0) => {
      latest = {
        detail,
        progress: Math.max(0, Number.isFinite(progress) ? progress : 0),
        total: Math.max(0, Number.isFinite(total) ? total : 0)
      }
      if (Date.now() - lastReport > 500) {
        lastReport = Date.now()
        void flush().catch((e) => this.log(String(e), 'error'))
      } else if (!timer)
        timer = setTimeout(() => void flush().catch((e) => this.log(String(e), 'error')), 500)
    }
    const operation = (async () => {
      try {
        await handler(input, {
          signal: controller.signal,
          report,
          claimInstance: async (target) => {
            this.store.instance(target)
            const scope = this.scope(target)
            if (claimed.has(scope)) return
            if (this.locks.has(scope)) throw new Error('这个游戏目录有任务正在执行')
            this.locks.add(scope)
            claimed.add(scope)
            if (!instanceId)
              await this.store.update((s) => {
                s.jobs.find((j) => j.id === id)!.instanceId = target
              })
          }
        })
        controller.signal.throwIfAborted()
        await this.store.update((s) =>
          Object.assign(s.jobs.find((x) => x.id === id)!, {
            ...latest,
            status: 'success',
            detail: '已完成',
            finishedAt: Date.now()
          })
        )
        this.log(`${title}：已完成`, 'info', instanceId)
      } catch (e) {
        const cancelled = controller.signal.aborted
        const error = e instanceof Error ? e.message : String(e)
        await this.store.update((s) =>
          Object.assign(s.jobs.find((x) => x.id === id)!, {
            status: cancelled ? 'cancelled' : 'failed',
            error: cancelled ? undefined : error,
            detail: cancelled ? '已取消，已校验的下载可在重试时复用' : error,
            finishedAt: Date.now()
          })
        )
        this.log(`${title}：${cancelled ? '已取消' : error}`, cancelled ? 'warn' : 'error', instanceId)
      } finally {
        clearTimeout(timer)
        this.controllers.delete(id)
        for (const target of claimed) this.locks.delete(target)
        this.changed()
      }
    })()
    this.pending.add(operation)
    void operation.finally(() => this.pending.delete(operation)).catch(() => {})
    return id
  }
  busy(id: string): boolean {
    return this.locks.has(this.scope(id))
  }
  async exclusive<T>(id: string, operation: () => Promise<T>): Promise<T> {
    const scope = this.scope(id)
    if (this.locks.has(scope)) throw new Error('游戏目录有任务正在执行')
    this.locks.add(scope)
    try {
      return await operation()
    } finally {
      this.locks.delete(scope)
    }
  }
  async cancel(id: string): Promise<void> {
    const controller = this.controllers.get(id)
    if (!controller) throw new Error('任务已结束')
    controller.abort()
  }
  async retry(id: string): Promise<string> {
    const j = this.store.state.jobs.find((x) => x.id === id)
    if (!j || !['failed', 'cancelled'].includes(j.status)) throw new Error('此任务无需重试')
    return this.start(j.kind, j.title, j.input, j.kind === 'multiplayerInstall' ? undefined : j.instanceId)
  }
  async shutdown(): Promise<void> {
    for (const c of this.controllers.values()) c.abort()
    await Promise.allSettled([...this.pending])
  }
}
