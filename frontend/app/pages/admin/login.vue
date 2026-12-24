<script setup lang="ts">
definePageMeta({ layout: 'admin', i18n: false })
useSeoMeta({ title: '後台登入' })
</script>

<template>
  <h1>後台登入</h1>
  <p><a class="btn pri" href="/api/v1/admin/auth/login">用 GitHub 登入</a></p>
</template>
