<script lang="ts">
  import { createEventDispatcher } from "svelte";

  export let standard: any;
  export let globalIndex: number;
  export let isExpanded: boolean = false;

  const dispatch = createEventDispatcher<{
    toggleExpand: { globalIndex: number };
  }>();

  // Internal state for height detection
  let needsButton = false;

  // Helpers
  const text = (v: any, fallback = "—") =>
    v === null || v === undefined || v === "" ? fallback : v;

  function formatDescription(text: string): string {
    if (!text) return "—";
    // Add line break before bullet points (• and ●) if not already present
    // Then add indentation (4 spaces) to the bullet point line
    let formatted = text.replace(/([^\n])([•●])/g, "$1\n    $2");
    return formatted;
  }

  function checkHeight(node: HTMLElement) {
    // Check if content is taller than 4 lines (~96px)
    needsButton = node.scrollHeight > 96;
  }

  function handleToggleExpand() {
    dispatch("toggleExpand", { globalIndex });
  }

  // Computed
  $: fullText = text(standard.description ?? standard.objective_text);
  $: code = text(standard.id ?? standard.code);
</script>

<tr class="border-b align-top hover:bg-gray-50">
  <td class="p-2 md:p-3 font-semibold text-[#a51d36] whitespace-nowrap text-xs md:text-sm">
    {code}
  </td>

  <td class="p-2 md:p-3 text-sm md:text-base text-gray-900 leading-relaxed">
    <div
      class="whitespace-pre-wrap break-words overflow-hidden transition-all duration-300"
      class:max-h-24={!isExpanded}
      class:line-clamp-none={isExpanded}
      style={!isExpanded ? "display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical;" : ""}
      use:checkHeight
    >
      {@html formatDescription(fullText).replace(/\n/g, "<br>").replace(/    /g, "&nbsp;&nbsp;&nbsp;&nbsp;")}
    </div>

    <!-- Only show button if content overflows -->
    {#if needsButton}
      <button
        type="button"
        class="mt-3 text-[#a51d36] text-xs hover:underline inline-flex items-center gap-1"
        on:click={handleToggleExpand}
        aria-expanded={isExpanded}
        aria-label={isExpanded ? "Show less of description" : "Show more of description"}
      >
        {#if isExpanded}
          <span aria-hidden="true">▲</span> Show less
        {:else}
          <span aria-hidden="true">▼</span> Show more
        {/if}
      </button>
    {/if}
  </td>
</tr>
