import {
  createCipheriv,
  createDecipheriv,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes
} from 'node:crypto'

export const directoryMaxBytes = 2 * 1024 * 1024
export const inboxPrefix = 'moko/inbox/'
export const roomIndexKey = 'moko/rooms/index.json'
export const requestIdPattern = /^[a-f0-9]{64}$/
export interface DirectoryRequest {
  schemaVersion: 1
  id: string
  createdAt: number
  action: string
  sessionCookie: string
  modmindToken?: string
  accountId: string
  input: Record<string, unknown>
}
export interface DirectoryEnvelope {
  schemaVersion: 1
  key: string
  iv: string
  tag: string
  data: string
}
export interface DirectoryReceipt {
  schemaVersion: 1
  id: string
  ok: boolean
  data?: unknown
  error?: string
}
export interface BucketDirectoryConfig {
  schemaVersion: 1
  mode: 'bucket'
  publicKey: string
  updatedAt: number
  expiresAt: number
  upload: { url: string; fields: Record<string, string>; maxBytes: number }
}

export function encryptDirectoryRequest(publicKey: string, request: DirectoryRequest): DirectoryEnvelope {
  const remote = createPublicKey({ key: Buffer.from(publicKey, 'base64url'), format: 'der', type: 'spki' })
  if (remote.asymmetricKeyType !== 'x25519') throw new Error('目录加密公钥无效')
  const pair = generateKeyPairSync('x25519')
  const shared = diffieHellman({ privateKey: pair.privateKey, publicKey: remote })
  const key = Buffer.from(hkdfSync('sha256', shared, Buffer.alloc(0), Buffer.from('moko-directory-v1'), 32))
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(request.id))
  try {
    const plain = Buffer.from(JSON.stringify(request))
    if (plain.length > directoryMaxBytes / 1.5) throw new Error('发布清单过大，请减少内容或使用清单链接')
    const data = Buffer.concat([cipher.update(plain), cipher.final()])
    return {
      schemaVersion: 1,
      key: pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
      iv: iv.toString('base64url'),
      tag: cipher.getAuthTag().toString('base64url'),
      data: data.toString('base64url')
    }
  } finally {
    shared.fill(0)
    key.fill(0)
  }
}

export function decryptDirectoryRequest(
  privateKey: string,
  id: string,
  value: DirectoryEnvelope
): DirectoryRequest {
  if (
    !requestIdPattern.test(id) ||
    value?.schemaVersion !== 1 ||
    typeof value.data !== 'string' ||
    value.data.length > directoryMaxBytes ||
    typeof value.key !== 'string' ||
    value.key.length > 128 ||
    typeof value.iv !== 'string' ||
    typeof value.tag !== 'string'
  )
    throw new Error('目录请求无效')
  const remote = createPublicKey({ key: Buffer.from(value.key, 'base64url'), format: 'der', type: 'spki' })
  if (remote.asymmetricKeyType !== 'x25519') throw new Error('目录公钥无效')
  // Importing private keys stays in the operator process.
  const local = requirePrivateKey(privateKey)
  const shared = diffieHellman({ privateKey: local, publicKey: remote })
  const key = Buffer.from(hkdfSync('sha256', shared, Buffer.alloc(0), Buffer.from('moko-directory-v1'), 32))
  try {
    const iv = Buffer.from(value.iv, 'base64url'),
      tag = Buffer.from(value.tag, 'base64url')
    if (iv.length !== 12 || tag.length !== 16) throw new Error('目录请求无效')
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAAD(Buffer.from(id))
    decipher.setAuthTag(tag)
    const request = JSON.parse(
      Buffer.concat([decipher.update(Buffer.from(value.data, 'base64url')), decipher.final()]).toString(
        'utf8'
      )
    ) as DirectoryRequest
    if (
      request.schemaVersion !== 1 ||
      request.id !== id ||
      !Number.isSafeInteger(request.createdAt) ||
      typeof request.action !== 'string' ||
      typeof request.sessionCookie !== 'string' ||
      request.sessionCookie.length > 16384 ||
      (request.modmindToken !== undefined &&
        (typeof request.modmindToken !== 'string' || request.modmindToken.length > 16384)) ||
      typeof request.accountId !== 'string' ||
      request.accountId.length > 128 ||
      !request.input ||
      typeof request.input !== 'object' ||
      Array.isArray(request.input)
    )
      throw new Error('目录请求无效')
    return request
  } finally {
    shared.fill(0)
    key.fill(0)
  }
}

import { createPrivateKey as requirePrivateKey } from 'node:crypto'
