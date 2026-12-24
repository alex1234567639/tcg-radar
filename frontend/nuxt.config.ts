import { fileURLToPath } from 'node:url'

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url))
// Pure functions shared with the backend; imported, never copied.
const core = path('../backend/src/core')

export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  devtools: { enabled: false },
  telemetry: false,
  modules: ['@nuxtjs/i18n'],
  components: [{ path: '~/components', pathPrefix: false }],
  alias: { '#core': core },
  vite: { server: { fs: { allow: [path('.'), core, path('../docs/design')] } } },
  typescript: { strict: true },
  // The CJK fonts are loaded by plugins/fonts.client.ts.
  css: [
    '@fontsource-variable/libre-franklin/wght.css',
    path('../docs/design/tokens.css'),
    '~/assets/css/app.css',
  ],
  runtimeConfig: {
    // Server only. Overridden at run time by NUXT_BACKEND_URL.
    backendUrl: 'http://127.0.0.1:3001',
  },
  routeRules: {
    // The whole site, because the router ignores upper and lower case in /admin and these rules do not.
    '/**': { headers: { 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "frame-ancestors 'none'" } },
    '/admin/**': { headers: { 'X-Robots-Tag': 'noindex, nofollow' } },
  },
  app: { head: { meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1' }] } },
  i18n: {
    strategy: 'prefix_except_default',
    defaultLocale: 'zh-TW',
    // Used for absolute hreflang links. Overridden by NUXT_PUBLIC_I18N_BASE_URL.
    baseUrl: 'http://localhost:3000',
    locales: [
      { code: 'zh-TW', language: 'zh-Hant-TW', file: 'zh-TW.json' },
      { code: 'ja', language: 'ja', file: 'ja.json' },
      { code: 'en', language: 'en', file: 'en.json' },
    ],
    // Only the root redirects, so shared and indexed URLs keep their language.
    detectBrowserLanguage: { useCookie: true, cookieKey: 'tcg_lang', redirectOn: 'root' },
  },
})
