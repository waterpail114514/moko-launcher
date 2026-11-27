import type { DeviceLogin } from '../shared/types'

export function verificationUrl(value: string): string {
  const url = new URL(value)
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    !['microsoft.com', 'www.microsoft.com', 'login.microsoftonline.com', 'login.live.com'].includes(
      url.hostname
    )
  )
    throw new Error('微软验证页面地址无效，请重新登录')
  return url.href
}

export async function presentDeviceLogin(
  login: DeviceLogin,
  native: {
    copy: (text: string) => void | Promise<void>
    open: (url: string) => Promise<unknown>
  }
): Promise<DeviceLogin> {
  const result = { ...login, copied: false, browserOpened: false },
    errors: string[] = []
  try {
    await native.copy(login.code)
    result.copied = true
  } catch {
    errors.push('自动复制失败，请点击验证码重试')
  }
  try {
    await native.open(verificationUrl(login.url))
    result.browserOpened = true
  } catch {
    errors.push('浏览器未打开，请点击下方按钮重试')
  }
  return { ...result, presentationError: errors.join('；') || undefined }
}
