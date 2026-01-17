<script lang="ts">
  import { createEventDispatcher } from "svelte";
  import { isMobile } from "$lib/stores/viewport";

  export let objectives: any[] = [];
  export let courseIndex: number;
  export let isExpanded: boolean = false;
  export let tooltipLimit: number | null = 5;
  export let isTooltipOpen: boolean = false;

  const dispatch = createEventDispatcher<{
    toggleExpand: { courseIndex: number };
    toggleTooltip: { courseIndex: number };
  }>();

  // Computed - disable tooltips on mobile, always use expand/collapse
  $: useTooltip = !$isMobile && (tooltipLimit === null || objectives.length <= tooltipLimit);

  // Helpers - shorter preview on mobile
  function preview(s: string, limit = $isMobile ? 80 : 220) {
    if (!s) return "—";
    return s.length > limit ? s.slice(0, limit) + "..." : s;
  }

  function getObjectiveText(obj: any): string {
    if (typeof obj === "string") return obj;
    return obj?.objective_text ?? obj?.text ?? "—";
  }

  function handleToggleExpand() {
    dispatch("toggleExpand", { courseIndex });
  }

  function handleToggleTooltip() {
    dispatch("toggleTooltip", { courseIndex });
  }

  function handleTooltipKeydown(event: KeyboardEvent) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      handleToggleTooltip();
    } else if (event.key === "Escape") {
      dispatch("toggleTooltip", { courseIndex: -1 }); // Signal to close
    }
  }
</script>

<td class="p-1.5 md:p-3 text-[10px] md:text-sm text-gray-800">
  {#if Array.isArray(objectives) && objectives.length}
    {#if objectives.length === 1}
      <!-- Single objective: just show it -->
      {preview(getObjectiveText(objectives[0]))}
    {:else if useTooltip}
      <!-- Small list: show first + tooltip for rest -->
      {preview(getObjectiveText(objectives[0]))}
      <span class="tooltip-wrapper" class:tooltip-open={isTooltipOpen}>
        <button
          type="button"
          class="text-gray-500 hover:text-[#a51d36] hover:underline cursor-pointer ml-1"
          aria-label="Show all {objectives.length} objectives"
          aria-expanded={isTooltipOpen}
          on:click={handleToggleTooltip}
          on:keydown={handleTooltipKeydown}
        >
          (+{objectives.length - 1} more)
        </button>
        <div class="tooltip-content" role="tooltip">
          <ul class="list-disc pl-4 space-y-1">
            {#each objectives.slice(1) as obj}
              <li>{preview(getObjectiveText(obj), 150)}</li>
            {/each}
          </ul>
        </div>
      </span>
    {:else}
      <!-- Large list: use expand/collapse -->
      {#if isExpanded}
        <ul class="list-disc pl-4 space-y-1">
          {#each objectives as obj}
            <li>{getObjectiveText(obj)}</li>
          {/each}
        </ul>
        <button
          type="button"
          class="mt-2 text-[#a51d36] text-xs hover:underline inline-flex items-center gap-1"
          on:click={handleToggleExpand}
          aria-expanded={true}
          aria-label="Collapse objectives list"
        >
          <span aria-hidden="true">▲</span> Show less
        </button>
      {:else}
        {preview(getObjectiveText(objectives[0]))}
        <button
          type="button"
          class="text-[#a51d36] text-xs hover:underline inline-flex items-center gap-1 ml-1"
          on:click={handleToggleExpand}
          aria-expanded={false}
          aria-label="Expand to show all {objectives.length} objectives"
        >
          <span aria-hidden="true">▼</span> (+{objectives.length - 1} more)
        </button>
      {/if}
    {/if}
  {:else}
    —
  {/if}
</td>

<style>
  /* Tooltip styles */
  .tooltip-wrapper {
    position: relative;
    display: inline;
  }

  .tooltip-content {
    visibility: hidden;
    opacity: 0;
    position: absolute;
    /* Position from right to prevent overflow on right edge of viewport */
    right: 0;
    top: 100%;
    z-index: 50;
    min-width: 200px;
    max-width: min(400px, 90vw);
    padding: 0.5rem;
    background: white;
    border: 1px solid #e5e7eb;
    border-radius: 0.5rem;
    box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.1), 0 4px 6px -2px rgba(0, 0, 0, 0.05);
    font-size: 0.75rem;
    color: #374151;
    transition: opacity 0.2s ease, visibility 0.2s ease;
  }

  @media (min-width: 768px) {
    .tooltip-content {
      min-width: 250px;
      max-width: 400px;
      padding: 0.75rem;
      font-size: 0.875rem;
    }
  }

  /* Only show tooltip via click/keyboard (not hover) to avoid confusing UX */
  .tooltip-wrapper:focus-within .tooltip-content,
  .tooltip-wrapper.tooltip-open .tooltip-content {
    visibility: visible;
    opacity: 1;
  }
</style>
