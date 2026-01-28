<!--
 * Audit Log Component
 *
 * Admin-only component for viewing system audit logs.
 * Displays all data modifications with filters for action type, collection, and date range.
 -->

<script lang="ts">
	import { onMount } from 'svelte';
	import { authStore } from '$lib/stores/auth';
	import { logger } from '$lib/utils/logger';
	import Pagination from '$lib/components/ui/Pagination.svelte';

	interface AuditEntry {
		id: string;
		timestamp: string;
		userId: string;
		userEmail: string;
		action: 'create' | 'update' | 'delete' | 'role_change' | 'status_change';
		collection: string;
		documentId: string;
		changes?: {
			before: any;
			after: any;
		};
	}

	// State
	let logs = $state<AuditEntry[]>([]);
	let loading = $state(true);
	let error = $state<string | null>(null);

	// Filters
	let filterAction = $state<string>('all');
	let filterCollection = $state<string>('all');
	let filterUser = $state<string>('');
	let startDate = $state<string>('');
	let endDate = $state<string>('');

	// Pagination state
	let currentPage = $state(1);
	let itemsPerPage = $state(25);
	let limit = $state(50);
	let hasMore = $state(false);

	// Expanded row for viewing changes
	let expandedId = $state<string | null>(null);

	const actionColors: Record<string, string> = {
		create: '#16a34a',
		update: '#2563eb',
		delete: '#dc2626',
		role_change: '#9333ea',
		status_change: '#ca8a04'
	};

	const actionLabels: Record<string, string> = {
		create: 'Create',
		update: 'Update',
		delete: 'Delete',
		role_change: 'Role Change',
		status_change: 'Status Change'
	};

	onMount(async () => {
		await loadLogs();
	});

	async function loadLogs() {
		loading = true;
		error = null;

		try {
			const token = $authStore.token;
			if (!token) {
				throw new Error('Not authenticated');
			}

			const params = new URLSearchParams();
			params.set('limit', limit.toString());
			if (filterAction !== 'all') params.set('action', filterAction);
			if (filterCollection !== 'all') params.set('collection', filterCollection);
			if (filterUser) params.set('userId', filterUser);
			if (startDate) params.set('startDate', startDate);
			if (endDate) params.set('endDate', endDate);

			const response = await fetch(
				`https://us-central1-engr49x-kspt.cloudfunctions.net/api/admin/audit-logs?${params}`,
				{
					headers: {
						Authorization: `Bearer ${token}`
					}
				}
			);

			if (!response.ok) {
				const errorData = await response.json();
				throw new Error(errorData.message || 'Failed to load audit logs');
			}

			const data = await response.json();
			logs = data.logs || [];
			hasMore = data.hasMore || false;
			logger.info(`Loaded ${logs.length} audit log entries`);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Failed to load audit logs';
			logger.error('Error loading audit logs:', err);
		} finally {
			loading = false;
		}
	}

	function formatTimestamp(timestamp: string): string {
		const date = new Date(timestamp);
		return date.toLocaleString('en-US', {
			year: 'numeric',
			month: 'short',
			day: 'numeric',
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit'
		});
	}

	function toggleExpanded(id: string) {
		expandedId = expandedId === id ? null : id;
	}

	function formatChanges(changes: any): string {
		if (!changes) return 'No changes recorded';
		try {
			return JSON.stringify(changes, null, 2);
		} catch {
			return 'Unable to format changes';
		}
	}

	function applyFilters() {
		loadLogs();
	}

	function clearFilters() {
		filterAction = 'all';
		filterCollection = 'all';
		filterUser = '';
		startDate = '';
		endDate = '';
		loadLogs();
	}

	function downloadAuditLog() {
		if (logs.length === 0) {
			alert('No logs to download');
			return;
		}

		try {
			// Convert logs to CSV format
			const headers = ['Timestamp', 'User', 'Action', 'Collection', 'Document ID', 'Changes'];
			const csvRows = [headers.join(',')];

			logs.forEach((log) => {
				const row = [
					`"${formatTimestamp(log.timestamp)}"`,
					`"${log.userEmail}"`,
					`"${actionLabels[log.action] || log.action}"`,
					`"${log.collection}"`,
					`"${log.documentId || ''}"`,
					`"${log.changes ? JSON.stringify(log.changes).replace(/"/g, '""') : ''}"`
				];
				csvRows.push(row.join(','));
			});

			const csvContent = csvRows.join('\n');

			// Create blob and download
			const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
			const link = document.createElement('a');
			const url = URL.createObjectURL(blob);

			link.setAttribute('href', url);
			link.setAttribute(
				'download',
				`audit-log-${new Date().toISOString().split('T')[0]}.csv`
			);
			link.style.visibility = 'hidden';

			document.body.appendChild(link);
			link.click();
			document.body.removeChild(link);

			logger.info('Audit log downloaded successfully');
		} catch (err) {
			logger.error('Error downloading audit log:', err);
			alert('Failed to download audit log');
		}
	}
</script>

