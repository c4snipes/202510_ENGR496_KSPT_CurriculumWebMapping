<script lang="ts">
  // Explicitly type the alerts prop to fix “type 'never'” errors
  export let alerts: { value: number; label: string }[] = [];
</script>

<section class="flex flex-wrap justify-center gap-5 my-6">
  {#each alerts as alert}
    <div
      class="bg-[#a51d36] text-white font-bold text-center rounded-xl shadow-md px-6 py-4 w-32"
    >
      <div class="text-2xl">{alert.value}</div>
      <span class="block text-sm font-normal">{alert.label}</span>
    </div>
  {/each}
</section>
