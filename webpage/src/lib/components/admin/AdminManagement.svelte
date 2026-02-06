<!--
 * Admin Management Component
 *
 * Admin-only component for managing admin roles.
 * Features:
 * - List all admins with allowlist indicators
 * - Promote viewers to admin
 * - Demote admins to viewer (protected for allowlisted)
 * - Search users to promote
 -->

<script lang="ts">
	import { onMount } from 'svelte';
	import { authStore, isAllowlistedAdmin } from '$lib/stores/auth';
	import { getAdmins, getAllUsers, promoteToAdmin, demoteToViewer } from '$lib/services/adminService';
	import type { AdminUser } from '$lib/services/adminService';
	import { logger } from '$lib/utils/logger';
	import { Button } from '$lib/components/ui/button';
	import { Badge } from '$lib/components/ui/badge';
	import * as Dialog from '$lib/components/ui/dialog';
	import * as Table from '$lib/components/ui/table';
	import { toast } from '$lib/stores/toast.svelte';

	// State using Svelte 5 runes
	let admins = $state<AdminUser[]>([]);
	let allUsers = $state<AdminUser[]>([]);
	let loading = $state(true);
	let error = $state<string | null>(null);
	let searchQuery = $state('');
	let promoteDialogOpen = $state(false);
	let selectedUserToPromote = $state<AdminUser | null>(null);
	let actionInProgress = $state(false);

	// Derived values using Svelte 5 runes
	const nonAdminUsers = $derived(
		allUsers.filter((user) => user.role !== 'admin')
	);

	const filteredNonAdmins = $derived(
		nonAdminUsers.filter((user) =>
			user.email.toLowerCase().includes(searchQuery.toLowerCase())
		)
	);

	onMount(async () => {
		await loadData();
	});

	async function loadData() {
		loading = true;
		error = null;

		try {
			const [adminsData, usersData] = await Promise.all([
				getAdmins(),
				getAllUsers()
			]);

			admins = adminsData;
			allUsers = usersData;
			logger.info(`Loaded ${admins.length} admins and ${allUsers.length} total users`);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Failed to load data';
			logger.error('Error loading admin data:', err);
		} finally {
			loading = false;
		}
	}

	function openPromoteDialog(user: AdminUser) {
		selectedUserToPromote = user;
		promoteDialogOpen = true;
	}

	function closePromoteDialog() {
		promoteDialogOpen = false;
		selectedUserToPromote = null;
		searchQuery = '';
	}

	async function handlePromote() {
		if (!selectedUserToPromote) return;

		actionInProgress = true;
		try {
			await promoteToAdmin(selectedUserToPromote.uid);
			logger.info(`Promoted ${selectedUserToPromote.email} to admin`);

			// Reload data to refresh the list
			await loadData();
			closePromoteDialog();

			// Show success message
			toast.success(`Successfully promoted ${selectedUserToPromote.email} to admin`);
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Failed to promote user';
			toast.error(message);
			logger.error('Error promoting user:', err);
		} finally {
			actionInProgress = false;
		}
	}

	async function handleDemote(user: AdminUser) {
		// Prevent demoting yourself
		if (user.uid === $authStore.user?.uid) {
			toast.warning('You cannot demote yourself');
			return;
		}

		// Check if user is allowlisted
		if (isAllowlistedAdmin(user.email)) {
			toast.warning(`${user.email} is a permanent admin and cannot be demoted`);
			return;
		}

		if (!confirm(`Are you sure you want to demote ${user.email} from admin to viewer?`)) {
			return;
		}

		actionInProgress = true;
		try {
			await demoteToViewer(user.uid);
			logger.info(`Demoted ${user.email} to viewer`);

			// Reload data to refresh the list
			await loadData();

			toast.success(`Successfully demoted ${user.email} to viewer`);
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Failed to demote user';
			toast.error(message);
			logger.error('Error demoting user:', err);
		} finally {
			actionInProgress = false;
		}
	}

	function formatDate(dateString: string | null): string {
		if (!dateString) return 'Never';
		const date = new Date(dateString);
		return date.toLocaleDateString('en-US', {
			year: 'numeric',
			month: 'short',
			day: 'numeric'
		});
	}
