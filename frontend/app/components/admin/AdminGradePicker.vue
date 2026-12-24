<script setup lang="ts">
import { allGrades } from '#core/grades.ts'
import { formatGradeToken, parseGradeToken } from '#core/list-query.ts'
import type { GradeToken, GradingCompany } from '~/types/api'

// Company and grade are chosen in one go, so a grade the company does not have cannot be picked.
defineProps<{ name: string, id: string }>()
const model = defineModel<GradeToken | null>({ required: true })

const COMMON: { company: GradingCompany, grades: string[] }[] = [
  { company: 'PSA', grades: ['10', '9', '8.5', '8'] },
  { company: 'ARS', grades: ['10+', '10', '9', '8'] },
]
const token = (company: GradingCompany, grade: string) => formatGradeToken({ company, grade })
const others = COMMON.map(({ company, grades }) => ({ company, grades: allGrades(company).filter((g) => !grades.includes(g)) }))
const other = computed({
  get: () => {
    const ref = model.value ? parseGradeToken(model.value) : null
    return ref && others.some((o) => o.company === ref.company && o.grades.includes(ref.grade)) ? model.value! : ''
  },
  set: (value: string) => (model.value = value || null),
})
</script>

<template>
  <div class="ad-grades">
    <div v-for="(row, i) in COMMON" :key="row.company" class="ad-gr">
      <b aria-hidden="true">{{ row.company }}</b>
      <label v-for="(grade, j) in row.grades" :key="grade" class="ad-r">
        <input :id="i + j === 0 ? id : undefined" v-model="model" type="radio" :name="name" :value="token(row.company, grade)">
        <span><span class="vh">{{ row.company }} </span>{{ grade }}</span>
      </label>
    </div>
    <span class="sel ad-other">
      <select v-model="other" aria-label="其他分數" :class="{ on: other }">
        <option value="">其他分數</option>
        <optgroup v-for="o in others" :key="o.company" :label="o.company">
          <option v-for="grade in o.grades" :key="grade" :value="token(o.company, grade)">{{ o.company }} {{ grade }}</option>
        </optgroup>
      </select>
      <AppIcon name="down" />
    </span>
  </div>
</template>
