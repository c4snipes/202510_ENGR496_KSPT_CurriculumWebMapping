<!--
  @component Tabs — Simple horizontal tab bar

  Renders a row of tab buttons with an active underline indicator.
  Used by Overview for switching between "By Accreditation Standard"
  and "By Course" views.
-->
<script lang="ts">
  interface Props {
    tabs?: string[];
    selectedTab?: string;
    onTabChange?: (tab: string) => void;
  }

  let { tabs = [], selectedTab = '', onTabChange }: Props = $props();
</script>

<div class="tabs" role="tablist">
  {#each tabs as tab}
    <button
      class="tab-btn"
      class:active={tab === selectedTab}
      onclick={() => onTabChange?.(tab)}
      role="tab"
      aria-selected={tab === selectedTab}
    >
      {tab}
    </button>
  {/each}
</div>

<style>
  .tabs {
    display: flex;
    gap: 0.5rem;
    border-bottom: 2px solid #e2e8f0;
    margin-bottom: 1rem;
    overflow-x: auto;
  }

  .tab-btn {
    padding: 0.6rem 1.25rem;
    border: none;
    background: none;
    cursor: pointer;
    font-size: 0.9rem;
    color: #64748b;
    border-bottom: 2px solid transparent;
    margin-bottom: -2px;
    white-space: nowrap;
    transition: color 0.2s, border-color 0.2s;
  }

  .tab-btn:hover {
    color: #1e293b;
  }

  .tab-btn.active {
    color: #3b82f6;
    border-bottom-color: #3b82f6;
    font-weight: 600;
  }
</style>
