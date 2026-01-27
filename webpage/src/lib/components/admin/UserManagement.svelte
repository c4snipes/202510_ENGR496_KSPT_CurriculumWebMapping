<!--
 * User Management Component
 *
 * Admin-only component for managing user roles and access.
 * Features:
 * - List all users with current roles
 * - Change user roles (admin/viewer)
 * - Delete users
 * - View user metadata (email verified, last sign-in, etc.)
 -->

<script lang="ts">
	import { onMount } from 'svelte';
	import { authStore } from '$lib/stores/auth';
	import { logger } from '$lib/utils/logger';

	interface User {
		uid: string;
		email: string;
		displayName?: string;
		role: 'admin' | 'viewer';
		status: 'active' | 'inactive' | 'suspended' | 'pending';
		emailVerified: boolean;
		disabled: boolean;
		createdAt: string;
		lastSignIn: string | null;
	}

	let users: User[] = [];
	let loading = true;
	let error: string | null = null;
	let searchQuery = '';
	let filterRole: 'all' | 'admin' | 'viewer' = 'all';
	let filterStatus: 'all' | 'active' | 'inactive' | 'suspended' | 'pending' = 'all';

	// Track which user is being edited
	let editingUserId: string | null = null;
	let selectedRole: 'admin' | 'viewer' = 'viewer';
	let editingStatusUserId: string | null = null;
	let selectedStatus: 'active' | 'inactive' | 'suspended' | 'pending' = 'active';

	// Filtered users based on search, role filter, and status filter
	$: filteredUsers = users.filter((user) => {
		const matchesSearch =
			user.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
			user.displayName?.toLowerCase().includes(searchQuery.toLowerCase());
		const matchesRole = filterRole === 'all' || user.role === filterRole;
		const matchesStatus = filterStatus === 'all' || user.status === filterStatus;
		return matchesSearch && matchesRole && matchesStatus;
	});

	onMount(async () => {
		await loadUsers();
	});

	async function loadUsers() {
		loading = true;
		error = null;

		try {
			const token = $authStore.token;
			if (!token) {
				throw new Error('Not authenticated');
			}

			const response = await fetch(
				'https://us-central1-engr49x-kspt.cloudfunctions.net/api/admin/users',
				{
					headers: {
						Authorization: `Bearer ${token}`
					}
				}
			);

			if (!response.ok) {
				const errorData = await response.json();
				throw new Error(errorData.message || 'Failed to load users');
			}

			const data = await response.json();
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

	function cancelEditing() {
		editingUserId = null;
	}

	function startEditingStatus(user: User) {
		editingStatusUserId = user.uid;
		selectedStatus = user.status;
	}

	function cancelEditingStatus() {
		editingStatusUserId = null;
	}

	async function saveRole(user: User) {
		try {
			const token = $authStore.token;
			if (!token) {
				throw new Error('Not authenticated');
			}

			const response = await fetch(
				`https://us-central1-engr49x-kspt.cloudfunctions.net/api/users/${user.uid}/role`,
				{
					method: 'PUT',
					headers: {
						'Content-Type': 'application/json',
						Authorization: `Bearer ${token}`
					},
					body: JSON.stringify({ role: selectedRole })
				}
			);

			if (!response.ok) {
				const errorData = await response.json();
				throw new Error(errorData.message || 'Failed to update role');
			}

			// Update local state
			users = users.map((u) => (u.uid === user.uid ? { ...u, role: selectedRole } : u));

			editingUserId = null;
			logger.info(`Updated role for ${user.email} to ${selectedRole}`);

			// Show success message
			alert(`Successfully updated role for ${user.email} to ${selectedRole}`);
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Failed to update role';
			alert(`Error: ${message}`);
			logger.error('Error updating role:', err);
		}
	}

	async function saveStatus(user: User) {
		try {
			const token = $authStore.token;
			if (!token) {
				throw new Error('Not authenticated');
			}

			const response = await fetch(
				`https://us-central1-engr49x-kspt.cloudfunctions.net/api/users/${user.uid}/status`,
				{
					method: 'PUT',
					headers: {
						'Content-Type': 'application/json',
						Authorization: `Bearer ${token}`
					},
					body: JSON.stringify({ status: selectedStatus })
				}
			);

			if (!response.ok) {
				const errorData = await response.json();
				throw new Error(errorData.message || 'Failed to update status');
			}

			// Update local state
			users = users.map((u) => (u.uid === user.uid ? { ...u, status: selectedStatus } : u));

			editingStatusUserId = null;
			logger.info(`Updated status for ${user.email} to ${selectedStatus}`);

			// Show success message
			alert(`Successfully updated status for ${user.email} to ${selectedStatus}`);
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Failed to update status';
			alert(`Error: ${message}`);
			logger.error('Error updating status:', err);
		}
	}

	async function deleteUser(user: User) {
		// Prevent self-deletion
		if (user.uid === $authStore.user?.uid) {
			alert('You cannot delete your own account');
			return;
		}

		if (
			!confirm(
				`Are you sure you want to delete user ${user.email}?\n\nThis action cannot be undone!`
			)
		) {
			return;
		}

		try {
			const token = $authStore.token;
			if (!token) {
				throw new Error('Not authenticated');
			}

			const response = await fetch(
				`https://us-central1-engr49x-kspt.cloudfunctions.net/api/users/${user.uid}`,
				{
					method: 'DELETE',
					headers: {
						Authorization: `Bearer ${token}`
					}
				}
			);

			if (!response.ok) {
				const errorData = await response.json();
				throw new Error(errorData.message || 'Failed to delete user');
			}

			// Remove from local state
			users = users.filter((u) => u.uid !== user.uid);
			logger.info(`Deleted user ${user.email}`);

			alert(`Successfully deleted user ${user.email}`);
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Failed to delete user';
			alert(`Error: ${message}`);
			logger.error('Error deleting user:', err);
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
</script>

<div class="user-management">
	<div class="header">
		<h2>User Management</h2>
		<p class="subtitle">Manage user roles and permissions</p>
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
		<select bind:value={filterStatus} class="filter-select">
			<option value="all">All Statuses</option>
			<option value="active">Active</option>
			<option value="inactive">Inactive</option>
			<option value="suspended">Suspended</option>
			<option value="pending">Pending</option>
		</select>
		<button onclick={loadUsers} class="refresh-btn" disabled={loading}> ↻ Refresh </button>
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
			<button onclick={loadUsers} class="retry-btn">Retry</button>
		</div>
	{/if}

	<!-- Users Table -->
	{#if !loading && !error}
		<div class="table-container">
			<table>
				<thead>
					<tr>
						<th>User</th>
						<th>Email</th>
						<th>Role</th>
						<th>Status</th>
						<th>Email Verified</th>
						<th>Last Sign In</th>
						<th>Created</th>
						<th>Actions</th>
					</tr>
				</thead>
				<tbody>
					{#each filteredUsers as user (user.uid)}
						<tr class:current-user={user.uid === $authStore.user?.uid}>
							<!-- User Info -->
							<td>
								<div class="user-info">
									<div class="user-name">
										{user.displayName || 'No name'}
										{#if user.uid === $authStore.user?.uid}
											<span class="you-badge">You</span>
										{/if}
									</div>
								</div>
							</td>

							<!-- Email -->
							<td class="email">{user.email}</td>

							<!-- Role -->
							<td>
								{#if editingUserId === user.uid}
									<select bind:value={selectedRole} class="role-select">
										<option value="admin">Admin</option>
										<option value="viewer">Viewer</option>
									</select>
								{:else}
									<span class="role-badge role-{user.role}">
										{user.role}
									</span>
								{/if}
							</td>

							<!-- Status -->
							<td>
								{#if editingStatusUserId === user.uid}
									<select bind:value={selectedStatus} class="status-select">
										<option value="active">Active</option>
										<option value="inactive">Inactive</option>
										<option value="suspended">Suspended</option>
										<option value="pending">Pending</option>
									</select>
								{:else}
									<span class="status-badge status-{user.status}">
										{user.status}
									</span>
								{/if}
							</td>

							<!-- Email Verified -->
							<td>
								{#if user.emailVerified}
									<span class="verified">✓ Yes</span>
								{:else}
									<span class="not-verified">✗ No</span>
								{/if}
							</td>

							<!-- Last Sign In -->
							<td class="date">{formatDate(user.lastSignIn)}</td>

							<!-- Created -->
							<td class="date">{formatDate(user.createdAt)}</td>

							<!-- Actions -->
							<td>
								<div class="actions">
									{#if editingUserId === user.uid}
										<button onclick={() => saveRole(user)} class="save-btn"> Save Role </button>
										<button onclick={cancelEditing} class="cancel-btn"> Cancel </button>
									{:else if editingStatusUserId === user.uid}
										<button onclick={() => saveStatus(user)} class="save-btn"> Save Status </button>
										<button onclick={cancelEditingStatus} class="cancel-btn"> Cancel </button>
									{:else}
										<button onclick={() => startEditing(user)} class="edit-btn"> Edit Role </button>
										<button onclick={() => startEditingStatus(user)} class="edit-btn">
											Edit Status
										</button>
										<button
											onclick={() => deleteUser(user)}
											class="delete-btn"
											disabled={user.uid === $authStore.user?.uid}
										>
											Delete
										</button>
									{/if}
								</div>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>

			<!-- Empty State -->
			{#if filteredUsers.length === 0}
				<div class="empty-state">
					<p>No users found matching your search.</p>
				</div>
			{/if}
		</div>

		<!-- Stats -->
		<div class="stats">
			<span>Total Users: <strong>{users.length}</strong></span>
			<span
				>Admins: <strong>{users.filter((u) => u.role === 'admin').length}</strong></span
			>
			<span
				>Viewers: <strong>{users.filter((u) => u.role === 'viewer').length}</strong></span
			>
			<span class="divider">|</span>
			<span
				>Active: <strong>{users.filter((u) => u.status === 'active').length}</strong></span
			>
			<span
				>Inactive: <strong>{users.filter((u) => u.status === 'inactive').length}</strong></span
			>
			<span
				>Suspended: <strong>{users.filter((u) => u.status === 'suspended').length}</strong></span
			>
			<span
				>Pending: <strong>{users.filter((u) => u.status === 'pending').length}</strong></span
			>
		</div>
	{/if}
</div>

<style>
	.user-management {
		background: white;
		border: 1px solid #e5e7eb;
		border-radius: 0.5rem;
		padding: 1.5rem;
	}

	.header h2 {
		font-size: 1.5rem;
		font-weight: 600;
		margin-bottom: 0.25rem;
	}

	.subtitle {
		color: #6b7280;
		font-size: 0.875rem;
	}

	.controls {
		display: flex;
		gap: 0.75rem;
		margin: 1.5rem 0;
	}

	.search-input {
		flex: 1;
		padding: 0.5rem;
		border: 1px solid #d1d5db;
		border-radius: 0.375rem;
		font-size: 0.875rem;
	}

	.filter-select {
		padding: 0.5rem;
		border: 1px solid #d1d5db;
		border-radius: 0.375rem;
		background: white;
		font-size: 0.875rem;
		cursor: pointer;
	}

	.refresh-btn {
		padding: 0.5rem 1rem;
		background: #f3f4f6;
		border: 1px solid #d1d5db;
		border-radius: 0.375rem;
		cursor: pointer;
		font-size: 0.875rem;
	}

	.refresh-btn:hover:not(:disabled) {
		background: #e5e7eb;
	}

	.loading,
	.error {
		text-align: center;
		padding: 2rem;
	}

	.spinner {
		width: 2rem;
		height: 2rem;
		border: 3px solid #f3f4f6;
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

	.retry-btn {
		margin-top: 1rem;
		padding: 0.5rem 1rem;
		background: #3b82f6;
		color: white;
		border: none;
		border-radius: 0.375rem;
		cursor: pointer;
	}

	.table-container {
		overflow-x: auto;
		margin-bottom: 1rem;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.875rem;
	}

	th {
		text-align: left;
		padding: 0.75rem;
		background: #f9fafb;
		font-weight: 600;
		color: #374151;
		border-bottom: 2px solid #e5e7eb;
	}

	td {
		padding: 0.75rem;
		border-bottom: 1px solid #e5e7eb;
	}

	tr:hover {
		background: #f9fafb;
	}

	.current-user {
		background: #eff6ff !important;
	}

	.user-info {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	.user-name {
		font-weight: 500;
	}

	.you-badge {
		display: inline-block;
		padding: 0.125rem 0.5rem;
		background: #3b82f6;
		color: white;
		font-size: 0.75rem;
		border-radius: 9999px;
		font-weight: 500;
	}

	.email {
		color: #6b7280;
	}

	.role-badge {
		display: inline-block;
		padding: 0.25rem 0.75rem;
		border-radius: 9999px;
		font-size: 0.75rem;
		font-weight: 500;
	}

	.role-admin {
		background: #fee2e2;
		color: #991b1b;
	}

	.role-viewer {
		background: #e5e7eb;
		color: #374151;
	}

	.role-select {
		padding: 0.25rem 0.5rem;
		border: 1px solid #d1d5db;
		border-radius: 0.25rem;
		font-size: 0.875rem;
	}

	.status-badge {
		display: inline-block;
		padding: 0.25rem 0.75rem;
		border-radius: 9999px;
		font-size: 0.75rem;
		font-weight: 500;
		text-transform: capitalize;
	}

	.status-active {
		background: #d1fae5;
		color: #065f46;
	}

	.status-inactive {
		background: #f3f4f6;
		color: #6b7280;
	}

	.status-suspended {
		background: #fee2e2;
		color: #991b1b;
	}

	.status-pending {
		background: #fef3c7;
		color: #92400e;
	}

	.status-select {
		padding: 0.25rem 0.5rem;
		border: 1px solid #d1d5db;
		border-radius: 0.25rem;
		font-size: 0.875rem;
	}

	.verified {
		color: #059669;
	}

	.not-verified {
		color: #dc2626;
	}

	.date {
		color: #6b7280;
		font-size: 0.8125rem;
	}

	.actions {
		display: flex;
		gap: 0.5rem;
	}

	.edit-btn,
	.save-btn {
		padding: 0.375rem 0.75rem;
		background: #3b82f6;
		color: white;
		border: none;
		border-radius: 0.25rem;
		font-size: 0.8125rem;
		cursor: pointer;
	}

	.edit-btn:hover,
	.save-btn:hover {
		background: #2563eb;
	}

	.cancel-btn {
		padding: 0.375rem 0.75rem;
		background: #f3f4f6;
		border: 1px solid #d1d5db;
		border-radius: 0.25rem;
		font-size: 0.8125rem;
		cursor: pointer;
	}

	.cancel-btn:hover {
		background: #e5e7eb;
	}

	.delete-btn {
		padding: 0.375rem 0.75rem;
		background: #ef4444;
		color: white;
		border: none;
		border-radius: 0.25rem;
		font-size: 0.8125rem;
		cursor: pointer;
	}

	.delete-btn:hover:not(:disabled) {
		background: #dc2626;
	}

	.delete-btn:disabled {
		background: #f3f4f6;
		color: #9ca3af;
		cursor: not-allowed;
	}

	.empty-state {
		text-align: center;
		padding: 2rem;
		color: #6b7280;
	}

	.stats {
		display: flex;
		flex-wrap: wrap;
		gap: 2rem;
		padding: 1rem;
		background: #f9fafb;
		border-radius: 0.375rem;
		font-size: 0.875rem;
		color: #6b7280;
	}

	.stats strong {
		color: #111827;
	}

	.stats .divider {
		color: #d1d5db;
		margin: 0 -1rem;
	}
</style>
