// Same-origin proxy to the backend, so cookies, OAuth redirects and the CSRF Origin check work.
export default defineEventHandler((event) => {
  const { backendUrl } = useRuntimeConfig(event)
  return proxyRequest(event, `${backendUrl.replace(/\/+$/, '')}${event.path}`, {
    // Uploads are passed through; the backend enforces its own size limit.
    streamRequest: true,
    // A 302 (GitHub login and callback) belongs to the browser.
    fetchOptions: { redirect: 'manual' },
  })
})
