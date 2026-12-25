<script setup lang="ts">
defineProps<{
  columns: readonly { column: string, names: readonly string[], need: string, format: string }[]
  need: Record<string, string>
}>()
</script>

<template>
  <table class="t ad-t ad-cols">
    <thead><tr><th scope="col">欄位</th><th scope="col">是否必填</th><th scope="col">寫法</th><th scope="col">也可以用的欄名</th></tr></thead>
    <tbody>
      <tr v-for="c in columns" :key="c.column">
        <th scope="row"><code>{{ c.names[0] }}</code></th>
        <td class="nw">{{ need[c.need] }}</td>
        <td>{{ c.format }}</td>
        <td class="sub">{{ c.names.slice(1).join('、') }}</td>
      </tr>
    </tbody>
  </table>
</template>
