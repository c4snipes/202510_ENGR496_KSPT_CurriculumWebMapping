<!--
 * User Management Component
 *
 * Admin-only component for managing user roles and access.
 * Features:
 * - List all users with current roles
 * - Change user roles (admin/viewer)
 * - Change user status (active/inactive/suspended/pending)
 * - Delete users
 * - View user metadata (email verified, last sign-in, etc.)
 -->

<script lang="ts">
	import { onMount } from 'svelte';
	import { authStore } from '$lib/stores/auth';
	import { logger } from '$lib/utils/logger';
	import { Button } from '$lib/components/ui/button';
	// Badge removed — shadcn theme tokens (--destructive, --secondary) are undefined,
	// causing invisible white text. Using explicit styled spans instead.
	import * as Table from '$lib/components/ui/table';
	import Pagination from '$lib/components/ui/Pagination.svelte';
	import { toast } from '$lib/stores/toast.svelte';
	import { fetchFromAPI } from '$lib/api';

	interface User {
		uid: string;
		email?: string;
		displayName?: string;
		role: 'admin' | 'viewer';
		status: 'active' | 'inactive';
		emailVerified: boolean;
		disabled: boolean;
		createdAt: string;
		lastSignIn: string | null;
	}

	// State using Svelte 5 runes
	let users = $state<User[]>([]);
	let loading = $state(true);
	let error = $state<string | null>(null);
	let searchQuery = $state('');
	let filterRole = $state<'all' | 'admin' | 'viewer'>('all');

	let showAddUserModal = $state(false);
	let addUserForm = $state({ email: '', role: 'viewer' as 'admin' | 'viewer' });
	let addUserError = $state('');

	// Track which user is being edited
	let editingUserId = $state<string | null>(null);
	let selectedRole = $state<'admin' | 'viewer'>('viewer');
	let actionInProgress = $state(false);

	// Confirmation dialog state
	let confirmingUser = $state<User | null>(null);
	let confirmText = $state('');
	let confirmingRole = $state<'admin' | 'viewer'>('viewer');

	// Pagination state
	let currentPage = $state(1);
	let itemsPerPage = $state(10);

	// Derived values using Svelte 5 runes
	const filteredUsers = $derived(
		users.filter((user) => {
			const normalizedQuery = searchQuery.toLowerCase();
			const emailText = String(user.email || '').toLowerCase();
			const displayNameText = String(user.displayName || '').toLowerCase();
			const matchesSearch =
				emailText.includes(normalizedQuery) || displayNameText.includes(normalizedQuery);
			const matchesRole = filterRole === 'all' || user.role === filterRole;
			return matchesSearch && matchesRole;
		})
	);

	// Paginated users from filtered list
	const paginatedUsers = $derived(
		filteredUsers.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage)
	);

	// Stats derived from users
	const stats = $derived({
		total: users.length,
		admins: users.filter((u) => u.role === 'admin').length,
		viewers: users.filter((u) => u.role === 'viewer').length
	});

	// Reset to first page when filters change
	$effect(() => {
		// These dependencies are tracked
		searchQuery;
		filterRole;
		// Reset page
		currentPage = 1;
	});

	onMount(async () => {
		await loadUsers();
	});

	async function loadUsers() {
		loading = true;
		error = null;

		try {
			const data = await fetchFromAPI<{ users: User[] }>('/admin/users');
			users = data.users;
			logger.info(`Loaded ${users.length} users`);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Failed to load users';
			logger.error('Error loading users:', err);
		} finally {
			loading = false;
		}
	}

	function startEditing(user: User) {
		editingUserId = user.uid;
		selectedRole = user.role;
	}

	function getUserLabel(user: Pick<User, 'email' | 'displayName' | 'uid'>): string {
		return String(user.email || user.displayName || user.uid || 'this user');
	}

	function cancelEditing() {
		editingUserId = null;
	}

	function saveRole(user: User) {
		if (selectedRole === user.role) {
			editingUserId = null;
			return;
		}
		confirmingUser = user;
		confirmingRole = selectedRole;
		confirmText = '';
	}

	function cancelConfirm() {
		confirmingUser = null;
		confirmText = '';
	}

	function openAddUserModal() {
	addUserForm = { email: '', role: 'viewer' };
	addUserError = '';
	showAddUserModal = true;
}

	async function submitAddUser() {
	if (!addUserForm.email.trim()) { addUserError = 'Email is required'; return; }
	try {
		const data = await fetchFromAPI<{ user: User }>('/admin/users', {
			method: 'POST',
			body: JSON.stringify({ email: addUserForm.email.trim(), role: addUserForm.role }),
		});
		users = [data.user, ...users];
		toast.success(`User ${getUserLabel(data.user)} created`);
		showAddUserModal = false;
	} catch (err) {
		addUserError = err instanceof Error ? err.message : 'Failed to create user';
	}
}

	async function executeRoleChange() {
		if (!confirmingUser || confirmText !== 'CONFIRM') return;

		actionInProgress = true;
		try {
			await fetchFromAPI(`/users/${confirmingUser.uid}/role`, {
				method: 'PUT',
				body: JSON.stringify({ role: confirmingRole })
			});

			users = users.map((u) =>
				u.uid === confirmingUser!.uid ? { ...u, role: confirmingRole } : u
			);

			editingUserId = null;
			logger.info(`Updated role for ${getUserLabel(confirmingUser)} to ${confirmingRole}`);
			toast.success(`Successfully updated role for ${getUserLabel(confirmingUser)} to ${confirmingRole}`);
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Failed to update role';
			toast.error(message);
			logger.error('Error updating role:', err);
		} finally {
			actionInProgress = false;
			confirmingUser = null;
			confirmText = '';
		}
	}

	async function deleteUser(user: User) {
		// Prevent self-deletion
		if (user.uid === $authStore.user?.uid) {
			toast.warning('You cannot delete your own account');
			return;
		}

		if (
			!confirm(
				`Are you sure you want to delete user ${getUserLabel(user)}?\n\nThis action cannot be undone!`
			)
		) {
			return;
		}

		actionInProgress = true;
		try {
			await fetchFromAPI(`/users/${user.uid}`, { method: 'DELETE' });

			// Remove from local state
			users = users.filter((u) => u.uid !== user.uid);
			logger.info(`Deleted user ${getUserLabel(user)}`);

			toast.success(`Successfully deleted user ${getUserLabel(user)}`);
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Failed to delete user';
			toast.error(message);
			logger.error('Error deleting user:', err);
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
			day: 'numeric',
			hour: '2-digit',
			minute: '2-digit'
		});
	}

	function getRoleBadgeClass(role: string): string {
		return role === 'admin' ? 'role-admin' : 'role-viewer';
	}