</script>

<div class="admin-management">
	<div class="header">
		<div>
			<h2>Admin Management</h2>
			<p class="subtitle">Manage administrator roles and permissions</p>
		</div>
		<Button onclick={loadData} disabled={loading || actionInProgress}>
			↻ Refresh
		</Button>
	</div>

	<!-- Loading State -->
	{#if loading}
		<div class="loading">
			<div class="spinner"></div>
			<p>Loading admins...</p>
		</div>
	{/if}

	<!-- Error State -->
	{#if error && !loading}
		<div class="error">
			<p>⚠️ {error}</p>
			<Button onclick={loadData}>Retry</Button>
		</div>
	{/if}

	<!-- Admins Table -->
	{#if !loading && !error}
		<div class="actions-bar">
			<Button onclick={() => { promoteDialogOpen = true; }} disabled={actionInProgress}>
				+ Promote User to Admin
			</Button>
		</div>

		<Table.Root>
			<Table.Header>
				<Table.Row>
					<Table.Head>Email</Table.Head>
					<Table.Head>Display Name</Table.Head>
					<Table.Head>Status</Table.Head>
					<Table.Head>Last Sign In</Table.Head>
					<Table.Head>Actions</Table.Head>
				</Table.Row>
			</Table.Header>
			<Table.Body>
				{#each admins as admin (admin.uid)}
					{@const isAllowlisted = isAllowlistedAdmin(admin.email)}
					{@const isCurrentUser = admin.uid === $authStore.user?.uid}
					<Table.Row>
						<Table.Cell class="font-medium">
							{admin.email}
							{#if isCurrentUser}
								<Badge variant="default" class="ml-2">You</Badge>
							{/if}
						</Table.Cell>
						<Table.Cell>{admin.displayName || 'No name'}</Table.Cell>
						<Table.Cell>
							{#if isAllowlisted}
								<Badge variant="destructive">Permanent Admin</Badge>
							{:else}
								<Badge variant="secondary">Promoted Admin</Badge>
							{/if}
						</Table.Cell>
						<Table.Cell class="text-muted-foreground">
							{formatDate(admin.lastSignIn)}
						</Table.Cell>
						<Table.Cell>
							{#if isAllowlisted}
								<Button
									variant="ghost"
									size="sm"
									disabled
									title="Permanent admins cannot be demoted"
								>
									Protected
								</Button>
							{:else if isCurrentUser}
								<Button
									variant="ghost"
									size="sm"
									disabled
									title="You cannot demote yourself"
								>
									Demote
								</Button>
							{:else}
								<Button
									variant="destructive"
									size="sm"
									onclick={() => handleDemote(admin)}
									disabled={actionInProgress}
								>
									Demote to Viewer
								</Button>
							{/if}
						</Table.Cell>
					</Table.Row>
				{/each}
			</Table.Body>
		</Table.Root>

		<!-- Stats -->
		<div class="stats">
			<span>Total Admins: <strong>{admins.length}</strong></span>
			<span>
				Permanent: <strong>{admins.filter((a) => isAllowlistedAdmin(a.email)).length}</strong>
			</span>
			<span>
				Promoted: <strong>{admins.filter((a) => !isAllowlistedAdmin(a.email)).length}</strong>
			</span>
		</div>
	{/if}

	<!-- Promote Dialog -->
	<Dialog.Root open={promoteDialogOpen} onOpenChange={(open) => { promoteDialogOpen = open; }}>
		<Dialog.Content>
			<Dialog.Header>
				<Dialog.Title>Promote User to Admin</Dialog.Title>
				<Dialog.Description>
					Select a user to grant administrator privileges
				</Dialog.Description>
			</Dialog.Header>

			<div class="dialog-content">
				{#if selectedUserToPromote}
					<!-- Confirm promotion -->
					<div class="confirm-section">
						<p>Promote <strong>{selectedUserToPromote.email}</strong> to admin?</p>
						<p class="warning">
							This user will have full access to manage data, users, and settings.
						</p>
					</div>
				{:else}
					<!-- Search and select user -->
					<div class="search-section">
						<input
							type="search"
							bind:value={searchQuery}
							placeholder="Search users by email..."
							class="search-input"
						/>

						<div class="user-list">
							{#if filteredNonAdmins.length === 0}
								<p class="empty-message">
									{searchQuery ? 'No users found' : 'No non-admin users available'}
								</p>
							{:else}
								{#each filteredNonAdmins as user (user.uid)}
									<button
										class="user-item"
										onclick={() => openPromoteDialog(user)}
									>
										<div>
											<div class="user-email">{user.email}</div>
											<div class="user-name">{user.displayName || 'No name'}</div>
										</div>
										<Badge variant="secondary">{user.role}</Badge>
									</button>
								{/each}
							{/if}
						</div>
					</div>
				{/if}
			</div>

			<Dialog.Footer>
				{#if selectedUserToPromote}
					<Button variant="outline" onclick={closePromoteDialog} disabled={actionInProgress}>
						Cancel
					</Button>
					<Button onclick={handlePromote} disabled={actionInProgress}>
						{actionInProgress ? 'Promoting...' : 'Confirm Promotion'}
					</Button>
				{:else}
					<Button variant="outline" onclick={closePromoteDialog}>
						Close
					</Button>
				{/if}
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>
</div>

<style>
	.admin-management {
		background: white;
		border: 1px solid hsl(var(--border));
		border-radius: 0.5rem;
		padding: 1.5rem;
	}

	.header {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		margin-bottom: 1.5rem;
	}

	.header h2 {
		font-size: 1.5rem;
		font-weight: 600;
		margin-bottom: 0.25rem;
	}

	.subtitle {
		color: hsl(var(--muted-foreground));
		font-size: 0.875rem;
	}

	.actions-bar {
		margin-bottom: 1rem;
	}

	.loading,
	.error {
		text-align: center;
		padding: 2rem;
	}

	.spinner {
		width: 2rem;
		height: 2rem;
		border: 3px solid hsl(var(--muted));
		border-top-color: hsl(var(--primary));
		border-radius: 50%;
		animation: spin 1s linear infinite;
		margin: 0 auto 1rem;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	.error {
		color: hsl(var(--destructive));
	}

	.stats {
		display: flex;
		gap: 2rem;
		padding: 1rem;
		background: hsl(var(--muted));
		border-radius: 0.375rem;
		font-size: 0.875rem;
		color: hsl(var(--muted-foreground));
		margin-top: 1rem;
	}

	.stats strong {
		color: hsl(var(--foreground));
	}

	.dialog-content {
		margin: 1rem 0;
	}

	.confirm-section p {
		margin-bottom: 0.75rem;
	}

	.warning {
		color: hsl(var(--muted-foreground));
		font-size: 0.875rem;
	}

	.search-section {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.search-input {
		width: 100%;
		padding: 0.5rem;
		border: 1px solid hsl(var(--border));
		border-radius: 0.375rem;
		font-size: 0.875rem;
	}

	.user-list {
		max-height: 300px;
		overflow-y: auto;
		border: 1px solid hsl(var(--border));
		border-radius: 0.375rem;
	}

	.user-item {
		width: 100%;
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 0.75rem;
		border: none;
		border-bottom: 1px solid hsl(var(--border));
		background: white;
		cursor: pointer;
		text-align: left;
	}

	.user-item:last-child {
		border-bottom: none;
	}

	.user-item:hover {
		background: hsl(var(--muted));
	}

	.user-email {
		font-weight: 500;
		font-size: 0.875rem;
	}

	.user-name {
		font-size: 0.75rem;
		color: hsl(var(--muted-foreground));
	}

	.empty-message {
		text-align: center;
		padding: 2rem;
		color: hsl(var(--muted-foreground));
	}
</style>
