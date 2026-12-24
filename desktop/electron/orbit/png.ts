import { crc32, deflateSync } from 'node:zlib'
import { buildSillyTavernV2Payload, parseSillyTavernCardJson, type OrbitCard } from '../../shared/orbit'

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function makeChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii')
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(data.length, 0)
  const crcVal = crc32(Buffer.concat([typeBuf, data])) >>> 0
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crcVal, 0)
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf])
}

export function injectPngTextChunk(pngBytes: Buffer, keyword: string, textPayload: string): Buffer {
  if (pngBytes.length < 33 || !pngBytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('Invalid PNG image signature')
  }

  const kw = Buffer.from(keyword, 'latin1')
  const txt = Buffer.from(textPayload, 'latin1')
  const chunkData = Buffer.concat([kw, Buffer.from([0]), txt])
  const textChunk = makeChunk('tEXt', chunkData)

  const ihdrLen = pngBytes.readUInt32BE(8)
  const ihdrEnd = 8 + 4 + 4 + ihdrLen + 4
  if (ihdrEnd > pngBytes.length) {
    throw new Error('Truncated PNG IHDR chunk')
  }

  return Buffer.concat([pngBytes.subarray(0, ihdrEnd), textChunk, pngBytes.subarray(ihdrEnd)])
}

export function extractPngTextChunk(pngBytes: Buffer, keyword: string): string | null {
  if (pngBytes.length < 33 || !pngBytes.subarray(0, 8).equals(PNG_SIGNATURE)) return null
  let offset = 8
  while (offset + 12 <= pngBytes.length) {
    const len = pngBytes.readUInt32BE(offset)
    const type = pngBytes.subarray(offset + 4, offset + 8).toString('ascii')
    const dataStart = offset + 8
    const dataEnd = dataStart + len
    if (dataEnd + 4 > pngBytes.length) break
    if (type === 'tEXt') {
      const nul = pngBytes.subarray(dataStart, dataEnd).indexOf(0)
      if (nul > 0) {
        const kw = pngBytes.subarray(dataStart, dataStart + nul).toString('latin1')
        if (kw === keyword) {
          return pngBytes.subarray(dataStart + nul + 1, dataEnd).toString('latin1')
        }
      }
    }
    offset = dataEnd + 4
    if (type === 'IEND') break
  }
  return null
}

export function createFallbackSolidPng(width = 400, height = 400, color: [number, number, number] = [20, 20, 22]): Buffer {
  const ihdrData = Buffer.alloc(13)
  ihdrData.writeUInt32BE(width, 0)
  ihdrData.writeUInt32BE(height, 4)
  ihdrData[8] = 8 // bit depth
  ihdrData[9] = 2 // RGB
  ihdrData[10] = 0
  ihdrData[11] = 0
  ihdrData[12] = 0

  const [r, g, b] = color
  const row = Buffer.alloc(1 + width * 3)
  row[0] = 0
  for (let x = 0; x < width; x++) {
    row[1 + x * 3] = r
    row[2 + x * 3] = g
    row[3 + x * 3] = b
  }
  const raw = Buffer.concat(Array.from({ length: height }, () => row))
  const idat = deflateSync(raw, { level: 6 })

  return Buffer.concat([
    PNG_SIGNATURE,
    makeChunk('IHDR', ihdrData),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ])
}

export async function generateSillyTavernPngBytes(
  card: OrbitCard,
  fetchImage?: (url: string) => Promise<Buffer | null>,
  toPng?: (buf: Buffer) => Buffer | null | Promise<Buffer | null>,
): Promise<Buffer> {
  const v2Json = JSON.stringify(buildSillyTavernV2Payload(card))
  const b64Payload = Buffer.from(v2Json, 'utf8').toString('base64')

  let basePng: Buffer | null = null
  if (card.avatar && fetchImage) {
    try {
      const raw = await fetchImage(card.avatar)
      if (raw && raw.length > 8) {
        if (raw.subarray(0, 8).equals(PNG_SIGNATURE)) {
          basePng = raw
        } else if (toPng) {
          const converted = await toPng(raw)
          if (converted && converted.subarray(0, 8).equals(PNG_SIGNATURE)) {
            basePng = converted
          }
        }
      }
    } catch {}
  }

  if (!basePng) basePng = createFallbackSolidPng()
  return injectPngTextChunk(basePng, 'chara', b64Payload)
}

export function parseSillyTavernPngBytes(pngBytes: Buffer) {
  const b64 = extractPngTextChunk(pngBytes, 'chara')
  if (!b64) return null
  try {
    const jsonText = Buffer.from(b64.trim(), 'base64').toString('utf8')
    const parsed = JSON.parse(jsonText) as unknown
    return parseSillyTavernCardJson(parsed)
  } catch {
    return null
  }
}
