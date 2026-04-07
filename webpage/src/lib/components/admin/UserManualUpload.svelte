<!--
  UserManualUpload — Admin Component

  Manages user manual PDFs stored in Firebase Storage at
  `admin_uploads/user_manual/`.

  Features:
  ✓ Version history — every uploaded file is preserved
  ✓ Active badge — the currently active manual is clearly marked
  ✓ Set Active — any previous version can be promoted to active
  ✓ Preview — open any version in a new browser tab
  ✓ Delete — permanently remove old versions from Storage
  ✓ Drag-and-drop + click-to-browse PDF upload with progress bar
  ✓ New uploads automatically become the active manual
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { Button } from '$lib/components/ui/button';
	import { toast } from '$lib/stores/toast.svelte';
	import {
		listUserManualFiles,
		uploadUserManual,
		deleteUserManualFile,
		setActiveManual,
		type UserManualFile
	} from '$lib/services/userManualService';

	// ── State ──────────────────────────────────────────────
	let files = $state<UserManualFile[]>([]);
	let loading = $state(true);
	let uploading = $state(false);
	let uploadProgress = $state(0);
	let dragging = $state(false);
	let settingActive = $state<string | null>(null); // storageName being promoted
	let fileInput: HTMLInputElement;

	// ── Derived ────────────────────────────────────────────
	const activeFile = $derived(files.find((f) => f.isActive) ?? null);

	// ── Lifecycle ──────────────────────────────────────────
	onMount(loadFiles);

	async function loadFiles() {
		loading = true;
		try {
			files = await listUserManualFiles();
		} catch {
			toast.error('Failed to load user manual files');
		} finally {
			loading = false;
		}
	}

	// ── Upload ─────────────────────────────────────────────
	async function handleUpload(file: File) {
		if (!file.name.toLowerCase().endsWith('.pdf')) {
			toast.error('Only PDF files are accepted for the user manual.');
			return;
		}
		uploading = true;
		uploadProgress = 0;
		try {
			await uploadUserManual(file, (pct) => { uploadProgress = pct; });
			toast.success(`"${file.name}" uploaded and set as active manual.`);
			await loadFiles();
		} catch {
			toast.error('Upload failed. Please try again.');
		} finally {
			uploading = false;
			uploadProgress = 0;
		}
	}

	function onInputChange(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		if (input.files?.[0]) handleUpload(input.files[0]);
		input.value = '';
	}

	function onDrop(e: DragEvent) {
		e.preventDefault();
		dragging = false;
		const file = e.dataTransfer?.files?.[0];
		if (file) handleUpload(file);
	}

	// ── Set Active ─────────────────────────────────────────
	async function handleSetActive(file: UserManualFile) {
		settingActive = file.storageName;
		try {
			await setActiveManual(file.storageName);
			toast.success(`"${file.name}" is now the active manual.`);
			await loadFiles();
		} catch {
			toast.error('Failed to set active manual.');
		} finally {
			settingActive = null;
		}
	}

	// ── Delete ─────────────────────────────────────────────
	async function handleDelete(file: UserManualFile) {
		const warning = file.isActive
			? `Delete "${file.name}"? This is the ACTIVE manual — the Help button will stop working until another version is set active.`
			: `Delete "${file.name}"? This cannot be undone.`;
		if (!confirm(warning)) return;
		try {
			await deleteUserManualFile(file);
			toast.success(`"${file.name}" deleted.`);
			await loadFiles();
		} catch {
			toast.error('Failed to delete the file.');
		}
	}

	// ── Helpers ────────────────────────────────────────────
	function formatDate(isoString: string | null): string {
		if (!isoString) return '—';
		return new Date(isoString).toLocaleString('en-US', {
			month: 'short', day: 'numeric', year: 'numeric',
			hour: '2-digit', minute: '2-digit'
		});
	}
</script>

