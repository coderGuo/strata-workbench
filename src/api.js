const buffers = new Map()
const MAX_WEB_CACHE = 80

export async function request(url, options) {
  const response = await fetch(url, options)
  if (response.ok) return response
  let error
  try {
    const body = await response.json()
    error = typeof body.detail === 'string' ? body.detail : null
  } catch {
    error = null
  }
  throw new Error(error || `请求失败（${response.status}）`)
}

export async function json(url, options) {
  return (await request(url, options)).json()
}

export function post(url, value, signal) {
  return json(url, {
    method: 'POST', body: JSON.stringify(value), signal,
    headers: { 'Content-Type': 'application/json' },
  })
}

export function partUrl(caseId, stage, part, action, params = {}) {
  const root = `/api/cases/${encodeURIComponent(caseId)}/steps/${encodeURIComponent(stage)}`
  return `${root}/parts/${encodeURIComponent(part)}/${action}?${new URLSearchParams(params)}`
}

export function meshBuffer(url) {
  if (!buffers.has(url)) {
    const pending = request(url).then(result => result.arrayBuffer()).catch(error => {
      buffers.delete(url)
      throw error
    })
    buffers.set(url, pending)
    if (buffers.size > MAX_WEB_CACHE) buffers.delete(buffers.keys().next().value)
  }
  return buffers.get(url)
}

export function download(filename, content, type) {
  const url = content instanceof Blob ? URL.createObjectURL(content)
    : type ? URL.createObjectURL(new Blob([content], { type })) : content
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  if (url.startsWith('blob:')) window.setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export function csv(rows) {
  return '\ufeff' + rows.map(row => row.map(value => {
    let str = value == null ? '' : String(value)
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(str)) str = "'" + str
    return '"' + str.replaceAll('"', '""') + '"'
  }).join(',')).join('\r\n')
}
