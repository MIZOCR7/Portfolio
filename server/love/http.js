/* One tiny response adapter so the same handler runs under Vercel's Node
   functions and the Vite dev middleware. */
function isVercel(res) {
  return typeof res.status === 'function' && typeof res.json === 'function'
}

export function sendJson(res, status, body, extra = {}) {
  if (isVercel(res)) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store, max-age=0')
    for (const [key, value] of Object.entries(extra)) res.setHeader(key, value)
    return res.status(status).json(body)
  }
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store, max-age=0')
  for (const [key, value] of Object.entries(extra)) res.setHeader(key, value)
  res.end(JSON.stringify(body))
  return undefined
}

export function sendHtml(res, status, html, extra = {}) {
  res.statusCode = status
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store, max-age=0')
  for (const [key, value] of Object.entries(extra)) res.setHeader(key, value)
  if (isVercel(res)) {
    res.status(status).send(html)
    return undefined
  }
  res.end(html)
  return undefined
}

export async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body || '{}')
    } catch {
      return {}
    }
  }
  const chunks = []
  for await (const chunk of req) chunks.push(Buffer.from(chunk))
  if (!chunks.length) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  } catch {
    return null
  }
}

export function header(req, name) {
  const value = req.headers?.[name] ?? req.headers?.[name.toLowerCase()]
  return String(Array.isArray(value) ? value[0] : value || '')
}

export function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export function methodNotAllowed(res, allow) {
  return sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: allow })
}
