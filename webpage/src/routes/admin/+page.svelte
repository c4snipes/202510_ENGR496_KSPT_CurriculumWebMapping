<!--
 * Admin Dashboard Page
 *
 * Admin-only page for managing application data.
 * Requires authentication and admin role.
 -->

<script lang="ts">
	import { onMount } from 'svelte';
	import { authStore } from '$lib/stores/auth';
	import { goto } from '$app/navigation';
	import DataEditor from '$lib/components/admin/DataEditor.svelte';
	import UserManagement from '$lib/components/admin/UserManagement.svelte';
	import AdminManagement from '$lib/components/admin/AdminManagement.svelte';

	let activeTab: 'data' | 'users' | 'admins' = 'data';

	onMount(() => {
		// Check authentication
		if (!$authStore.user) {
			goto('/');
			return;
		}

		// Check admin role
		if ($authStore.role !== 'admin') {
			alert('Access denied. Admin role required.');
			goto('/');
		}
	});
</script>

<svelte:head>
	<title>Admin Dashboard - KSPT</title>
</svelte:head>

<div class="admin-page">
	<div class="container">
		<header class="page-header">
			<h1>Admin Dashboard</h1>
			<p class="subtitle">Manage application data and user permissions</p>
		</header>

		<!-- Tab Navigation -->
		<div class="tabs">
			<button class="tab" class:active={activeTab === 'data'} onclick={() => (activeTab = 'data')}>
				Data Editor
			</button>
			<button
				class="tab"
				class:active={activeTab === 'users'}
				onclick={() => (activeTab = 'users')}
			>
				User Management
			</button>
			<button
				class="tab"
				class:active={activeTab === 'admins'}
				onclick={() => (activeTab = 'admins')}
			>
				Admin Management
			</button>
		</div>

		<!-- Tab Content -->
		<div class="tab-content">
			{#if activeTab === 'data'}
				<DataEditor />
			{:else if activeTab === 'users'}
				<UserManagement />
			{:else if activeTab === 'admins'}
				<AdminManagement />
			{/if}
		</div>
	</div>
</div>

<style>
	.admin-page {
		min-height: 100vh;
		background: #f9fafb;
		padding: 2rem 1rem;
	}

	.container {
		max-width: 1400px;
		margin: 0 auto;
	}

	.page-header {
		margin-bottom: 2rem;
	}

	.page-header h1 {
		font-size: 2rem;
		font-weight: 700;
		color: #111827;
		margin-bottom: 0.5rem;
	}

	.subtitle {
		color: #6b7280;
		font-size: 1rem;
	}

	.tabs {
		display: flex;
		gap: 0.5rem;
		border-bottom: 2px solid #e5e7eb;
		margin-bottom: 2rem;
	}

	.tab {
		padding: 0.75rem 1.5rem;
		background: transparent;
		border: none;
		border-bottom: 3px solid transparent;
		cursor: pointer;
		font-weight: 600;
		color: #6b7280;
		transition: all 0.2s;
		margin-bottom: -2px;
		font-size: 0.9375rem;
	}

	.tab:hover {
		color: #374151;
	}

	.tab.active {
		color: #3b82f6;
		border-bottom-color: #3b82f6;
	}

	.tab-content {
		animation: fadeIn 0.3s ease-in;
	}

	@keyframes fadeIn {
		from {
			opacity: 0;
			transform: translateY(10px);
		}
		to {
			opacity: 1;
			transform: translateY(0);
		}
	}
</style>
