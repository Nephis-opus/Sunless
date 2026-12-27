const MAX_AVATAR_BYTES = 10 * 1024 * 1024
const AVATAR_SIZE = 256

/**
 * Validates an image file and center-crops it to a 256x256 PNG data URL
 * so profile avatars render sharply across Onboarding and Settings without bloating settings.json.
 */
export async function readAvatar(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Choose a PNG, JPG, GIF, or WebP image.')
  }
  if (file.size > MAX_AVATAR_BYTES) {
    throw new Error('Image must be 10 MB or smaller.')
  }
  const raw = await new Promise<string>((ok, fail) => {
    const reader = new FileReader()
    reader.onload = () => ok(String(reader.result ?? ''))
    reader.onerror = () => fail(new Error('Could not read that image.'))
    reader.readAsDataURL(file)
  })
  const img = await new Promise<HTMLImageElement>((ok, fail) => {
    const el = new Image()
    el.onload = () => ok(el)
    el.onerror = () => fail(new Error('That image could not be decoded.'))
    el.src = raw
  })
  const w = img.naturalWidth || img.width || 1
  const h = img.naturalHeight || img.height || 1
  const side = Math.min(w, h)
  const sx = Math.floor((w - side) / 2)
  const sy = Math.floor((h - side) / 2)
  const canvas = document.createElement('canvas')
  canvas.width = AVATAR_SIZE
  canvas.height = AVATAR_SIZE
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Could not prepare image preview.')
  ctx.drawImage(img, sx, sy, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE)
  return canvas.toDataURL('image/png')
}
