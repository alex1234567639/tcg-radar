<script setup lang="ts">
// Never preselected: demo or real is always a deliberate choice.
defineProps<{ name: string, id: string }>()
const model = defineModel<boolean | null>({ required: true })
const site = useSiteState()
const mismatch = computed(() => model.value !== null && model.value !== site.value.isDemo)
</script>

<template>
  <div>
    <div class="ad-two">
      <label class="ad-r">
        <input :id="id" v-model="model" type="radio" :name="name" :value="true"><span>示範資料</span>
      </label>
      <label class="ad-r">
        <input v-model="model" type="radio" :name="name" :value="false"><span>真實成交</span>
      </label>
    </div>
    <p class="ad-mis" role="status">
      <span v-if="mismatch" class="ad-note">
        <AppIcon name="warn" small />這是{{ site.isDemo ? '示範' : '真實' }}站台。存成{{ model ? '示範資料' : '真實成交' }}可以寫入，但不會出現在這個站上，之後也不能改。
      </span>
    </p>
  </div>
</template>
