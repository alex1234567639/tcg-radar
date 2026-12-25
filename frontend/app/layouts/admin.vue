<script setup lang="ts">
// Not useRoute(): that one follows the page, and here no page is rendered until the session is known.
const route = useRouter().currentRoute
const site = useSiteState()
const session = useAdminSession()
const { call, identify, countPending } = useAdminApi()
const unsent = useUnsentPaste()

useHead({
  // The visitor's language cookie must not change the language of a Chinese-only page.
  htmlAttrs: { lang: 'zh-Hant-TW', dir: 'ltr' },
  meta: [{ name: 'robots', content: 'noindex, nofollow' }],
})

const isLogin = computed(() => route.value.path.replace(/\/+$/, '') === '/admin/login')
// Nothing of a page is rendered, on the server or here, before the session is known to be good.
const open = computed(() => isLogin.value || session.value.status === 'in')

// Phones have room for the short names only: `less` and `more` are left out there.
const nav = computed(() => [
  { to: '/admin', label: '總覽', current: route.value.path === '/admin' },
  { to: '/admin/paste', label: '貼上', more: '成交', current: route.value.path.startsWith('/admin/paste'), count: unsent.value, unit: '筆還沒送出' },
  { to: '/admin/reviews', label: '待審', current: route.value.path.startsWith('/admin/reviews'), count: session.value.pendingReviews, unit: '筆' },
  { to: '/admin/sales/new', less: '手動', label: '新增', current: route.value.path.startsWith('/admin/sales') },
  { to: '/admin/imports', label: 'CSV', more: ' 匯入', current: route.value.path.startsWith('/admin/imports') },
  { to: '/admin/cards', label: '卡片', current: route.value.path.startsWith('/admin/cards') },
])

watch(() => [session.value.status, isLogin.value] as const, async ([status, login]) => {
  if (import.meta.server) return
  if (!login && (status === 'out' || status === 'unconfigured')) {
    remember(route.value.fullPath)
    await navigateTo('/admin/login', { replace: true })
  }
  else if (status === 'in') {
    // GitHub always comes back to /admin, so the address asked for first is picked up here.
    const home = login || route.value.path.replace(/\/+$/, '') === '/admin'
    const back = recall()
    if (home && back && back !== '/admin') await navigateTo(back, { replace: true })
    else if (login) await navigateTo('/admin', { replace: true })
    else countPending()
  }
})

// Kept for this tab only, and not for longer than a sign-in can take. Storage may be unavailable.
const RETURN_KEY = 'tcg_admin_return'
function remember(path: string) {
  const back = safeReturn(path)
  if (!back || back === '/admin') return
  try {
    sessionStorage.setItem(RETURN_KEY, JSON.stringify({ back, at: Date.now() }))
  }
  catch {}
}
function recall(): string | null {
  try {
    const stored = sessionStorage.getItem(RETURN_KEY)
    sessionStorage.removeItem(RETURN_KEY)
    const { back, at } = JSON.parse(stored ?? '{}') as { back?: string, at?: number }
    return Date.now() - (at ?? 0) < 15 * 60_000 ? safeReturn(back ?? null) : null
  }
  catch {
    return null
  }
}

// Coming back from the sign-in tab.
const recheck = () => {
  if (session.value.expired && document.visibilityState === 'visible') identify()
}
onMounted(() => {
  identify()
  document.addEventListener('visibilitychange', recheck)
  window.addEventListener('focus', recheck)
})
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', recheck)
  window.removeEventListener('focus', recheck)
})

// Pasted rows live in memory, so leaving the back office loses them from any of its pages.
const warnUnsent = (event: BeforeUnloadEvent) => {
  if (unsent.value && !leaving.value) event.preventDefault()
}
onMounted(() => window.addEventListener('beforeunload', warnUnsent))
onBeforeUnmount(() => window.removeEventListener('beforeunload', warnUnsent))

const asking = ref(false)
const sureEl = useTemplateRef<{ ask: () => Promise<boolean> }>('sureEl')
async function confirmLogout() {
  if (unsent.value) {
    asking.value = true
    await nextTick()
    const sure = await sureEl.value!.ask()
    asking.value = false
    if (!sure) return
  }
  await logout()
}
const leaving = ref(false)
const logoutFailed = ref(false)
async function logout() {
  leaving.value = true
  logoutFailed.value = false
  const answer = await call('/admin/auth/logout', { method: 'POST' })
  // A full load also drops drafts and everything else kept in memory.
  if (answer.ok || answer.error.status === 401) return navigateTo('/admin/login', { external: true, replace: true })
  leaving.value = false
  logoutFailed.value = true
}
</script>

<template>
  <div class="app adm">
    <div v-if="open && !isLogin" class="ad-site" :class="{ demo: site.isDemo }">
      <div class="wrap">
        <b>{{ site.isDemo ? '示範站台' : '真實站台' }}</b>
        <span>{{ site.isDemo ? '站上只顯示示範資料，價格與成交都是虛構的。' : '站上只顯示真實成交。' }}</span>
      </div>
    </div>
    <header class="top">
      <div class="wrap">
        <NuxtLink class="brand" to="/admin"><BrandMark />TCG Radar 後台</NuxtLink>
        <nav v-if="open && !isLogin" class="ad-nav" aria-label="後台">
          <NuxtLink v-for="item in nav" :key="item.to" :to="item.to" :aria-current="item.current ? 'page' : undefined">
            <span><span v-if="item.less" class="dsk-i">{{ item.less }}</span>{{ item.label }}<span v-if="item.more" class="dsk-i">{{ item.more }}</span></span><span v-if="item.count" class="ad-n">{{ item.count }}<span class="vh"> {{ item.unit }}</span></span>
          </NuxtLink>
        </nav>
        <template v-if="open && !isLogin">
          <span class="sub ad-who">{{ session.me?.login }}</span>
          <button type="button" class="tb" :disabled="leaving" @click="confirmLogout">登出</button>
        </template>
      </div>
    </header>

    <div v-if="session.expired && !isLogin" class="ad-expired" role="alert">
      <div class="wrap">
        <AppIcon name="warn" />
        <p><b>登入已過期。</b>這一頁填好的內容都還在。在新分頁登入後回到這裡，再送出一次。</p>
        <a class="btn pri" href="/api/v1/admin/auth/login" target="_blank" rel="noopener">在新分頁登入</a>
        <button type="button" class="btn" @click="identify">我登入好了</button>
      </div>
    </div>
    <p v-if="logoutFailed" class="ad-expired" role="alert"><span class="wrap">登出失敗，你仍在登入狀態。請再按一次。</span></p>

    <AdminConfirm v-if="asking" ref="sureEl" title="還有貼上的成交沒送出" yes="捨棄並登出">
      <p>有 {{ unsent }} 筆貼上的成交還沒送出。登出後就沒有了，要重新貼。</p>
    </AdminConfirm>

    <main class="wrap ad-main">
      <slot v-if="open" />
      <div v-else-if="session.status === 'unavailable'" class="state" role="alert">
        <p class="msg">連不上伺服器</p>
        <p>無法確認登入狀態，所以先不顯示後台內容。</p>
        <button type="button" class="btn pri" @click="identify">再試一次</button>
      </div>
      <p v-else class="sub" role="status">正在確認登入狀態…</p>
    </main>
  </div>
</template>

<style src="~/assets/css/admin.css"></style>
