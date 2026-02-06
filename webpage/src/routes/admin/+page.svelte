<script lang="ts">
  import { authStore, signInWithGoogle } from '$lib/stores/auth';
  import { goto } from '$app/navigation';
  import Tabs from '$lib/components/Tabs.svelte';
  import DataEditor from '$lib/components/admin/DataEditor.svelte';
  import StandardsMapping from '$lib/components/admin/StandardsMapping.svelte';
  import KeyAlertsPanel from '$lib/components/admin/KeyAlertsPanel.svelte';
  import AuditLog from '$lib/components/admin/AuditLog.svelte';
  import '$lib/components/admin/admin.css';

  let activeTab = $state('data');
  const adminTabs = [
    { id: 'data', label: 'Data Editor' },
    { id: 'standards', label: 'Standards Mapping' },
    { id: 'alerts', label: 'Key Alerts' },
    { id: 'audit', label: 'Audit Log' }
  ];

  let tabLabels = $derived(adminTabs.map(t => t.label));
  let selectedTabLabel = $derived(adminTabs.find(t => t.id === activeTab)?.label ?? 'Data Editor');

  let signInAttempted = $state(false);

  function handleTabChange(label: string) {
    const tab = adminTabs.find(t => t.label === label);
    if (tab) activeTab = tab.id;
  }

  // Auto-trigger sign-in when auth finishes loading and no user is found
  $effect(() => {
    if (!$authStore.loading && !$authStore.user && !signInAttempted) {
      signInAttempted = true;
      signInWithGoogle().catch(() => {});
    }
  });

  // Redirect non-admin users back to home
  $effect(() => {
    if (!$authStore.loading && $authStore.user && $authStore.role !== 'admin') {
      goto('/');
    }
  });
</script>

{#if $authStore.loading || (!$authStore.user && !signInAttempted)}
  <div class="flex items-center justify-center py-20">
    <p class="text-gray-500">Signing in...</p>
  </div>
{:else if !$authStore.user}
  <div class="flex items-center justify-center py-20">
    <div class="text-center space-y-4">
      <h2 class="text-2xl font-bold text-gray-800">Admin Sign In Required</h2>
      <p class="text-gray-500">Please sign in with your admin account.</p>
      <button
        class="inline-flex items-center gap-2 rounded-md bg-[#a51d36] px-6 py-3 text-white font-medium hover:bg-[#8a1829] transition-colors"
        onclick={() => { signInAttempted = false; }}
      >
        Retry Sign In
      </button>
    </div>
  </div>
{:else if $authStore.role !== 'admin'}
  <div class="flex items-center justify-center py-20">
    <div class="text-center space-y-4">
      <h2 class="text-2xl font-bold text-gray-800">Access Denied</h2>
      <p class="text-gray-500">You do not have admin privileges.</p>
      <a href="/" class="inline-block rounded-md bg-gray-200 px-6 py-3 font-medium hover:bg-gray-300 transition-colors">Back to Home</a>
    </div>
  </div>
{:else}
<div class="admin-layout">
  <header class="admin-header">
    <h1>Admin Dashboard</h1>
    <a href="/" class="back-btn">
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
      Back to Standards
    </a>
  </header>

  <div class="admin-tabs">
    <Tabs tabs={tabLabels} selectedTab={selectedTabLabel} onTabChange={handleTabChange} />
  </div>

  <main class="admin-content">
    {#if activeTab === 'data'}
      <DataEditor />
    {:else if activeTab === 'standards'}
      <StandardsMapping />
    {:else if activeTab === 'alerts'}
      <KeyAlertsPanel />
    {:else if activeTab === 'audit'}
      <AuditLog />
    {/if}
  </main>
</div>
{/if}

<style>
  .admin-layout {
    max-width: 1200px;
    margin: 0 auto;
    padding: 1.5rem 2rem 2rem;
  }

  .admin-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 1.5rem;
  }

  .admin-header h1 {
    font-size: 1.75rem;
    font-weight: 700;
    color: #1e293b;
  }

  .back-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.5rem 1rem;
    background: #f1f5f9;
    color: #3b82f6;
    border-radius: 6px;
    text-decoration: none;
    font-size: 0.875rem;
    font-weight: 500;
    transition: background 0.15s, color 0.15s;
  }

  .back-btn:hover {
    background: #e2e8f0;
    color: #2563eb;
  }

  .admin-tabs {
    margin-bottom: 1rem;
  }

  .admin-content {
    background: white;
    border-radius: 8px;
    box-shadow: 0 1px 3px rgba(0,0,0,0.1);
    padding: 1.5rem;
  }
</style>
