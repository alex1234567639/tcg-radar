<script setup lang="ts">
definePageMeta({ layout: 'admin', i18n: false })
useHead({ title: '後台登入' })

const route = useRoute()
const session = useAdminSession()
const { identify } = useAdminApi()

const PROBLEMS: Record<string, { title: string, note: string }> = {
  forbidden: { title: '這個 GitHub 帳號不能進後台', note: '後台只開放站主的帳號。先在 GitHub 換成站主的帳號，再回來登入。' },
  expired: { title: '登入逾時', note: '在 GitHub 停留超過 10 分鐘，或中途換了瀏覽器。重新登入一次就好。' },
  busy: { title: '登入嘗試太頻繁', note: '請一分鐘後再試。' },
  failed: { title: 'GitHub 登入沒有完成', note: '可能是取消了授權，或 GitHub 暫時沒有回應。過一會再試；一直失敗就檢查後端的 OAuth 設定。' },
}
const problem = computed(() => {
  const code = String(route.query.error ?? '')
  return Object.hasOwn(PROBLEMS, code) ? PROBLEMS[code]! : null
})
const unconfigured = computed(() => session.value.status === 'unconfigured')
</script>

<template>
  <div class="ad-login">
    <h1>後台登入</h1>
    <div v-if="unconfigured" class="ad-box" role="alert">
      <AppIcon name="warn" />
      <div>
        <p><b>後端還沒設定 GitHub 登入，現在沒有人能進後台。</b></p>
        <p>在後端的環境變數填好 <code>GITHUB_CLIENT_ID</code>、<code>GITHUB_CLIENT_SECRET</code>、<code>ADMIN_GITHUB_ID</code>，重新啟動後再檢查一次。</p>
      </div>
    </div>
    <div v-else-if="problem" class="ad-box" role="alert">
      <AppIcon name="warn" />
      <div><p><b>{{ problem.title }}</b></p><p>{{ problem.note }}</p></div>
    </div>
    <p v-else>用站主的 GitHub 帳號登入，登入後 7 天內不用再登入。</p>
    <button v-if="unconfigured" type="button" class="btn pri" @click="identify">再檢查一次</button>
    <a v-else class="btn pri" href="/api/v1/admin/auth/login">用 GitHub 登入</a>
  </div>
</template>