<div class="um-card">
	<!-- Header -->
	<div class="um-header">
		<div>
			<h2>User Manual</h2>
			<p class="um-subtitle">Manage PDF versions — upload new ones, set which one is active, or delete old versions.</p>
		</div>
		<Button onclick={loadFiles} disabled={loading || uploading}>↻ Refresh</Button>
	</div>

	<!-- Active manual callout -->
	{#if !loading}
		<div class="um-active-bar" class:um-active-bar--empty={!activeFile}>
			{#if activeFile}
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" class="um-active-icon"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
				<span>Active manual: <strong>{activeFile.name}</strong></span>
				<a href={activeFile.downloadUrl} target="_blank" rel="noopener noreferrer" class="um-open-link">Open ↗</a>
			{:else}
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" class="um-active-icon um-warn-icon"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/></svg>
				<span>No active manual set — the Help button won't work until one is uploaded or activated.</span>
			{/if}
		</div>
	{/if}

	<!-- Version history table -->
	<section class="um-section">
		<div class="um-section-header">
			<h3 class="um-section-title">Version History</h3>
			<span class="um-count">{files.length} file{files.length !== 1 ? 's' : ''}</span>
		</div>

		{#if loading}
			<div class="um-loading"><div class="um-spinner"></div><span>Loading…</span></div>
		{:else if files.length === 0}
			<div class="um-empty">
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" class="um-empty-icon">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/>
				</svg>
				<p>No user manuals uploaded yet.</p>
				<p class="um-empty-hint">Upload a PDF below to get started.</p>
			</div>
		{:else}
			<div class="um-table-wrap">
				<table class="um-table">
					<thead>
						<tr>
							<th>File</th>
							<th>Uploaded</th>
							<th>Status</th>
							<th class="um-actions-col">Actions</th>
						</tr>
					</thead>
					<tbody>
						{#each files as file (file.storageName)}
							<tr class:um-row-active={file.isActive}>
								<td class="um-filename">
									<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" class="um-pdf-icon"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z"/></svg>
									{file.name}
								</td>
								<td class="um-date">{formatDate(file.uploadedAt)}</td>
								<td>
									{#if file.isActive}
										<span class="um-badge um-badge-active">● Active</span>
									{:else}
										<span class="um-badge um-badge-old">Archived</span>
									{/if}
								</td>
								<td class="um-actions">
									<a href={file.downloadUrl} target="_blank" rel="noopener noreferrer" class="um-btn um-btn-preview">Preview</a>
									{#if !file.isActive}
										<button
											class="um-btn um-btn-promote"
											onclick={() => handleSetActive(file)}
											disabled={settingActive === file.storageName || uploading}
										>
											{settingActive === file.storageName ? 'Setting…' : 'Set Active'}
										</button>
									{/if}
									<button
										class="um-btn um-btn-delete"
										onclick={() => handleDelete(file)}
										disabled={uploading || !!settingActive}
									>
										Delete
									</button>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>

	<!-- Upload zone -->
	<section class="um-section">
		<h3 class="um-section-title">Upload New Version</h3>
		<p class="um-upload-hint">The uploaded file becomes the active manual automatically.</p>

		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="um-drop-zone"
			class:um-dragging={dragging}
			class:um-uploading={uploading}
			role="button"
			tabindex="0"
			aria-label="Drop PDF here or click to browse"
			ondragover={(e) => { e.preventDefault(); dragging = true; }}
			ondragleave={() => { dragging = false; }}
			ondrop={onDrop}
			onclick={() => { if (!uploading) fileInput.click(); }}
			onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') fileInput.click(); }}
		>
			{#if uploading}
				<div class="um-progress-wrap">
					<div class="um-progress-bar"><div class="um-progress-fill" style="width:{uploadProgress}%"></div></div>
					<span class="um-progress-label">Uploading… {uploadProgress}%</span>
				</div>
			{:else}
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" class="um-upload-icon">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"/>
				</svg>
				<p class="um-drop-label">{dragging ? 'Drop PDF here' : 'Drag & drop a PDF, or click to browse'}</p>
				<p class="um-drop-hint-sm">PDF only · Previous versions are preserved</p>
			{/if}
		</div>

		<input bind:this={fileInput} type="file" accept="application/pdf,.pdf"
			class="um-hidden-input" onchange={onInputChange} />
	</section>
</div>

<style>
	.um-card {
		background: white;
		border: 1px solid #e2e8f0;
		border-radius: 0.75rem;
		overflow: hidden;
		box-shadow: 0 4px 6px -1px rgba(0,0,0,.08), 0 2px 4px -1px rgba(0,0,0,.04);
	}

	/* Header */
	.um-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 1.25rem 1.5rem;
		background: linear-gradient(135deg, #7c3aed, #4f46e5);
		color: white;
	}
	.um-header h2 {
		font-size: 1.25rem;
		font-weight: 700;
		color: white;
		margin-bottom: 0.15rem;
		display: flex;
		align-items: center;
		gap: 0.4rem;
	}
	.um-header h2::before { content: '📄'; }
	.um-subtitle { font-size: 0.8rem; color: rgba(255,255,255,.8); }
	.um-header :global(button) {
		background: rgba(255,255,255,.2) !important;
		border-color: rgba(255,255,255,.3) !important;
		color: white !important;
	}
	.um-header :global(button:hover) { background: rgba(255,255,255,.3) !important; }

	/* Active bar */
	.um-active-bar {
		display: flex;
		align-items: center;
		gap: 0.625rem;
		padding: 0.75rem 1.5rem;
		background: #f0fdf4;
		border-bottom: 1px solid #bbf7d0;
		font-size: 0.875rem;
		color: #166534;
	}
	.um-active-bar--empty {
		background: #fefce8;
		border-bottom-color: #fef08a;
		color: #854d0e;
	}
	.um-active-icon { width: 1.1rem; height: 1.1rem; flex-shrink: 0; }
	.um-warn-icon { color: #ca8a04; }
	.um-open-link {
		margin-left: auto;
		font-size: 0.8rem;
		font-weight: 600;
		color: #16a34a;
		text-decoration: none;
		padding: 0.2rem 0.6rem;
		border: 1px solid #86efac;
		border-radius: 0.375rem;
		background: white;
	}
	.um-open-link:hover { background: #f0fdf4; }

	/* Sections */
	.um-section { padding: 1.25rem 1.5rem; border-bottom: 1px solid #f1f5f9; }
	.um-section:last-child { border-bottom: none; }
	.um-section-header { display: flex; align-items: center; gap: 0.75rem; margin-bottom: 1rem; }
	.um-section-title {
		font-size: 0.75rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: #64748b;
		margin: 0;
	}
	.um-count {
		font-size: 0.75rem;
		color: #94a3b8;
		background: #f1f5f9;
		padding: 0.1rem 0.5rem;
		border-radius: 9999px;
	}

	/* Loading / empty */
	.um-loading { display: flex; align-items: center; gap: 0.75rem; color: #94a3b8; padding: 1rem 0; font-size: 0.875rem; }
	.um-spinner {
		width: 1.1rem; height: 1.1rem;
		border: 2px solid #e2e8f0; border-top-color: #7c3aed;
		border-radius: 50%; animation: spin 0.8s linear infinite;
	}
	@keyframes spin { to { transform: rotate(360deg); } }
	.um-empty { display: flex; flex-direction: column; align-items: center; gap: 0.4rem; padding: 2rem; background: #f8fafc; border-radius: 0.5rem; text-align: center; color: #64748b; font-size: 0.875rem; }
	.um-empty-icon { width: 2.5rem; height: 2.5rem; color: #cbd5e1; margin-bottom: 0.25rem; }
	.um-empty-hint { font-size: 0.8rem; color: #94a3b8; }

	/* Table */
	.um-table-wrap { overflow-x: auto; border-radius: 0.5rem; border: 1px solid #e2e8f0; }
	.um-table { width: 100%; border-collapse: collapse; font-size: 0.875rem; }
	.um-table thead { background: #f8fafc; }
	.um-table th {
		padding: 0.6rem 0.875rem;
		text-align: left;
		font-size: 0.75rem;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: #64748b;
		border-bottom: 1px solid #e2e8f0;
	}
	.um-table td { padding: 0.75rem 0.875rem; border-bottom: 1px solid #f1f5f9; vertical-align: middle; }
	.um-table tr:last-child td { border-bottom: none; }
	.um-row-active { background: #faf5ff; }
	.um-filename { display: flex; align-items: center; gap: 0.5rem; font-weight: 500; color: #1e293b; }
	.um-pdf-icon { width: 1.1rem; height: 1.1rem; color: #ef4444; flex-shrink: 0; }
	.um-date { color: #64748b; white-space: nowrap; font-size: 0.8rem; }
	.um-actions-col { width: 1%; white-space: nowrap; }
	.um-actions { display: flex; align-items: center; gap: 0.4rem; }

	/* Badges */
	.um-badge {
		display: inline-flex; align-items: center;
		padding: 0.15rem 0.55rem;
		border-radius: 9999px;
		font-size: 0.7rem; font-weight: 700;
		letter-spacing: 0.02em;
		white-space: nowrap;
	}
	.um-badge-active { background: #dcfce7; color: #166534; }
	.um-badge-old { background: #f1f5f9; color: #64748b; }

	/* Action buttons */
	.um-btn {
		display: inline-flex; align-items: center;
		padding: 0.3rem 0.65rem;
		border-radius: 0.375rem;
		font-size: 0.78rem; font-weight: 500;
		cursor: pointer; text-decoration: none;
		border: 1px solid transparent;
		transition: background 0.15s, opacity 0.15s;
		white-space: nowrap;
	}
	.um-btn:disabled { opacity: 0.5; cursor: not-allowed; }
	.um-btn-preview { background: #eef2ff; color: #4f46e5; border-color: #c7d2fe; }
	.um-btn-preview:hover { background: #e0e7ff; }
	.um-btn-promote { background: #f0fdf4; color: #16a34a; border-color: #86efac; }
	.um-btn-promote:hover:not(:disabled) { background: #dcfce7; }
	.um-btn-delete { background: #fef2f2; color: #dc2626; border-color: #fecaca; }
	.um-btn-delete:hover:not(:disabled) { background: #fee2e2; }

	/* Upload zone */
	.um-upload-hint { font-size: 0.8rem; color: #64748b; margin-bottom: 0.875rem; }
	.um-drop-zone {
		display: flex; flex-direction: column; align-items: center; justify-content: center;
		gap: 0.4rem; padding: 2rem 1.5rem;
		border: 2px dashed #cbd5e1; border-radius: 0.75rem;
		background: #f8fafc; cursor: pointer;
		transition: border-color 0.2s, background 0.2s;
		text-align: center; outline-offset: 2px;
	}
	.um-drop-zone:hover, .um-drop-zone:focus-visible { border-color: #7c3aed; background: #f5f3ff; }
	.um-drop-zone.um-dragging { border-color: #7c3aed; background: #ede9fe; }
	.um-drop-zone.um-uploading { cursor: default; border-style: solid; border-color: #7c3aed; background: #f5f3ff; }
	.um-upload-icon { width: 2rem; height: 2rem; color: #a78bfa; }
	.um-drop-label { font-weight: 500; color: #475569; font-size: 0.9rem; }
	.um-drop-hint-sm { font-size: 0.75rem; color: #94a3b8; }

	/* Progress */
	.um-progress-wrap { width: 100%; max-width: 26rem; display: flex; flex-direction: column; gap: 0.5rem; }
	.um-progress-bar { width: 100%; height: 7px; background: #e2e8f0; border-radius: 9999px; overflow: hidden; }
	.um-progress-fill { height: 100%; background: linear-gradient(90deg, #7c3aed, #4f46e5); border-radius: 9999px; transition: width 0.2s ease; }
	.um-progress-label { font-size: 0.8rem; color: #7c3aed; font-weight: 600; text-align: center; }
	.um-hidden-input { display: none; }
</style>