<div class="audit-log">
	<div class="header">
		<div>
			<h2>Audit Log</h2>
			<p class="subtitle">View all system changes and modifications</p>
		</div>
		<div class="header-actions">
			<button class="download-btn" onclick={downloadAuditLog} disabled={loading || logs.length === 0}>
				<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
					<path
						stroke-linecap="round"
						stroke-linejoin="round"
						stroke-width="2"
						d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"
					/>
				</svg>
				Download CSV
			</button>
			<button class="refresh-btn" onclick={loadLogs} disabled={loading}>
				<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
					<path
						stroke-linecap="round"
						stroke-linejoin="round"
						stroke-width="2"
						d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
					/>
				</svg>
				Refresh
			</button>
		</div>
	</div>

	<!-- Filters -->
	<div class="filters">
		<div class="filter-row">
			<select bind:value={filterAction} class="filter-select">
				<option value="all">All Actions</option>
				<option value="create">Create</option>
				<option value="update">Update</option>
				<option value="delete">Delete</option>
				<option value="role_change">Role Change</option>
				<option value="status_change">Status Change</option>
			</select>

			<select bind:value={filterCollection} class="filter-select">
				<option value="all">All Collections</option>
				<option value="courses">Courses</option>
				<option value="objectives">Objectives</option>
				<option value="capte_standards">Standards</option>
				<option value="users">Users</option>
			</select>

			<input
				type="text"
				bind:value={filterUser}
				placeholder="Filter by user email..."
				class="filter-input"
			/>
		</div>

		<div class="filter-row">
			<div class="date-filter">
				<label for="start-date">From:</label>
				<input type="date" id="start-date" bind:value={startDate} class="date-input" />
			</div>
			<div class="date-filter">
				<label for="end-date">To:</label>
				<input type="date" id="end-date" bind:value={endDate} class="date-input" />
			</div>
			<button class="apply-btn" onclick={applyFilters}>Apply</button>
			<button class="clear-btn" onclick={clearFilters}>Clear</button>
		</div>
	</div>

	<!-- Loading State -->
	{#if loading}
		<div class="loading">
			<div class="spinner"></div>
			<p>Loading audit logs...</p>
		</div>
	{/if}

	<!-- Error State -->
	{#if error && !loading}
		<div class="error">
			<p>{error}</p>
			<button onclick={loadLogs}>Retry</button>
		</div>
	{/if}

	<!-- Logs Table -->
	{#if !loading && !error}
		{#if logs.length === 0}
			<div class="empty-state">
				<p>No audit log entries found.</p>
			</div>
		{:else}
			<div class="table-container">
				<table class="logs-table">
					<thead>
						<tr>
							<th>Timestamp</th>
							<th>User</th>
							<th>Action</th>
							<th>Collection</th>
							<th>Document ID</th>
							<th>Details</th>
						</tr>
					</thead>
					<tbody>
						{#each logs as log (log.id)}
							<tr class:expanded={expandedId === log.id}>
								<td class="timestamp">{formatTimestamp(log.timestamp)}</td>
								<td class="user">{log.userEmail}</td>
								<td>
									<span
										class="action-badge"
										style="background-color: {actionColors[log.action]}20; color: {actionColors[
											log.action
										]}; border-color: {actionColors[log.action]}40;"
									>
										{actionLabels[log.action] || log.action}
									</span>
								</td>
								<td class="collection">{log.collection}</td>
								<td class="doc-id">{log.documentId || '—'}</td>
								<td>
									<button class="details-btn" onclick={() => toggleExpanded(log.id)}>
										{expandedId === log.id ? 'Hide' : 'View'}
									</button>
								</td>
							</tr>
							{#if expandedId === log.id}
								<tr class="changes-row">
									<td colspan="6">
										<div class="changes-container">
											<div class="changes-section">
												<h4>Before</h4>
												<pre>{formatChanges(log.changes?.before)}</pre>
											</div>
											<div class="changes-section">
												<h4>After</h4>
												<pre>{formatChanges(log.changes?.after)}</pre>
											</div>
										</div>
									</td>
								</tr>
							{/if}
						{/each}
					</tbody>
				</table>
			</div>

			<div class="footer">
				<span class="count">Showing {logs.length} entries</span>
				{#if hasMore}
					<button
						class="load-more-btn"
						onclick={() => {
							limit += 50;
							loadLogs();
						}}
					>
						Load More
					</button>
				{/if}
			</div>
		{/if}
	{/if}
</div>

<style>
	.audit-log {
		background: white;
		border: 1px solid #e5e7eb;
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
		color: #6b7280;
		font-size: 0.875rem;
	}

	.header-actions {
		display: flex;
		gap: 0.5rem;
	}

	.refresh-btn,
	.download-btn {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.5rem 1rem;
		background: white;
		border: 1px solid #d1d5db;
		border-radius: 0.375rem;
		font-weight: 500;
		cursor: pointer;
		transition: all 0.15s;
		font-size: 0.875rem;
	}

	.refresh-btn:hover:not(:disabled),
	.download-btn:hover:not(:disabled) {
		background: #f9fafb;
		border-color: #9ca3af;
	}

	.refresh-btn:disabled,
	.download-btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.download-btn {
		background: #3b82f6;
		color: white;
		border-color: #3b82f6;
	}

	.download-btn:hover:not(:disabled) {
		background: #2563eb;
		border-color: #2563eb;
	}

	.icon {
		width: 1rem;
		height: 1rem;
	}

	.filters {
		background: #f9fafb;
		border: 1px solid #e5e7eb;
		border-radius: 0.375rem;
		padding: 1rem;
		margin-bottom: 1rem;
	}

	.filter-row {
		display: flex;
		gap: 0.75rem;
		flex-wrap: wrap;
		align-items: center;
	}

	.filter-row + .filter-row {
		margin-top: 0.75rem;
	}

	.filter-select,
	.filter-input,
	.date-input {
		padding: 0.5rem;
		border: 1px solid #d1d5db;
		border-radius: 0.375rem;
		font-size: 0.875rem;
		background: white;
	}

	.filter-select {
		min-width: 150px;
	}

	.filter-input {
		flex: 1;
		min-width: 200px;
	}

	.date-filter {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	.date-filter label {
		font-size: 0.875rem;
		color: #6b7280;
	}

	.apply-btn,
	.clear-btn {
		padding: 0.5rem 1rem;
		border-radius: 0.375rem;
		font-weight: 500;
		cursor: pointer;
		font-size: 0.875rem;
	}

	.apply-btn {
		background: #3b82f6;
		color: white;
		border: none;
	}

	.apply-btn:hover {
		background: #2563eb;
	}

	.clear-btn {
		background: white;
		border: 1px solid #d1d5db;
		color: #374151;
	}

	.clear-btn:hover {
		background: #f9fafb;
	}

	.loading,
	.error,
	.empty-state {
		text-align: center;
		padding: 3rem 1rem;
		color: #6b7280;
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

	.error button {
		margin-top: 1rem;
		padding: 0.5rem 1rem;
		background: #dc2626;
		color: white;
		border: none;
		border-radius: 0.375rem;
		cursor: pointer;
	}

	.table-container {
		overflow-x: auto;
		border: 1px solid #e5e7eb;
		border-radius: 0.375rem;
	}

	.logs-table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.875rem;
	}

	.logs-table thead {
		background: #f9fafb;
	}

	.logs-table th {
		text-align: left;
		padding: 0.75rem 1rem;
		font-weight: 600;
		color: #374151;
		border-bottom: 1px solid #e5e7eb;
	}

	.logs-table td {
		padding: 0.75rem 1rem;
		border-bottom: 1px solid #f3f4f6;
		vertical-align: middle;
	}

	.logs-table tbody tr:hover {
		background: #f9fafb;
	}

	.logs-table tbody tr.expanded {
		background: #eff6ff;
	}

	.timestamp {
		font-family: monospace;
		font-size: 0.8125rem;
		color: #6b7280;
		white-space: nowrap;
	}

	.user {
		max-width: 200px;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.action-badge {
		display: inline-block;
		padding: 0.25rem 0.5rem;
		border-radius: 0.25rem;
		font-size: 0.75rem;
		font-weight: 600;
		border: 1px solid;
		text-transform: capitalize;
	}

	.collection {
		font-family: monospace;
		font-size: 0.8125rem;
	}

	.doc-id {
		font-family: monospace;
		font-size: 0.75rem;
		color: #6b7280;
		max-width: 150px;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.details-btn {
		padding: 0.25rem 0.75rem;
		background: white;
		border: 1px solid #d1d5db;
		border-radius: 0.25rem;
		font-size: 0.75rem;
		cursor: pointer;
	}

	.details-btn:hover {
		background: #f3f4f6;
	}

	.changes-row td {
		padding: 0 !important;
		background: #f9fafb;
	}

	.changes-container {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 1rem;
		padding: 1rem;
	}

	.changes-section h4 {
		font-size: 0.75rem;
		font-weight: 600;
		color: #6b7280;
		margin-bottom: 0.5rem;
		text-transform: uppercase;
	}

	.changes-section pre {
		background: white;
		border: 1px solid #e5e7eb;
		border-radius: 0.25rem;
		padding: 0.75rem;
		font-size: 0.75rem;
		overflow-x: auto;
		max-height: 200px;
		overflow-y: auto;
	}

	.footer {
		display: flex;
		justify-content: space-between;
		align-items: center;
		margin-top: 1rem;
		padding-top: 1rem;
		border-top: 1px solid #e5e7eb;
	}

	.count {
		font-size: 0.875rem;
		color: #6b7280;
	}

	.load-more-btn {
		padding: 0.5rem 1rem;
		background: white;
		border: 1px solid #d1d5db;
		border-radius: 0.375rem;
		font-size: 0.875rem;
		cursor: pointer;
	}

	.load-more-btn:hover {
		background: #f9fafb;
	}

	@media (max-width: 768px) {
		.filter-row {
			flex-direction: column;
		}

		.filter-select,
		.filter-input {
			width: 100%;
		}

		.changes-container {
			grid-template-columns: 1fr;
		}
	}
</style>
