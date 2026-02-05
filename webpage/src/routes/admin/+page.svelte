<!--
 * Admin Page
 *
 * Admin-only page for managing application data.
 * Requires authentication and admin role.
 -->

<script lang="ts">
	import { browser } from '$app/environment';
	import { authStore } from '$lib/stores/auth';
	import { goto } from '$app/navigation';
	import DataEditor from '$lib/components/admin/DataEditor.svelte';
	import UserManagement from '$lib/components/admin/UserManagement.svelte';
	import AuditLog from '$lib/components/admin/AuditLog.svelte';
	import StandardsMapping from '$lib/components/admin/StandardsMapping.svelte';

	let activeTab: 'data' | 'users' | 'audit' | 'mapping' = $state('data');

	// Reactive auth check - only runs in browser, waits for loading to complete
	$effect(() => {
		if (browser && !$authStore.loading) {
			if (!$authStore.user) {
				goto('/');
			} else if ($authStore.role !== 'admin') {
				alert('Access denied. Admin role required.');
				goto('/');
			}
		}
	});
</script>

<svelte:head>
	<title>Admin - KSPT</title>
</svelte:head>

{#if $authStore.loading}
	<div class="admin-page">
		<div class="container">
			<p class="loading-text">Loading...</p>
		</div>
	</div>
{:else if $authStore.role === 'admin'}
	<div class="admin-page">
		<div class="container">
			<header class="page-header">
				<div class="header-content">
					<img src="/uindy-logo.png" alt="UIndy Logo" class="header-logo" />
					<div>
						<h1>KSPT Admin</h1>
						<p class="subtitle">Manage CAPTE accreditation data and user permissions</p>
					</div>
				</div>
			</header>

			<!-- Tab Navigation -->
			<div class="tabs">
				<button
					class="tab"
					class:active={activeTab === 'data'}
					onclick={() => (activeTab = 'data')}
				>
					<svg class="tab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M4 7v10c0 2.21 3.582 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.582 4 8 4s8-1.79 8-4M4 7c0-2.21 3.582-4 8-4s8 1.79 8 4m0 5c0 2.21-3.582 4-8 4s-8-1.79-8-4"
						/>
					</svg>
					Data Editor
				</button>
				<button
					class="tab"
					class:active={activeTab === 'users'}
					onclick={() => (activeTab = 'users')}
				>
					<svg class="tab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z"
						/>
					</svg>
					User Management
				</button>
				<button
					class="tab"
					class:active={activeTab === 'audit'}
					onclick={() => (activeTab = 'audit')}
				>
					<svg class="tab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01"
						/>
					</svg>
					Audit Log
				</button>
				<button
					class="tab"
					class:active={activeTab === 'mapping'}
					onclick={() => (activeTab = 'mapping')}
				>
					<svg class="tab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1"
						/>
					</svg>
					Mapping
				</button>
			</div>

			<!-- Tab Content -->
			<div class="tab-content">
				{#if activeTab === 'data'}
					<DataEditor />
				{:else if activeTab === 'users'}
					<UserManagement />
				{:else if activeTab === 'audit'}
					<AuditLog />
				{:else if activeTab === 'mapping'}
					<StandardsMapping />
				{/if}
			</div>
		</div>
	</div>
{/if}

<style>
	.loading-text {
		text-align: center;
		color: #6b7280;
		font-size: 1rem;
		padding: 4rem 0;
	}

	.admin-page {
		min-height: 100vh;
		padding: 2rem 1rem;
		position: relative;
		background: #f8f9fa;
	}

	.admin-page::before {
		content: '';
		position: fixed;
		top: 0;
		left: 0;
		right: 0;
		bottom: 0;
		background:
			linear-gradient(180deg, rgba(255, 255, 255, 0.75) 0%, rgba(248, 249, 250, 0.9) 100%),
			url('/uindy-building-bg.jpg');
		background-size: cover;
		background-position: center top;
		background-attachment: fixed;
		z-index: -1;
		pointer-events: none;
	}

	.container {
		max-width: 1400px;
		margin: 0 auto;
	}

	.page-header {
		margin-bottom: 2rem;
		background: linear-gradient(135deg, #9e1b32 0%, #6b1220 100%);
		padding: 2rem;
		border-radius: 1rem;
		color: white;
		box-shadow: 0 10px 40px rgba(158, 27, 50, 0.3);
	}

	.header-content {
		display: flex;
		align-items: center;
		gap: 1.5rem;
	}

	.header-logo {
		width: 80px;
		height: auto;
		background: white;
		padding: 0.5rem;
		border-radius: 0.5rem;
	}

	.page-header h1 {
		font-size: 2rem;
		font-weight: 700;
		color: white;
		margin-bottom: 0.5rem;
	}

	.subtitle {
		color: rgba(255, 255, 255, 0.85);
		font-size: 1rem;
	}

	.tabs {
		display: flex;
		gap: 0.5rem;
		background: white;
		padding: 0.5rem;
		border-radius: 0.75rem;
		margin-bottom: 2rem;
		box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1);
		flex-wrap: wrap;
	}

	.tab {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.75rem 1.25rem;
		background: transparent;
		border: none;
		border-radius: 0.5rem;
		cursor: pointer;
		font-weight: 600;
		color: #6b7280;
		transition: all 0.2s;
		font-size: 0.9375rem;
	}

	.tab:hover {
		background: #f3f4f6;
		color: #374151;
	}

	.tab.active {
		background: linear-gradient(135deg, #9e1b32 0%, #c41e3a 100%);
		color: white;
		box-shadow: 0 4px 12px rgba(158, 27, 50, 0.4);
	}

	.tab-icon {
		width: 1.25rem;
		height: 1.25rem;
		flex-shrink: 0;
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

	@media (max-width: 640px) {
		.page-header {
			padding: 1.5rem;
		}

		.page-header h1 {
			font-size: 1.5rem;
		}

		.tabs {
			flex-direction: column;
		}

		.tab {
			justify-content: center;
		}
	}
</style>
