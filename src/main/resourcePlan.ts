import type {
  ContentKind,
  ResourceHit,
  ResourceVersion,
  ResourcePlan,
  ResourcePlanNode
} from '../shared/types'

export const resourceKind = (type: string): ContentKind =>
  type === 'resourcepack' ? 'resourcepacks' : type === 'shader' ? 'shaderpacks' : 'mods'

export const resourceFile = (version: ResourceVersion) =>
  version.files.find((file) => file.primary) ?? version.files[0]

/** The preview and installer resolve the same version-specific graph, before any content is changed. */
export async function resolveResourcePlan(
  project: string,
  exact: string | undefined,
  runtime: { minecraft: string; loader: string },
  source: {
    project: (id: string) => Promise<ResourceHit>
    version: (id: string) => Promise<ResourceVersion>
    versions: (project: string) => Promise<ResourceVersion[]>
    inspect: (node: ResourcePlanNode) => Promise<string | undefined>
    check: () => void
  }
): Promise<ResourcePlan> {
  const nodes = new Map<string, ResourcePlanNode>()
  const ordered: ResourcePlanNode[] = []
  const issues: string[] = []
  const constraints = new Map<string, string>(exact ? [[project, exact]] : [])
  const retryWithPin = Symbol('resolve pinned dependency')
  let edgeCount = 0
  const compatible = (version: ResourceVersion, kind: ContentKind) =>
    version.game_versions.includes(runtime.minecraft) &&
    (kind !== 'mods' || (runtime.loader !== 'vanilla' && version.loaders.includes(runtime.loader)))
  const visit = async (id: string, pinned?: string): Promise<ResourcePlanNode> => {
    source.check()
    const constraint = constraints.get(id)
    if (pinned && constraint && pinned !== constraint)
      throw new Error(`${id} 的前置版本冲突：${constraint} / ${pinned}`)
    if (pinned) constraints.set(id, pinned)
    const chosen = constraints.get(id)
    const prior = nodes.get(id)
    if (prior) {
      if (chosen && chosen !== prior.version.id) throw retryWithPin
      return prior
    }
    if (nodes.size >= 50) throw new Error('资源依赖超过 50 项，请检查依赖关系')
    const info = await source.project(id)
    const kind = resourceKind(info.project_type)
    if (!['mod', 'resourcepack', 'shader'].includes(info.project_type))
      throw new Error('此资源类型需要独立安装')
    const version = chosen
      ? await source.version(chosen)
      : (await source.versions(id)).find((item) => compatible(item, kind))
    if (!version || version.project_id !== id)
      throw new Error(
        `${info.localizedTitle ?? info.title} 没有找到 Minecraft ${runtime.minecraft} / ${runtime.loader} 对应版本`
      )
    if (!compatible(version, kind))
      throw new Error(
        `${info.localizedTitle ?? info.title} ${version.version_number} 与 Minecraft ${runtime.minecraft} / ${runtime.loader} 不兼容`
      )
    const file = resourceFile(version)
    if (
      !file ||
      !file.filename ||
      /[\\/:\x00-\x1f]/.test(file.filename) ||
      ['.', '..'].includes(file.filename)
    )
      throw new Error('资源文件名无效')
    if (!file.hashes.sha512 && !file.hashes.sha1) throw new Error(`${file.filename} 缺少文件校验值`)
    const node: ResourcePlanNode = { project: info, version, kind, status: 'download', dependencies: [] }
    nodes.set(id, node)
    const issue = await source.inspect(node)
    if (issue) issues.push(issue)
    for (const dep of version.dependencies) {
      source.check()
      if (++edgeCount > 500) throw new Error('前置关系超过 500 项，请检查依赖关系')
      const edge = {
        type: dep.dependency_type,
        versionId: dep.version_id
      } as ResourcePlanNode['dependencies'][number]
      node.dependencies.push(edge)
      try {
        const pinnedVersion = dep.version_id ? await source.version(dep.version_id) : undefined
        const depId = dep.project_id || pinnedVersion?.project_id
        if (!depId) throw new Error(`前置 ${dep.file_name ?? '未命名文件'} 缺少下载信息`)
        if (pinnedVersion && pinnedVersion.project_id !== depId) throw new Error('前置项目与指定版本不一致')
        edge.project = await source.project(depId)
        if (dep.dependency_type === 'required') {
          const child = await visit(depId, dep.version_id)
          edge.node = child.project.project_id
        }
      } catch (error) {
        source.check()
        if (error === retryWithPin) throw error
        edge.issue = (error as Error).message
        if (dep.dependency_type === 'required') issues.push(edge.issue)
      }
    }
    ordered.push(node)
    return node
  }
  for (let attempt = 0; ; attempt++) {
    nodes.clear()
    ordered.length = 0
    issues.length = 0
    edgeCount = 0
    try {
      await visit(project, exact)
      break
    } catch (error) {
      if (error !== retryWithPin) throw error
      if (attempt >= 49) throw new Error('前置版本约束未能收敛，请选择其他发布版本')
    }
  }
  // Different projects must never overwrite the same destination in one transaction.
  const destinations = new Set<string>()
  for (const node of ordered) {
    const dest = `${node.kind}/${resourceFile(node.version)!.filename}`.toLowerCase()
    if (destinations.has(dest)) issues.push(`${dest} 被多个资源使用，请先处理文件冲突`)
    destinations.add(dest)
  }
  const downloads = ordered.filter((node) => node.status !== 'installed')
  return {
    root: project,
    nodes: ordered,
    issues: [...new Set(issues)],
    stale: false,
    downloadCount: downloads.length,
    totalSize: downloads.reduce((sum, node) => sum + resourceFile(node.version)!.size, 0)
  }
}
