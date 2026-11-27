import { expect, it, vi } from 'vitest'
import { Content } from '../src/main/content'
import { CatalogCache } from '../src/main/network'
import { Store } from '../src/main/storage'

it('keeps full Markdown and cache state in shared resource project metadata', async () => {
  const cache = new CatalogCache('.local/resource-description-test')
  const body = '## 安装\n\n- 安装 **Forge**\n\n| 按键 | 功能 |\n| --- | --- |\n| `P` | 属性面板 |'
  const get = vi.spyOn(cache, 'get').mockResolvedValue({
    data: {
      id: 'markdown-resource',
      slug: 'markdown-resource',
      title: 'Markdown resource',
      description: 'Brief summary',
      body,
      project_type: 'mod',
      downloads: 1,
      author: 'Moko'
    },
    cached: true,
    stale: true
  })
  try {
    const content = new Content(new Store('.local/resource-description-test'), cache, () => '')
    const result = await content.project('markdown-resource')
    expect(result).toMatchObject({
      data: { project_id: 'markdown-resource', description: 'Brief summary', body },
      cached: true,
      stale: true
    })
  } finally {
    get.mockRestore()
  }
})