</script>

<div class="user-management">
	<div class="header">
		<div>
			<h2>User Management</h2>
			<p class="subtitle">Manage user roles and permissions</p>
		</div>
		<div style="display:flex;gap:0.5rem;">
		<Button onclick={openAddUserModal} disabled={loading}>Add User</Button>
		<Button onclick={loadUsers} disabled={loading}>
			<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
					d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/>
			</svg>
			Refresh
		</Button>
</div>
	</div>

	<!-- Controls -->
	<div class="controls">
		<input
			type="search"
			bind:value={searchQuery}
			placeholder="Search by email or name..."
			class="search-input"
		/>
		<select bind:value={filterRole} class="filter-select">
			<option value="all">All Roles</option>
			<option value="admin">Admins</option>
			<option value="viewer">Viewers</option>
		</select>
	</div>

	<!-- Loading State -->
	{#if loading}
		<div class="loading">
			<div class="spinner"></div>
			<p>Loading users...</p>
		</div>
	{/if}

	<!-- Error State -->
	{#if error && !loading}
		<div class="error">
			<p>⚠️ {error}</p>
			<Button onclick={loadUsers}>Retry</Button>
		</div>
	{/if}

	<!-- Users Table -->
	{#if !loading && !error}
		<div class="table-wrapper">
			<Table.Root>
				<Table.Header>
					<Table.Row>
						<Table.Head>User</Table.Head>
						<Table.Head>Email</Table.Head>
						<Table.Head>Role</Table.Head>
						<Table.Head>Status</Table.Head>
						<Table.Head>Email Verified</Table.Head>
						<Table.Head>Last Sign In</Table.Head>
						<Table.Head>Created</Table.Head>
						<Table.Head>Actions</Table.Head>
					</Table.Row>
				</Table.Header>
				<Table.Body>
					{#each paginatedUsers as user (user.uid ?? user.email)}
						{@const isCurrentUser = user.uid === $authStore.user?.uid}
						<Table.Row class={isCurrentUser ? 'current-user-row' : ''}>
							<!-- User Info -->
							<Table.Cell class="font-medium">
								{user.displayName || 'No name'}
								{#if isCurrentUser}
									<span class="role-badge role-you">You</span>
								{/if}
							</Table.Cell>

							<!-- Email -->
							<Table.Cell class="text-muted-foreground">{user.email || 'No email'}</Table.Cell>

							<!-- Role -->
							<Table.Cell>
								{#if editingUserId === user.uid}
									<select bind:value={selectedRole} class="inline-select">
										<option value="admin">Admin</option>
										<option value="viewer">Viewer</option>
									</select>
								{:else}
									<span class="role-badge {getRoleBadgeClass(user.role)}">
										{user.role || 'viewer'}
									</span>
								{/if}
							</Table.Cell>

							<!-- Status (automatic based on last sign-in) -->
							<Table.Cell>
								<span class="status-indicator" class:active={user.status === 'active'}>
									<span class="status-dot"></span>
									{user.status}
								</span>
							</Table.Cell>

							<!-- Email Verified -->
							<Table.Cell>
								{#if user.emailVerified}
									<span class="verified">✓ Yes</span>
								{:else}
									<span class="not-verified">✗ No</span>
								{/if}
							</Table.Cell>

							<!-- Last Sign In -->
							<Table.Cell class="text-muted-foreground text-sm">
								{formatDate(user.lastSignIn)}
							</Table.Cell>

							<!-- Created -->
							<Table.Cell class="text-muted-foreground text-sm">
								{formatDate(user.createdAt)}
							</Table.Cell>

							<!-- Actions -->
							<Table.Cell>
								<div class="actions">
									{#if editingUserId === user.uid}
										<Button size="sm" onclick={() => saveRole(user)} disabled={actionInProgress}>
											<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
												<path
													stroke-linecap="round"
													stroke-linejoin="round"
													stroke-width="2"
													d="M5 13l4 4L19 7"
												/>
											</svg>
											Save
										</Button>
										<Button
											size="sm"
											variant="outline"
											class="role-btn-outline"
											onclick={cancelEditing}
											disabled={actionInProgress}
										>
											Cancel
										</Button>
									{:else}
										<Button
											size="sm"
											variant="outline"
											class="role-btn-outline"
											onclick={() => startEditing(user)}
											disabled={actionInProgress}
											title="Edit user role"
										>
											<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
												<path
													stroke-linecap="round"
													stroke-linejoin="round"
													stroke-width="2"
													d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"
												/>
											</svg>
											Role
										</Button>

										<span class="delete-action"><Button
											size="sm"
											variant="destructive"
											onclick={() => deleteUser(user)}
											disabled={isCurrentUser || actionInProgress}
											title={isCurrentUser ? 'Cannot delete your own account' : 'Delete user'}
										>
											<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
												<path
													stroke-linecap="round"
													stroke-linejoin="round"
													stroke-width="2"
													d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
												/>
											</svg>
											Delete
										</Button></span>
									{/if}
								</div>
							</Table.Cell>
						</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
		</div>

		<!-- Empty State -->
		{#if filteredUsers.length === 0}
			<div class="empty-state">
				<p>No users found matching your search.</p>
			</div>
		{/if}

		<!-- Pagination -->
		{#if filteredUsers.length > 0}
			<Pagination
				totalItems={filteredUsers.length}
				{currentPage}
				{itemsPerPage}
				onPageChange={(page) => (currentPage = page)}
				onItemsPerPageChange={(size) => {
					itemsPerPage = size;
					currentPage = 1;
				}}
				pageSizeOptions={[10, 25, 50]}
			/>
		{/if}

		<!-- Stats -->
		<div class="stats">
			<span
				><strong>{stats.total}</strong> users ({stats.admins} admins, {stats.viewers} viewers)</span
			>
			{#if filteredUsers.length !== stats.total}
				<span class="filtered-count">Showing <strong>{filteredUsers.length}</strong></span>
			{/if}
		</div>
	{/if}

	<!-- Role Change Confirmation Dialog -->
	{#if confirmingUser}
		<div class="confirm-overlay" role="dialog" aria-modal="true">
			<div class="confirm-dialog">
				<h3>Confirm Role Change</h3>
				<p>
					Change <strong>{getUserLabel(confirmingUser)}</strong> from
					<span class="role-badge {getRoleBadgeClass(confirmingUser.role)}">{confirmingUser.role}</span>
					to
					<span class="role-badge {getRoleBadgeClass(confirmingRole)}">{confirmingRole}</span>?
				</p>
				<p class="confirm-instruction">Type <strong>CONFIRM</strong> to proceed:</p>
				<input
					type="text"
					bind:value={confirmText}
					placeholder="Type CONFIRM"
					class="confirm-input"
					onkeydown={(e) => { if (e.key === 'Enter' && confirmText === 'CONFIRM') executeRoleChange(); }}
				/>
				<div class="confirm-actions">
					<Button
						onclick={executeRoleChange}
						disabled={confirmText !== 'CONFIRM' || actionInProgress}
					>
						{#if actionInProgress}Updating...{:else}Change Role{/if}
					</Button>
					<Button variant="outline" class="role-btn-outline" onclick={cancelConfirm} disabled={actionInProgress}>
						Cancel
					</Button>
				</div>
			</div>
		</div>
	{/if}

	{#if showAddUserModal}
		<div class="confirm-overlay" role="dialog" aria-modal="true">
			<div class="confirm-dialog">
				<h3>Add New User</h3>

				<div style="margin-bottom:1rem;">
					<label style="display:block;font-size:0.875rem;margin-bottom:0.375rem;" for="new-email">Email</label>
					<input id="new-email" type="email" bind:value={addUserForm.email}
						placeholder="user@example.com" class="confirm-input" style="margin:0;font-family:inherit;letter-spacing:normal;"/>
				</div>

				<div style="margin-bottom:1rem;">
					<label style="display:block;font-size:0.875rem;margin-bottom:0.375rem;">Role</label>
					<select bind:value={addUserForm.role} class="filter-select" style="width:100%;">
						<option value="viewer">Viewer</option>
						<option value="admin">Admin</option>
					</select>
				</div>

				{#if addUserError}
					<p style="color:#dc2626;font-size:0.875rem;margin-bottom:0.75rem;">{addUserError}</p>
				{/if}

				<div class="confirm-actions">
					<Button onclick={submitAddUser}>Create User</Button>
					<Button variant="outline" class="role-btn-outline" onclick={() => showAddUserModal = false}>Cancel</Button>
				</div>
			</div>
		</div>
	{/if}
</div>

<style>
	.user-management {
		background: white;
		border: none;
		border-radius: 1rem;
		overflow: hidden;
		box-shadow:
			0 4px 6px -1px rgba(0, 0, 0, 0.1),
			0 2px 4px -1px rgba(0, 0, 0, 0.06);
	}

	.header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 1.5rem;
		background: linear-gradient(135deg, #3b82f6 0%, #1d4ed8 100%);
		color: white;
	}

	.header h2 {
		font-size: 1.5rem;
		font-weight: 600;
		margin-bottom: 0.25rem;
		color: white;
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	.header h2::before {
		content: '👥';
	}

	.subtitle {
		color: rgba(255, 255, 255, 0.85);
		font-size: 0.875rem;
	}

	.header :global(button) {
		background: rgba(255, 255, 255, 0.2) !important;
		border-color: rgba(255, 255, 255, 0.3) !important;
		color: white !important;
	}

	.header :global(button:hover) {
		background: rgba(255, 255, 255, 0.3) !important;
	}

	.icon {
		width: 1rem;
		height: 1rem;
		display: inline-block;
		vertical-align: middle;
		margin-right: 0.25rem;
	}

	.controls {
		display: flex;
		gap: 0.75rem;
		padding: 1rem 1.5rem;
		background: #f8fafc;
		border-bottom: 1px solid #e2e8f0;
	}

	.search-input {
		flex: 1;
		padding: 0.5rem;
		border: 1px solid hsl(var(--border));
		border-radius: 0.375rem;
		font-size: 0.875rem;
	}

	.search-input:focus {
		outline: none;
		border-color: #3b82f6;
		box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.2);
	}

	.filter-select {
		padding: 0.5rem;
		border: 1px solid hsl(var(--border));
		border-radius: 0.375rem;
		background: white;
		font-size: 0.875rem;
		cursor: pointer;
	}

	.table-wrapper {
		padding: 0 1.5rem;
	}

	.inline-select {
		padding: 0.25rem 0.5rem;
		border: 1px solid hsl(var(--border));
		border-radius: 0.25rem;
		font-size: 0.875rem;
	}

	.loading,
	.error {
		text-align: center;
		padding: 2rem;
	}

	.spinner {
		width: 2rem;
		height: 2rem;
		border: 3px solid #e5e7eb;
		border-top-color: #3b82f6;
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
		color: #dc2626;
	}

	.verified {
		color: hsl(142.1 76.2% 36.3%);
		font-weight: 500;
	}

	.not-verified {
		color: #dc2626;
	}

	/* Discord-style status indicator */
	.status-indicator {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		font-size: 0.875rem;
		color: #6b7280;
		text-transform: capitalize;
	}

	.status-indicator.active {
		color: #22c55e;
	}

	.status-dot {
		width: 0.5rem;
		height: 0.5rem;
		border-radius: 50%;
		background: #9ca3af;
	}

	.status-indicator.active .status-dot {
		background: #22c55e;
	}

	.actions {
		display: flex;
		gap: 0.5rem;
		flex-wrap: wrap;
	}

	.empty-state {
		text-align: center;
		padding: 2rem;
		color: #6b7280;
	}

	.stats {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 1rem 1.5rem;
		background: linear-gradient(135deg, #f0f9ff 0%, #e0f2fe 100%);
		font-size: 0.875rem;
		color: #0369a1;
		border-top: 1px solid #bae6fd;
	}

	.stats strong {
		color: #0c4a6e;
	}

	.filtered-count {
		color: #0284c7;
		font-weight: 600;
	}

	:global(.current-user-row) {
		background: rgba(59, 130, 246, 0.05) !important;
	}

	:global(.current-user-row:hover) {
		background: rgba(59, 130, 246, 0.1) !important;
	}

	/* Ensure outline buttons are legible in the table */
	.actions :global(button) {
		border-color: #3b82f6 !important;
		color: #1d4ed8 !important;
		background: #eff6ff !important;
		font-weight: 500 !important;
	}

	.actions :global(button:hover:not(:disabled)) {
		background: #dbeafe !important;
		color: #1e40af !important;
	}

	/* Role badges — explicit colors since shadcn theme tokens are undefined */
	.role-badge {
		display: inline-flex;
		padding: 0.125rem 0.5rem;
		border-radius: 9999px;
		font-size: 0.75rem;
		font-weight: 500;
		line-height: 1.25rem;
	}
	.role-admin { background: #fee2e2; color: #dc2626; }
	.role-viewer { background: #e5e7eb; color: #374151; }
	.role-you { background: #dbeafe; color: #2563eb; margin-left: 0.5rem; }

	/* Keep destructive (delete) buttons red */
	.delete-action :global(button) {
		border-color: #ef4444 !important;
		color: #dc2626 !important;
		background: #fef2f2 !important;
	}

	.delete-action :global(button:hover:not(:disabled)) {
		background: #fee2e2 !important;
		color: #b91c1c !important;
	}

	/* Confirmation dialog */
	.confirm-overlay {
		position: fixed;
		inset: 0;
		background: rgba(0, 0, 0, 0.5);
		display: flex;
		align-items: center;
		justify-content: center;
		z-index: 50;
	}

	.confirm-dialog {
		background: white;
		border-radius: 0.75rem;
		padding: 1.5rem;
		max-width: 28rem;
		width: 90%;
		box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.25);
	}

	.confirm-dialog h3 {
		font-size: 1.125rem;
		font-weight: 600;
		margin-bottom: 0.75rem;
		color: #111827;
	}

	.confirm-dialog p {
		font-size: 0.875rem;
		color: #4b5563;
		margin-bottom: 0.5rem;
	}

	.confirm-instruction {
		margin-top: 1rem;
	}

	.confirm-input {
		width: 100%;
		padding: 0.5rem 0.75rem;
		border: 2px solid #e5e7eb;
		border-radius: 0.375rem;
		font-size: 0.875rem;
		margin-top: 0.5rem;
		margin-bottom: 1rem;
		font-family: monospace;
		letter-spacing: 0.05em;
	}

	.confirm-input:focus {
		outline: none;
		border-color: #3b82f6;
		box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.2);
	}

	.confirm-actions {
		display: flex;
		gap: 0.5rem;
		justify-content: flex-end;
	}
</style>
