<script setup lang="ts">
// One ruled line of a form: label, control, and what is wrong with it.
const props = defineProps<{
  label: string
  name: string
  error?: string | null
  hint?: string
  optional?: boolean
  /** The control is a set of controls: name the set instead of pointing a label at one input. */
  group?: boolean
}>()
const id = `f-${props.name}`
const describedby = computed(() => [props.error && `${id}-err`, props.hint && `${id}-hint`].filter(Boolean).join(' ') || undefined)
</script>

<template>
  <div class="ad-f" :class="{ bad: error }" :role="group ? 'group' : undefined" :aria-labelledby="group ? `${id}-label` : undefined" :aria-describedby="group ? describedby : undefined">
    <component :is="group ? 'span' : 'label'" :id="`${id}-label`" class="ad-l" :for="group ? undefined : id">
      {{ label }}<span v-if="optional" class="sub"> 可不填</span>
    </component>
    <div class="ad-c">
      <slot :id="id" :describedby="describedby" :invalid="error ? true : undefined" />
      <p v-if="error" :id="`${id}-err`" class="ad-err"><AppIcon name="warn" small />{{ error }}</p>
      <p v-if="hint" :id="`${id}-hint`" class="sub">{{ hint }}</p>
    </div>
  </div>
</template>
