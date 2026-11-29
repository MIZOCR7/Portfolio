import { createHash } from 'node:crypto'

/* Request context: coarse geography from Vercel's headers, a hashed IP (the raw
   address is never stored), and a short device line for the notifications. */
export function requestContext(req) {
  const header = name => {
    const value = req.headers?.[name] ?? req.headers?.[name.toLowerCase()]
    return String(Array.isArray(value) ? value[0] : value || '').trim()
  }

  const forwarded = header('x-forwarded-for').split(',')[0].trim()
  const ip = forwarded || header('x-real-ip') || req.socket?.remoteAddress || 'unknown'
  const userAgent = header('user-agent')

  return {
    ip,
    ipHash: createHash('sha256')
      .update(`${process.env.LOVE_TOKEN_SECRET || process.env.JWT_SECRET || 'love'}:${ip}`)
      .digest('hex')
      .slice(0, 12),
    city: decodeHeader(header('x-vercel-ip-city')) || 'unknown',
    country: header('x-vercel-ip-country') || 'unknown',
    region: decodeHeader(header('x-vercel-ip-country-region')) || '',
    userAgent: userAgent.slice(0, 300),
    device: describeDevice(userAgent),
    referrer: header('referer').slice(0, 200),
  }
}

function decodeHeader(value) {
  if (!value) return ''
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export function describeDevice(userAgent) {
  const ua = String(userAgent || '')
  if (!ua) return 'unknown'

  const os = /iPhone|iPad|iPod/i.test(ua)
    ? 'iOS'
    : /Android/i.test(ua)
      ? 'Android'
      : /Macintosh|Mac OS X/i.test(ua)
        ? 'macOS'
        : /Windows/i.test(ua)
          ? 'Windows'
          : /Linux/i.test(ua)
            ? 'Linux'
            : 'other'

  const browser = /Edg\//i.test(ua)
    ? 'Edge'
    : /OPR\//i.test(ua)
      ? 'Opera'
      : /Firefox\//i.test(ua)
        ? 'Firefox'
        : /Chrome\//i.test(ua)
          ? 'Chrome'
          : /Safari\//i.test(ua)
            ? 'Safari'
            : 'browser'

  const mobile = /Mobi|iPhone|Android/i.test(ua) ? 'mobile' : 'desktop'
  return `${os} · ${browser} · ${mobile}`
}

export function clientIp(req) {
  const forwarded = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim()
  return forwarded || req.headers?.['x-real-ip'] || req.socket?.remoteAddress || 'unknown'
}
