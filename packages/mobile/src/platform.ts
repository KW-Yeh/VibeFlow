export interface Device {
  os: 'ios' | 'android' | 'other'
  installed: boolean
  /** iPhone keeps the home screen app's data apart from Safari's: pairing here would be lost. */
  mustInstall: boolean
  /** What the computer calls this phone. */
  name: string
}

export function readDevice(from: { userAgent: string; maxTouchPoints: number; standalone: boolean }): Device {
  const ua = from.userAgent
  const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && from.maxTouchPoints > 1)
  const ios = ipad || /iPhone|iPod/.test(ua)
  const android = !ios && /Android/.test(ua)
  const name = ipad ? 'iPad' : ios ? 'iPhone' : android ? 'Android 手機'
    : /Windows/.test(ua) ? 'Windows 瀏覽器' : /Macintosh/.test(ua) ? 'Mac 瀏覽器' : '瀏覽器'
  return { os: ios ? 'ios' : android ? 'android' : 'other', installed: from.standalone, mustInstall: ios && !from.standalone, name }
}
