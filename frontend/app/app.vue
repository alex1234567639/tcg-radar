<script setup lang="ts">
const head = useLocaleHead({ seo: true })
const { t } = useI18n()
const route = useRoute()
const admin = computed(() => route.path === '/admin' || route.path.startsWith('/admin/'))

useHead(() => ({
  htmlAttrs: head.value.htmlAttrs,
  // The back office is Chinese only and hidden from search engines: no alternates there.
  link: admin.value ? [] : head.value.link,
  meta: admin.value ? [] : head.value.meta,
  titleTemplate: (title) => (title ? `${title}｜${t('common.brand')}` : t('common.brand')),
}))
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
