// Same-origin proxy to the backend, so cookies, OAuth redirects and the CSRF Origin check work.
export default defineEventHandler((event) => {
  const { backendUrl } = useRuntimeConfig(event)
  // The backend limits sign-in attempts by client address. Append who connected to us: it reads the
  // list from the end, so whatever the client wrote before this is not believed. When the socket has
  // no address, send nothing rather than pass the client's own header through.
  const peer = event.node.req.socket?.remoteAddress
  const claimed = getRequestHeader(event, 'x-forwarded-for')
  return proxyRequest(event, `${backendUrl.replace(/\/+$/, '')}${event.path}`, {
    // Uploads are passed through; the backend enforces its own size limit.
    streamRequest: true,
    headers: { 'x-forwarded-for': peer ? (claimed ? `${claimed}, ${peer}` : peer) : '' },
    // A 302 (GitHub login and callback) belongs to the browser.
    fetchOptions: { redirect: 'manual' },
  })
})
