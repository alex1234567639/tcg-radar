<script setup lang="ts">
useHead({ meta: [{ name: 'robots', content: 'noindex, nofollow' }] })
</script>

<template>
  <div class="app">
    <DemoBanner />
    <header class="top">
      <div class="wrap">
        <NuxtLink class="brand" to="/admin"><BrandMark />TCG Radar 後台</NuxtLink>
      </div>
    </header>
    <main class="wrap dtl">
      <slot />
    </main>
  </div>
</template>
