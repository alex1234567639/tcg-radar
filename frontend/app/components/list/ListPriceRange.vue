<script setup lang="ts">
const props = defineProps<{ min: number | null, max: number | null }>()
const emit = defineEmits<{ change: [min: number | null, max: number | null], invalid: [invalid: boolean] }>()

const id = useId()
const format = (n: number | null) => (n === null ? '' : formatNumber(n))
const minText = ref(format(props.min))
const maxText = ref(format(props.max))
const error = ref<'order' | 'value' | null>(null)
const minInput = useTemplateRef<HTMLInputElement>('minInput')
const maxInput = useTemplateRef<HTMLInputElement>('maxInput')

// Follow the applied filters (back button, removed tag), but never overwrite the box being typed in.
watch(() => [props.min, props.max, props], () => {
  if (import.meta.client && document.activeElement !== minInput.value) minText.value = format(props.min)
  if (import.meta.client && document.activeElement !== maxInput.value) maxText.value = format(props.max)
  error.value = null
}, { deep: true })
watch(error, (value) => emit('invalid', value !== null))

/** Applied on blur or Enter, not on every keystroke: '4' on the way to '40000' is not a filter. */
function commit() {
  const min = parsePriceInput(minText.value)
  const max = parsePriceInput(maxText.value)
  if (min === undefined || max === undefined) error.value = 'value'
  else if (min !== null && max !== null && min > max) error.value = 'order'
  else {
    error.value = null
    minText.value = format(min)
    maxText.value = format(max)
    if (min !== props.min || max !== props.max) emit('change', min, max)
  }
}
</script>

<template>
  <div class="pin">
    <label :for="`${id}-min`">
      <span aria-hidden="true">¥</span>
      <input
        :id="`${id}-min`" ref="minInput" v-model="minText" inputmode="numeric" autocomplete="off"
        :aria-label="$t('list.priceFrom')" :placeholder="$t('list.priceAny')"
        :aria-invalid="error !== null" :aria-describedby="error ? `${id}-error` : undefined"
        @change="commit" @keydown.enter.prevent="commit"
      >
    </label>
    <span>{{ $t('list.to') }}</span>
    <label :for="`${id}-max`">
      <span aria-hidden="true">¥</span>
      <input
        :id="`${id}-max`" ref="maxInput" v-model="maxText" inputmode="numeric" autocomplete="off"
        :aria-label="$t('list.priceTo')" :placeholder="$t('list.priceAny')"
        :aria-invalid="error !== null" :aria-describedby="error ? `${id}-error` : undefined"
        @change="commit" @keydown.enter.prevent="commit"
      >
    </label>
  </div>
  <p v-if="error" :id="`${id}-error`" class="pin-error" role="alert">
    {{ $t(error === 'order' ? 'list.priceOrderError' : 'list.priceValueError') }}
  </p>
</template>
