<script setup lang="ts">
import { GRADE_BUTTONS } from '#core/list-query.ts'
import type { GradeButton, Series } from '#core/list-query.ts'
import type { GradingCompany, Rarity } from '~/types/api'

// The filter groups, shared by the desktop rail (applies at once) and the panel (edits a draft).
const props = defineProps<{ filters: ListFilterState }>()
const emit = defineEmits<{ change: [patch: Partial<ListFilterState>], invalid: [invalid: boolean] }>()

const SERIES: readonly Series[] = [2, 3, 4, 5, 6, 7]
const RARITIES: readonly Rarity[] = ['relief', 'holographic']
const COMPANIES = [
  { value: null, label: 'list.companyAll' },
  { value: 'PSA', label: 'list.companyPsaOnly' },
  { value: 'ARS', label: 'list.companyArsOnly' },
] as const
const groups = (['PSA', 'ARS'] as const).map((company) => ({
  company,
  buttons: GRADE_BUTTONS.filter((b) => b.company === company),
}))

function setCompany(company: GradingCompany | null) {
  emit('change', { company, grades: company ? props.filters.grades.filter((g) => g.company === company) : props.filters.grades })
}
const disabled = (company: GradingCompany) => props.filters.company !== null && props.filters.company !== company
const toggleGrade = (button: GradeButton) => emit('change', { grades: toggleGradeButton(props.filters.grades, button) })
</script>

<template>
  <fieldset class="fg">
    <legend>{{ $t('list.series') }}</legend>
    <div class="tog c3">
      <button
        v-for="series in SERIES" :key="series" type="button" :aria-pressed="filters.series.includes(series)"
        @click="emit('change', { series: toggleValue(filters.series, series) })"
      >{{ $t('list.seriesShort', { series }) }}</button>
    </div>
  </fieldset>
  <fieldset class="fg">
    <legend>{{ $t('list.rarity') }}</legend>
    <div class="tog c2">
      <button
        v-for="rarity in RARITIES" :key="rarity" type="button" :aria-pressed="filters.rarity.includes(rarity)"
        @click="emit('change', { rarity: toggleValue(filters.rarity, rarity) })"
      ><RarityMark :rarity="rarity" /></button>
    </div>
  </fieldset>
  <fieldset class="fg">
    <legend>{{ $t('list.company') }}</legend>
    <div class="tog c3">
      <button
        v-for="item in COMPANIES" :key="item.label" type="button" :aria-pressed="filters.company === item.value"
        @click="setCompany(item.value)"
      >{{ $t(item.label) }}</button>
    </div>
  </fieldset>
  <fieldset class="fg">
    <legend>{{ $t('list.grade') }}</legend>
    <div>
      <template v-for="group in groups" :key="group.company">
        <p class="co">{{ group.company }}</p>
        <div class="tog c4 gl">
          <button
            v-for="button in group.buttons" :key="button.grades[0]" type="button"
            :disabled="disabled(group.company)" :aria-pressed="gradeButtonState(filters.grades, button)"
            @click="toggleGrade(button)"
          >
            <span class="vh">{{ group.company }} </span>
            {{ button.andBelow ? $t('list.andBelow', { grade: topGrade(button) }) : button.grades[0] }}
          </button>
        </div>
      </template>
    </div>
  </fieldset>
  <fieldset class="fg last">
    <legend>{{ $t('list.priceRange') }}</legend>
    <ListPriceRange
      :min="filters.minJpy" :max="filters.maxJpy"
      @change="(minJpy, maxJpy) => emit('change', { minJpy, maxJpy })"
      @invalid="emit('invalid', $event)"
    />
    <p class="note"><Clauses :text="$t('list.priceRangeNote')" /></p>
  </fieldset>
</template>
