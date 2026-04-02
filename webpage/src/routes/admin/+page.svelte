<script lang="ts">
  import { authStore } from '$lib/stores/auth';
  import { goto } from '$app/navigation';
  import Tabs from '$lib/components/Tabs.svelte';
  import DataEditor from '$lib/components/admin/DataEditor.svelte';
  import StandardsMapping from '$lib/components/admin/StandardsMapping.svelte';
  import AuditLog from '$lib/components/admin/AuditLog.svelte';
  import UserManagement from '$lib/components/admin/UserManagement.svelte';
  import '$lib/components/admin/admin.css';
  import './admin-page.css';
  import { getAdminNav, setAdminNav } from '$lib/stores/adminNav.svelte';

  let activeTab = $state('data');

  const adminTabs = [
    { id: 'data', label: 'Data Editor' },
    { id: 'standards', label: 'Standards Mapping' },
    { id: 'users', label: 'User Management' },
    { id: 'audit', label: 'Audit Log' }
  ];

  let tabLabels = $derived(adminTabs.map(t => t.label));
  let selectedTabLabel = $derived(adminTabs.find(t => t.id === activeTab)?.label ?? 'Data Editor');

  function handleTabChange(label: string) {
    const tab = adminTabs.find(t => t.label === label);
    if (tab) activeTab = tab.id;
  }

  // Redirect non-admin users back to home
  $effect(() => {
    if (!$authStore.loading && $authStore.user && $authStore.role !== 'admin') {
      goto('/');
    }
  });

  // Watch for cross-component navigation from KeyAlertsPanel (e.g., DataEditor → Standards Mapping)
  // Consume the signal once then clear it so the user can navigate away freely
  $effect(() => {
    const nav = getAdminNav();
    if (nav) {
      activeTab = 'standards';
      setAdminNav(null);
    }
  });
</script>

{#if $authStore.loading}
  <div class="flex items-center justify-center py-20">
    <p class="text-gray-500">Loading...</p>
  </div>
{:else if !$authStore.user}
  <div class="flex items-center justify-center py-20">
    <div class="text-center space-y-4">
      <h2 class="text-2xl font-bold text-gray-800">Admin Sign In Required</h2>
      <p class="text-gray-500">Please sign in with your admin account using the button above.</p>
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
    <div class="admin-header-actions">
      <a href="/" class="back-btn">
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
        Back to Standards
      </a>
    </div>
  </header>

  <div class="admin-tabs">
    <Tabs tabs={tabLabels} selectedTab={selectedTabLabel} onTabChange={handleTabChange} />
  </div>

  <main class="admin-content">
    {#if activeTab === 'data'}
      <DataEditor />
    {:else if activeTab === 'standards'}
      <StandardsMapping />
    {:else if activeTab === 'audit'}
      <AuditLog />
    {:else if activeTab === 'users'}
      <UserManagement />
    {/if}
  </main>
</div>
{/if}
