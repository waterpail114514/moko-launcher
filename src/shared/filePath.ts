export function validateRelativePath(relative: string): void {
  if (
    !relative ||
    relative.includes('\\') ||
    relative.includes(':') ||
    relative.includes('\0') ||
    relative.startsWith('/') ||
    relative
      .split('/')
      .some(
        (p) =>
          !p || p === '.' || p === '..' || /[. ]$/.test(p) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p)
      )
  )
    throw new Error('文件路径格式无效')
}
