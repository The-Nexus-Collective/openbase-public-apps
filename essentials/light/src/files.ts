/** What the open dialog offers, and what OpenLight opens again after saving it. */
export const ACCEPT: readonly string[] = [".dng",".cr2",".cr3",".nef",".arw",".raf",".orf",".rw2",".jpg",".jpeg",".png",".tif",".tiff",".heic",".webp"]

export function extension(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot).toLowerCase() : ''
}

/** The name without the extension, as the lists show it and the rename dialog starts with. */
export function baseName(name: string): string {
  const ext = extension(name)
  return ext ? name.slice(0, -ext.length) : name
}

export function opensAgain(name: string): boolean {
  return ACCEPT.includes(extension(name))
}

/** base64 from the canvas, as a file for the drive. */
export function blobOf(data: string): Blob {
  const raw = atob(data)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return new Blob([bytes])
}
