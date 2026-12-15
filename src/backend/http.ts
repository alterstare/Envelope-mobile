// fetch for the translators: the WebView's own first; a request it may not
// send (a site that doesn't allow other origins, e.g. DeepL) goes again
// through Capacitor's native HTTP. Bodies are JSON or text only.
import { CapacitorHttp } from '@capacitor/core'
import type { Fetch } from './envcore/translate'

export const appFetch: Fetch = async (url, init = {}) => {
  try {
    return await fetch(url, init)
  } catch (e) {
    if (init.signal?.aborted) throw e
  }
  const headers: Record<string, string> = {}
  new Headers(init.headers).forEach((v, k) => (headers[k] = v))
  let data: unknown
  if (typeof init.body === 'string') {
    try {
      data = /json/i.test(headers['content-type'] ?? '') ? JSON.parse(init.body) : init.body
    } catch {
      data = init.body
    }
  }
  const r = await CapacitorHttp.request({ url, method: init.method ?? 'GET', headers, data, responseType: 'text' })
  init.signal?.throwIfAborted()
  const body = typeof r.data === 'string' ? r.data : JSON.stringify(r.data)
  return new Response([101, 204, 205, 304].includes(r.status) ? null : body, { status: r.status, headers: r.headers })
}
