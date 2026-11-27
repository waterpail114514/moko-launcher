import packageInfo from '../../package.json'
import { createServer, type Server } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { LauncherService } from './service'
const fields: Record<string, unknown> = {
  id: { type: 'string' },
  uuid: { type: 'string', pattern: '^[a-f0-9]{32}$' },
  skinPath: { type: 'string' },
  model: { type: 'string', enum: ['classic', 'slim'] },
  resetSkin: { type: 'boolean' },
  name: { type: 'string' },
  game: { type: 'string' },
  loader: { type: 'string', enum: ['vanilla', 'fabric', 'forge', 'neoforge', 'quilt'] },
  loaderVersion: { type: 'string' },
  install: { type: 'boolean' },
  allowJava: { type: 'boolean' },
  confirmed: { type: 'boolean' },
  path: { type: 'string' },
  slot: { type: 'string', enum: ['cover', 'icon'] },
  reset: { type: 'boolean' },
  version: { type: 'string' },
  kind: { type: 'string', enum: ['mods', 'resourcepacks', 'shaderpacks'] },
  project: { type: 'string' },
  query: { type: 'string' },
  category: { type: 'string', enum: ['MOD', 'MODPACK'] },
  scope: { type: 'string', enum: ['mine', 'verified'] },
  cursor: { type: 'string', maxLength: 4096 },
  workId: { type: 'string' },
  versionId: { type: 'string' },
  requestId: { type: 'string' },
  names: { type: 'array', items: { type: 'string' }, maxItems: 1000 },
  action: { type: 'string', enum: ['enable', 'disable', 'remove'] },
  type: { type: 'string' },
  major: { type: 'integer' },
  dryRun: { type: 'boolean' },
  memoryMode: { type: 'string', enum: ['inherit', 'auto', 'manual'] },
  memory: { type: 'integer', minimum: 512, maximum: 65536 },
  refresh: { type: 'boolean' },
  key: { type: 'string' },
  url: { type: 'string' },
  card: { type: 'object' },
  invite: { type: 'string' },
  revision: { type: 'integer' },
  serverId: { type: 'string' },
  claimId: { type: 'string' },
  ticket: { type: 'string' },
  role: { type: 'string', enum: ['admin', 'owner'] },
  accountId: { type: 'string' },
  claim: { type: 'object' },
  node: { type: 'string' },
  releaseId: { type: 'string' },
  releaseUrl: { type: 'string' },
  releaseKey: { type: 'string' },
  room: { type: 'boolean' },
  base: { type: 'string' },
  full: { type: 'boolean' },
  temporary: { type: 'boolean' },
  selected: { type: 'array', items: { type: 'string' } },
  files: { type: 'array', items: { type: 'object' } },
  clientPack: { type: 'object' },
  favorite: { type: 'boolean' },
  visible: { type: 'boolean' },
  rooms: { type: 'boolean' },
  artifact: { type: 'string' },
  newInstance: { type: 'boolean' },
  target: { type: 'string' },
  sort: { type: 'string', enum: ['relevance', 'downloads', 'follows', 'newest', 'updated'] },
  categories: { type: 'array', items: { type: 'string' }, maxItems: 12 }
}
const definitions: [string, string, string[]][] = [
  ['app.update.status', '查询启动器自身更新的版本、进度和错误', []],
  ['app.update.check', '从雨云签名发行目录检查当前版本线的启动器更新', []],
  ['app.update.download', '下载并校验已发现的启动器更新，安装由用户在界面确认', []],
  ['state', '读取本地实例、账号摘要、下载任务、已检测的 Java 和进程状态。如需检测 Java，请调用 moko_java_scan', []],
  ['modmind.refresh', '刷新 ModMind 登录状态，仅返回公开账号摘要', []],
  ['modmind.login', '在系统浏览器打开 ModMind 设备登录；由用户确认授权', []],
  ['modmind.community.state', '查询作品库协议状态', []],
  ['modmind.community.terms', '读取完整社区作品协议', []],
  ['modmind.community.acceptTerms', '用户明确同意所展示版本的作品协议后提交', ['version']],
  ['modmind.works.list', '读取当前账号发布的作品，支持类型、搜索和分页', []],
  ['modmind.works.detail', '读取 ModMind 作品介绍、封面与版本记录', ['workId']],
  [
    'modmind.works.prepare',
    '主动下载并校验作品，读取 Java 成品；requestId 为随机 UUID，支持取消',
    ['workId', 'versionId', 'requestId']
  ],
  ['modmind.works.cancel', '取消指定作品成品读取', ['requestId']],
  ['modmind.works.file', '生成不含临时下载链接的服务器清单文件引用', ['workId', 'versionId']],
  [
    'modmind.works.install',
    '安装选定作品成品；模组指定 id，或 newInstance=true 按 game/loader 和成品要求新建；整合包独立安装',
    ['workId', 'versionId']
  ],
  ['modmind.logout', '退出本机 ModMind 登录并取消公开房间', []],
  ['account.pcl.inspect', '读取 PCL 当前正版账号摘要和有效期；不返回凭据', []],
  [
    'account.pcl.sync',
    '验证并同步用户选定的 PCL 当前正版账号；uuid 来自 inspect，凭据系统加密保存',
    ['uuid']
  ],
  ['account.pcl.cancel', '取消正在进行的 PCL 账号验证', []],
  ['account.patch', '编辑离线用户名和本地 PNG 皮肤，保留原 UUID；支持 classic/slim 模型和 resetSkin', ['id']],
  ['account.skin.refresh', '获取正版账号公开皮肤并缓存，不修改正版档案', ['id']],
  ['creation.list', '只读识别本机 ModMind 作品及已校验的构建或导出成品，按需扫描', []],
  ['creation.install', '将选定成品安装到隔离实例；整合包安装会下载所需游戏与资源', ['id', 'artifact']],
  ['versions', '查询 Minecraft 版本目录；按需联网，支持已缓存目录', []],
  ['loaders', '查询指定游戏的加载器版本', ['game', 'loader']],
  ['instance.create', '创建隔离实例；install 为 true 时下载游戏及资源', ['name', 'game']],
  [
    'instance.patch',
    '更新实例设置；memoryMode 为 inherit/auto/manual，memory 单位 MB，仅提交 memory 时切换手动',
    ['id']
  ],
  ['instance.install', '安装或修复指定实例，主动下载所需资源', ['id']],
  ['instance.clone', '复制实例到新的独立目录', ['id']],
  ['instance.remove', '将 Moko 实例或本地接入记录移到回收站，保留原位游戏', ['id']],
  ['instance.trash', '列出回收站实例', []],
  ['instance.restore', '从回收站恢复实例或本地接入记录', ['id']],
  ['instance.purge', '永久删除回收站中的 Moko 数据；原位游戏保留，需要 confirmed=true', ['id', 'confirmed']],
  ['instance.emptyTrash', '清空 Moko 实例回收站；原位游戏保留，需要 confirmed=true', ['confirmed']],
  ['instance.backup', '备份实例存档与内容', ['id']],
  ['instance.backups', '列出指定实例的备份', ['id']],
  [
    'instance.restoreBackup',
    '恢复指定备份；需要 confirmed=true，先创建安全备份',
    ['id', 'name', 'confirmed']
  ],
  ['instance.inspect', '检查用户指定的本地 .minecraft 目录', ['path']],
  ['instance.discover', '按需发现本机已有游戏目录，读取目录记录并验证可用版本', []],
  ['instance.artwork', '设置实例封面或图标；path 为本地 PNG/JPG/WebP，reset=true 恢复默认', ['id', 'slot']],
  ['instance.import', '接入已存在的本地版本，直接在原目录管理模组、配置与存档', ['path', 'version']],
  ['game.launch', '启动指定实例；dryRun=true 仅验证参数，不返回凭据', ['id']],
  [
    'game.memory',
    '按当前物理内存和启用模组预估游戏最大堆；可传 memoryMode/memory 预览，不写入设置、不联网',
    ['id']
  ],
  ['game.stop', '关闭 Moko 启动的指定游戏进程', ['id']],
  ['servers.mine', '查询当前 ModMind 账号拥有或管理的服务器', []],
  ['server.claim', '为指定服务器生成绑定当前 ModMind 账号的认领校验', ['card']],
  ['server.verify', '从服务器公网入口读取状态并校验认领标识', ['claimId']],
  ['server.claim.helper', '将当前认领校验保存为 Paper/Spigot 插件 JAR', ['claim', 'path']],
  ['server.publish', '发布已认领的服务器卡片和可选安装清单；需要当前 revision', ['card', 'revision']],
  ['server.unpublish', '取消公开服务器展示，保留认领记录', ['serverId', 'revision']],
  ['server.invite', '服主邀请管理员或生成转让邀请，有效期 24 小时', ['serverId', 'role']],
  ['server.accept', '用当前 ModMind 账号接受服务器管理或转让邀请', ['ticket']],
  ['server.revoke', '服主移除管理员，使用当前 revision', ['serverId', 'accountId', 'revision']],
  ['server.save', '保存服务器卡片，或从用户指定的 HTTPS 链接导入', []],
  ['server.refresh', '刷新已保存的服务器卡片', ['key']],
  ['directory.list', '读取公开服务器目录，或以 rooms=true 读取在线好友房间', []],
  ['server.favorite', '切换服务器收藏状态', ['key', 'favorite']],
  ['server.remove', '移除已保存的服务器卡片', ['key']],
  ['server.export', '将服务器卡片保存到指定 JSON 文件', ['key', 'path']],
  ['multiplayer.preview', '查看服务器或当前好友房间的安装清单', []],
  [
    'multiplayer.publish',
    '从指定实例勾选内容，在线发布联机安装清单并返回 HTTPS 链接',
    ['id', 'releaseId', 'files']
  ],
  ['multiplayer.export', '从指定实例和文件列表导出联机安装清单', ['id', 'releaseId', 'files', 'path']],
  ['multiplayer.play', '使用指定实例进服，或按已预览的清单准备实例后进服', []],
  ['friend.host', '为选定实例创建好友房间，等待游戏内开放局域网', ['id']],
  ['friend.join', '使用房间码或邀请链接连接好友房间', ['invite']],
  ['friend.public', '设置当前房主房间是否公开；公开时提供房间名称', ['visible']],
  ['friend.leave', '离开当前好友房间', []],
  ['content.list', '查询实例的模组、资源包或光影文件', ['id', 'kind']],
  ['content.toggle', '启用或禁用实例中的指定内容', ['id', 'kind', 'name']],
  ['content.batch', '批量启用、禁用或移入回收目录；整批预检，失败恢复', ['id', 'kind', 'names', 'action']],
  ['content.updates', '查询已管理内容的兼容更新', ['id']],
  ['resources.search', '搜索 Modrinth 作品目录', ['type']],
  ['resources.versions', '查询指定作品的版本', ['project']],
  ['resources.project', '查询资源名称、简介和图标', ['project']],
  ['resources.plan', '预览指定版本的完整必需前置树、可选依赖、兼容性与本地文件状态', ['project', 'version']],
  [
    'resources.newPlan',
    '预览资源新建游戏的版本、加载器和必需前置，光影包含 Iris 环境',
    ['project', 'version']
  ],
  [
    'resources.install',
    '下载资源与前置；指定 id 安装到已有游戏，或 newInstance=true 自动匹配新建（需 version）',
    ['kind', 'project']
  ],
  ['pack.inspect', '检查本地整合包的格式、游戏和加载器', ['path']],
  ['pack.import', '主动下载依赖并安装本地整合包为独立实例', ['path']],
  ['task.cancel', '取消正在运行的下载任务', ['id']],
  ['task.retry', '重试失败或已取消的任务', ['id']],
  ['java.scan', '检测本机 Java', []],
  ['java.install', '下载并验证指定 Java 运行时', ['major']]
]
export class McpServer {
  private server?: Server
  private token = ''
  constructor(private service: LauncherService) {}
  async start(port: number): Promise<void> {
    if (this.server) return
    const file = path.join(this.service.root, 'mcp-token')
    this.token = await fs
      .readFile(file, 'utf8')
      .then((x) => x.trim())
      .catch(() => randomBytes(32).toString('hex'))
    await fs.writeFile(file, this.token, { mode: 0o600 })
    const server = createServer(async (req, res) => {
      const send = (status: number, value: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(value))
      }
      const token = Buffer.from((req.headers.authorization ?? '').replace(/^Bearer /, '')),
        expected = Buffer.from(this.token)
      if (token.length !== expected.length || !timingSafeEqual(token, expected)) {
        send(401, { error: '需要本机 MCP 访问令牌' })
        return
      }
      if (req.url !== '/mcp' || req.method !== 'POST') {
        send(405, { error: '使用 POST /mcp' })
        return
      }
      if (req.headers.origin && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.origin)) {
        send(403, { error: '来源无效' })
        return
      }
      try {
        const chunks: Buffer[] = []
        let size = 0
        for await (const chunk of req) {
          size += chunk.length
          if (size > 1024 ** 2) {
            send(413, { error: '请求过大' })
            return
          }
          chunks.push(chunk)
        }
        const call = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if (call.id === undefined) {
          res.writeHead(202)
          res.end()
          return
        }
        let result: unknown
        if (call.method === 'initialize')
          result = {
            protocolVersion: '2025-03-26',
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'moko-launcher', version: packageInfo.version }
          }
        else if (call.method === 'ping') result = {}
        else if (call.method === 'tools/list')
          result = {
            tools: definitions.map(([command, description, required]) => ({
              name: 'moko_' + command.replaceAll('.', '_'),
              description,
              inputSchema: { type: 'object', properties: fields, required, additionalProperties: true },
              annotations: {
                readOnlyHint: [
                  'state',
                  'modmind.community.state',
                  'modmind.community.terms',
                  'modmind.works.list',
                  'modmind.works.detail',
                  'account.pcl.inspect',
                  'versions',
                  'resources.newPlan',
                  'loaders',
                  'instance.backups',
                  'instance.trash',
                  'content.list',
                  'instance.inspect',
                  'instance.discover',
                  'pack.inspect',
                  'multiplayer.preview',
                  'directory.list',
                  'java.scan'
                ].includes(command)
              }
            }))
          }
        else if (call.method === 'tools/call') {
          const definition = definitions.find(
            ([command]) => 'moko_' + command.replaceAll('.', '_') === call.params?.name
          )
          if (!definition) throw new Error('工具不存在')
          try {
            const value = await this.service.invoke(definition[0], call.params.arguments ?? {})
            const output = { status: 'ok', result: value ?? null }
            result = { content: [{ type: 'text', text: JSON.stringify(output) }], structuredContent: output }
          } catch (e) {
            result = {
              isError: true,
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    status: 'error',
                    message: e instanceof Error ? e.message : String(e)
                  })
                }
              ]
            }
          }
        } else {
          send(200, { jsonrpc: '2.0', id: call.id, error: { code: -32601, message: '未知方法' } })
          return
        }
        send(200, { jsonrpc: '2.0', id: call.id, result })
      } catch (e) {
        send(400, {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: e instanceof Error ? e.message : String(e) }
        })
      }
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, '127.0.0.1', () => resolve())
    })
    this.server = server
  }
  config(port: number): unknown {
    return {
      mcpServers: {
        moko: { url: `http://127.0.0.1:${port}/mcp`, headers: { Authorization: `Bearer ${this.token}` } }
      }
    }
  }
  async close(): Promise<void> {
    const server = this.server
    this.server = undefined
    if (server)
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      })
  }
}
