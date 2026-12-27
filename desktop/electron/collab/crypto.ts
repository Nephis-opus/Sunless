// Zero-dependency on-device encryption for Sunless Multiplayer using Node's built-in node:crypto.
// Derives a public roomId (sent to the relay) and a secret AES-256-GCM key (never leaves devices).

import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto'

export type SealedBox = {
  v: 1
  iv: string
  tag: string
  ct: string
}

export type DerivedRoomCredentials = {
  roomId: string
  key: Buffer
}

const HKDF_SALT = Buffer.from('sunless-collab-v1-salt', 'utf8')

function normalizeCodeMaterial(code: string): Buffer {
  const clean = String(code || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  if (clean.length < 8) {
    throw new Error('Invite code is too short.')
  }
  return Buffer.from(clean, 'utf8')
}

export function deriveRoomCredentials(code: string): DerivedRoomCredentials {
  const ikm = normalizeCodeMaterial(code)
  const roomSeed = Buffer.from(hkdfSync('sha256', ikm, HKDF_SALT, Buffer.from('room-id', 'utf8'), 32))
  const key = Buffer.from(hkdfSync('sha256', ikm, HKDF_SALT, Buffer.from('aes-256-gcm-key', 'utf8'), 32))
  // Relay only sees the SHA-256 hex digest of the room seed — never the invite code or key.
  const roomId = createHash('sha256').update(roomSeed).digest('hex').slice(0, 48)
  return { roomId, key }
}

export function sealPayload(key: Buffer, value: unknown, aad = ''): SealedBox {
  if (key.length !== 32) throw new Error('Invalid key length.')
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  if (aad) cipher.setAAD(Buffer.from(aad, 'utf8'))
  const plaintext = Buffer.from(JSON.stringify(value), 'utf8')
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const tag = cipher.getAuthTag()
  return {
    v: 1,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ct: ct.toString('base64'),
  }
}

export function openPayload<T = unknown>(key: Buffer, box: unknown, aad = ''): T {
  if (key.length !== 32) throw new Error('Invalid key length.')
  if (!box || typeof box !== 'object') throw new Error('Malformed encrypted packet.')
  const b = box as Partial<SealedBox>
  if (b.v !== 1 || typeof b.iv !== 'string' || typeof b.tag !== 'string' || typeof b.ct !== 'string') {
    throw new Error('Malformed encrypted packet.')
  }
  const iv = Buffer.from(b.iv, 'base64')
  const tag = Buffer.from(b.tag, 'base64')
  const ct = Buffer.from(b.ct, 'base64')
  if (iv.length !== 12 || tag.length !== 16) {
    throw new Error('Malformed encrypted packet.')
  }
  const decipher = createDecipheriv('aes-256-gcm', key, iv)
  if (aad) decipher.setAAD(Buffer.from(aad, 'utf8'))
  decipher.setAuthTag(tag)
  const plaintext = Buffer.concat([decipher.update(ct), decipher.final()])
  return JSON.parse(plaintext.toString('utf8')) as T
}
