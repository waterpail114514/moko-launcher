import { afterEach, expect, it, vi } from 'vitest'
vi.mock('../src/main/network', () => ({ jsonRequest: vi.fn() }))
import { jsonRequest } from '../src/main/network'
import { curseforgeFile, curseforgeDownloadSources } from '../src/main/curseforge'
const request = vi.mocked(jsonRequest)
afterEach(() => vi.resetAllMocks())

it('CurseForge 元数据失败后回退镜像，密钥只发给官方', async () => {
  request.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data: { id: 20, modId: 10 } })
  expect(await curseforgeFile(10, 20, true, new AbortController().signal, 'fixture-key')).toEqual({
    id: 20,
    modId: 10
  })
  expect(request.mock.calls[0][1]?.headers).toEqual({ 'x-api-key': 'fixture-key' })
  expect(request.mock.calls[1][1]?.headers).toEqual({})
  expect(request.mock.calls[1][0]).toBe('https://mod.mcimirror.top/curseforge/v1/mods/10/files/20')
})

it('镜像返回不匹配文件时改用官方；取消立即停止回退', async () => {
  request
    .mockResolvedValueOnce({ data: { id: 99, modId: 10 } })
    .mockResolvedValueOnce({ data: { id: 20, modId: 10 } })
  expect((await curseforgeFile(10, 20, false, new AbortController().signal, 'fixture-key')).id).toBe(20)
  request.mockReset()
  const cancel = new AbortController()
  request.mockImplementationOnce(async () => {
    cancel.abort()
    throw new Error('cancelled')
  })
  await expect(curseforgeFile(10, 20, true, cancel.signal, 'fixture-key')).rejects.toThrow()
  expect(request).toHaveBeenCalledTimes(1)
})

it('文件源按偏好排序，镜像去掉签名参数与凭据，外部主机不携带密钥', () => {
  const sources = curseforgeDownloadSources(
    'https://edge.forgecdn.net/files/30/40/test.jar?token=private',
    false,
    'fixture-key'
  )
  expect(sources.map((s) => s.id)).toEqual(['mcim', 'curseforge'])
  expect(sources[0]).toMatchObject({ url: 'https://mod.mcimirror.top/files/30/40/test.jar' })
  expect(sources[0].headers).toBeUndefined()
  expect(sources[1].headers).toEqual({ 'x-api-key': 'fixture-key' })
  expect(
    curseforgeDownloadSources('https://example.com/test.jar', true, 'fixture-key')[0].headers
  ).toBeUndefined()
  expect(() => curseforgeDownloadSources('http://edge.forgecdn.net/test.jar', true)).toThrow()
})
