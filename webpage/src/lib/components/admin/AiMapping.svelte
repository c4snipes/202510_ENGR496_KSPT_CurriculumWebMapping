<script lang="ts">
	import { onMount } from 'svelte';
	import { fetchFromAPI } from '$lib/api';
	import type {
		AdminAiMappingBatchDeleteResponse,
		AdminAiMappingDeleteResponse,
		AdminAiMappingResponse,
		AdminAiMappingUpload,
		AiMappingMatchedStandard
	} from '$lib/types';
	import './admin.css';

	let loading = $state(true);
	let refreshing = $state(false);
	let error = $state<string | null>(null);
	let outputWarning = $state<string | null>(null);
	let actionMessage = $state<string | null>(null);
	let actionError = $state<string | null>(null);
	let deleting = $state(false);
	let uploads = $state<AdminAiMappingUpload[]>([]);
	let selectedUploadId = $state<string | null>(null);
	let batchSelectedUploadIds = $state<string[]>([]);

	let selectedUpload = $derived.by(() => {
		if (selectedUploadId) {
			const explicit = uploads.find((upload) => upload.id === selectedUploadId);
			if (explicit) return explicit;
		}

		return uploads.find((upload) => upload.report) ?? uploads[0] ?? null;
	});

	let selectedReport = $derived(selectedUpload?.report ?? null);
	let matchedStandards = $derived(selectedReport?.matched_standards ?? []);
	let batchSelectionCount = $derived(batchSelectedUploadIds.length);
	let allUploadsSelected = $derived(uploads.length > 0 && batchSelectedUploadIds.length === uploads.length);

	let summary = $derived.by(() => {
		const uploadsWithReports = uploads.filter((upload) => !!upload.report).length;
		const highConfidence = matchedStandards.filter(
			(standard) => normalizeConfidence(standard.confidence) === 'high'
		).length;
		const mediumConfidence = matchedStandards.filter(
			(standard) => normalizeConfidence(standard.confidence) === 'medium'
		).length;
		const lowConfidence = matchedStandards.filter(
			(standard) => normalizeConfidence(standard.confidence) === 'low'
		).length;
		const evidenceCount = matchedStandards.reduce(
			(total, standard) => total + (Array.isArray(standard.evidence) ? standard.evidence.length : 0),
			0
		);

		return {
			uploadsWithReports,
			highConfidence,
			mediumConfidence,
			lowConfidence,
			evidenceCount
		};
	});

	onMount(async () => {
		await loadReports();
	});

	function normalizeConfidence(value: string | null | undefined): 'low' | 'medium' | 'high' | 'unknown' {
		const normalized = String(value || '').trim().toLowerCase();
		if (normalized === 'low' || normalized === 'medium' || normalized === 'high') {
			return normalized;
		}
		return 'unknown';
	}

	function getConfidenceBadgeClass(value: string | null | undefined): string {
		const normalized = normalizeConfidence(value);
		if (normalized === 'high') return 'badge-success';
		if (normalized === 'medium') return 'badge-warning';
		if (normalized === 'low') return 'badge-danger';
		return 'badge-info';
	}

	function formatConfidence(value: string | null | undefined): string {
		const normalized = normalizeConfidence(value);
		if (normalized === 'unknown') return 'Unknown';
		return normalized.charAt(0).toUpperCase() + normalized.slice(1);
	}

	function formatDate(value: string | null | undefined): string {
		if (!value) return 'Unknown date';
		const date = new Date(value);
		if (Number.isNaN(date.getTime())) return value;
		return date.toLocaleString('en-US', {
			year: 'numeric',
			month: 'short',
			day: 'numeric',
			hour: '2-digit',
			minute: '2-digit'
		});
	}

	function formatFileSize(bytes: number | null | undefined): string {
		if (!bytes || bytes <= 0) return 'Unknown size';
		if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
		return `${Math.max(1, Math.round(bytes / 1024))} KB`;
	}

	function summarizeStatus(upload: AdminAiMappingUpload): string {
		if (upload.report) return 'Report ready';
		if (upload.reportError) return 'Report parse error';
		if (upload.analysisStatus === 'trigger_failed') return 'Trigger failed';
		if (upload.analysisStatus === 'triggered') return 'Processing';
		if (upload.analysisStatus === 'queued') return 'Queued';
		return upload.analysisStatus || 'Unknown';
	}

	function getStatusBadgeClass(upload: AdminAiMappingUpload): string {
		if (upload.report) return 'badge-success';
		if (upload.reportError || upload.analysisStatus === 'trigger_failed') return 'badge-danger';
		if (upload.analysisStatus === 'triggered' || upload.analysisStatus === 'queued') {
			return 'badge-warning';
		}
		return 'badge-info';
	}

	function getUploadTitle(upload: AdminAiMappingUpload): string {
		return upload.fileName || upload.report?.course || `Upload ${upload.id}`;
	}

	function getSectionCounts(standards: AiMappingMatchedStandard[]) {
		const counts = new Map<string, number>();
		for (const standard of standards) {
			const match = standard.code?.toUpperCase().match(/^(7[A-D])/);
			const section = match?.[1] || 'Other';
			counts.set(section, (counts.get(section) || 0) + 1);
		}
		return Array.from(counts.entries())
			.sort((a, b) => a[0].localeCompare(b[0]))
			.map(([section, count]) => ({ section, count }));
	}

	async function loadReports(isRefresh = false) {
		if (isRefresh) {
			refreshing = true;
		} else {
			loading = true;
		}
		error = null;

		try {
			const response = await fetchFromAPI<AdminAiMappingResponse>('/admin/ai-mappings?limit=12');
			uploads = Array.isArray(response.uploads) ? response.uploads : [];
			outputWarning = response.outputWarning || null;
			batchSelectedUploadIds = batchSelectedUploadIds.filter((id) =>
				uploads.some((upload) => upload.id === id)
			);

			if (selectedUploadId && uploads.some((upload) => upload.id === selectedUploadId)) {
				return;
			}

			selectedUploadId =
				response.latestReportId ||
				uploads.find((upload) => upload.report)?.id ||
				uploads[0]?.id ||
				null;
		} catch (loadError) {
			error = loadError instanceof Error ? loadError.message : 'Failed to load AI mapping reports.';
		} finally {
			loading = false;
			refreshing = false;
		}
	}

	function selectUpload(id: string) {
		selectedUploadId = id;
	}

	function isBatchSelected(id: string): boolean {
		return batchSelectedUploadIds.includes(id);
	}

	function toggleBatchSelection(id: string, checked: boolean) {
		if (checked) {
			if (!batchSelectedUploadIds.includes(id)) {
				batchSelectedUploadIds = [...batchSelectedUploadIds, id];
			}
			return;
		}

		batchSelectedUploadIds = batchSelectedUploadIds.filter((value) => value !== id);
	}

	function toggleSelectAllUploads() {
		if (allUploadsSelected) {
			batchSelectedUploadIds = [];
			return;
		}

		batchSelectedUploadIds = uploads.map((upload) => upload.id);
	}

	function summarizeRerun(
		rerun: AdminAiMappingDeleteResponse['rerun'] | AdminAiMappingBatchDeleteResponse['rerun']
	): string {
		if (!rerun.attempted) {
			return 'No uploads remain, so no rerun was started.';
		}

		if (rerun.status === 'triggered') {
			return `Reran analysis for ${rerun.remainingUploads} remaining upload${rerun.remainingUploads === 1 ? '' : 's'}.`;
		}

		return `Deletion finished, but rerun did not start cleanly: ${rerun.error || rerun.status}.`;
	}

	async function deleteSelectedUpload() {
		if (!selectedUpload || deleting) return;

		const confirmed = confirm(
			`Delete ${getUploadTitle(selectedUpload)}?\n\nThis will remove the Firestore Admin_Uploads record, the uploaded source file, matching AI output JSON files, and then rerun analysis for any uploads that remain.`
		);
		if (!confirmed) return;

		deleting = true;
		actionError = null;
		actionMessage = null;

		try {
			const response = await fetchFromAPI<AdminAiMappingDeleteResponse>(
				`/admin/uploads/${selectedUpload.id}`,
				{ method: 'DELETE' }
			);

			actionMessage =
				`Deleted 1 upload, removed ${response.deletedOutputCount} output file${response.deletedOutputCount === 1 ? '' : 's'}, and ${summarizeRerun(response.rerun)}`;
			batchSelectedUploadIds = batchSelectedUploadIds.filter((id) => id !== selectedUpload.id);
			selectedUploadId = null;
			await loadReports();
		} catch (deleteError) {
			actionError =
				deleteError instanceof Error
					? deleteError.message
					: 'Failed to delete AI mapping upload.';
		} finally {
			deleting = false;
		}
	}

	async function deleteBatchSelectedUploads() {
		if (batchSelectionCount === 0 || deleting) return;

		const selectedTitles = uploads
			.filter((upload) => batchSelectedUploadIds.includes(upload.id))
			.slice(0, 3)
			.map((upload) => getUploadTitle(upload));
		const titlePreview =
			selectedTitles.length === 0
				? ''
				: `\n\nSelected uploads:\n- ${selectedTitles.join('\n- ')}${batchSelectionCount > selectedTitles.length ? `\n- and ${batchSelectionCount - selectedTitles.length} more` : ''}`;

		const confirmed = confirm(
			`Delete ${batchSelectionCount} selected upload${batchSelectionCount === 1 ? '' : 's'} together?${titlePreview}\n\nThis will remove each Firestore Admin_Uploads record, the uploaded source file, matching AI output JSON files, and then rerun analysis once for any uploads that remain.`
		);
		if (!confirmed) return;

		deleting = true;
		actionError = null;
		actionMessage = null;

		try {
			const response = await fetchFromAPI<AdminAiMappingBatchDeleteResponse>(
				'/admin/uploads/batch-delete',
				{
					method: 'POST',
					body: JSON.stringify({ ids: batchSelectedUploadIds })
				}
			);

			const notFoundMessage =
				response.notFoundIds.length > 0
					? ` ${response.notFoundIds.length} requested upload${response.notFoundIds.length === 1 ? ' was' : 's were'} already missing.`
					: '';

			actionMessage =
				`Deleted ${response.deletedCount} upload${response.deletedCount === 1 ? '' : 's'}, removed ${response.deletedOutputCount} output file${response.deletedOutputCount === 1 ? '' : 's'}, and ${summarizeRerun(response.rerun)}${notFoundMessage}`;

			batchSelectedUploadIds = [];
			selectedUploadId = null;
			await loadReports();
		} catch (deleteError) {
			actionError =
				deleteError instanceof Error
					? deleteError.message
					: 'Failed to batch delete AI mapping uploads.';
		} finally {
			deleting = false;
		}
	}
</script>

<div class="admin-card ai-mapping-card">
	<div class="admin-header-simple">
		<div>
			<h2>AI Mapping</h2>
			<p class="admin-subtitle-dark">
				Review the latest syllabus-to-CAPTE mappings generated from admin uploads.
			</p>
		</div>
		<div class="header-actions">
			<button class="btn btn-secondary" type="button" onclick={() => loadReports(true)} disabled={loading || refreshing}>
				{refreshing ? 'Refreshing...' : 'Refresh'}
			</button>
		</div>
	</div>

	{#if outputWarning}
		<div class="alert-message alert-warning ai-warning">
			{outputWarning}
		</div>
	{/if}

	{#if actionError}
		<div class="alert-message alert-error ai-warning">
			{actionError}
		</div>
	{/if}

	{#if actionMessage}
		<div class="success-message ai-warning">
			{actionMessage}
		</div>
	{/if}

	{#if loading}
		<div class="loading-state">
			<div class="spinner"></div>
			<p>Loading AI mapping reports...</p>
		</div>
	{:else if error}
		<div class="error-state">
			<p>{error}</p>
			<button class="btn btn-secondary" type="button" onclick={() => loadReports()}>
				Try again
			</button>
		</div>
	{:else if uploads.length === 0}
		<div class="empty-state">
			<p>No admin-uploaded AI reports found yet.</p>
			<p class="ai-empty-hint">Upload a syllabus from the admin page to generate the first mapping report.</p>
		</div>
	{:else}
		<div class="ai-summary-grid">
			<div class="ai-summary-card">
				<span class="ai-summary-label">Recent Uploads</span>
				<strong>{uploads.length}</strong>
				<span class="ai-summary-meta">{summary.uploadsWithReports} with completed report output</span>
			</div>
			<div class="ai-summary-card">
				<span class="ai-summary-label">Matched Standards</span>
				<strong>{selectedUpload?.matchedCount ?? 0}</strong>
				<span class="ai-summary-meta">in the selected report</span>
			</div>
			<div class="ai-summary-card">
				<span class="ai-summary-label">Evidence Quotes</span>
				<strong>{summary.evidenceCount}</strong>
				<span class="ai-summary-meta">supporting the selected mappings</span>
			</div>
			<div class="ai-summary-card">
				<span class="ai-summary-label">Confidence Mix</span>
				<strong>{summary.highConfidence}/{summary.mediumConfidence}/{summary.lowConfidence}</strong>
				<span class="ai-summary-meta">high / medium / low</span>
			</div>
		</div>

		<div class="ai-layout">
			<aside class="ai-sidebar">
				<div class="ai-sidebar-header">
					<h3 class="admin-section-title">Recent Uploads</h3>
					<p class="ai-sidebar-hint">Latest processed report is selected automatically.</p>
					<p class="ai-sidebar-hint">Select multiple uploads here to delete them together and rerun analysis once.</p>
					<div class="ai-sidebar-actions">
						<button
							class="btn btn-secondary"
							type="button"
							onclick={toggleSelectAllUploads}
							disabled={deleting || refreshing || loading || uploads.length === 0}
						>
							{allUploadsSelected ? 'Clear All' : 'Select All'}
						</button>
						<button
							class="btn btn-danger"
							type="button"
							onclick={deleteBatchSelectedUploads}
							disabled={deleting || refreshing || loading || batchSelectionCount === 0}
						>
							{deleting && batchSelectionCount > 0 ? 'Deleting...' : `Delete Selected (${batchSelectionCount})`}
						</button>
					</div>
				</div>

				<div class="ai-upload-list">
					{#each uploads as upload}
						<div
							class:selected={upload.id === selectedUpload?.id}
							class="ai-upload-item"
						>
							<div class="ai-upload-select-row">
								<label class="ai-upload-checkbox">
									<input
										type="checkbox"
										checked={isBatchSelected(upload.id)}
										onchange={(event) =>
											toggleBatchSelection(
												upload.id,
												(event.currentTarget as HTMLInputElement).checked
											)}
									/>
									<span>Delete in batch</span>
								</label>
								{#if upload.id === selectedUpload?.id}
									<span class="metric-badge">Viewing</span>
								{/if}
							</div>
							<button
								type="button"
								class="ai-upload-card-button"
								onclick={() => selectUpload(upload.id)}
							>
								<div class="ai-upload-top">
									<div>
										<div class="ai-upload-title">{getUploadTitle(upload)}</div>
										<div class="ai-upload-date">{formatDate(upload.uploadedAt)}</div>
									</div>
									<span class={`badge ${getStatusBadgeClass(upload)}`}>{summarizeStatus(upload)}</span>
								</div>
								<div class="ai-upload-meta">
									<span>{formatFileSize(upload.sizeBytes)}</span>
									<span>{upload.matchedCount} matches</span>
								</div>
							</button>
						</div>
					{/each}
				</div>
			</aside>

			<section class="ai-detail">
				{#if selectedUpload}
						<div class="ai-report-hero">
							<div class="ai-report-header-row">
								<div>
								<div class="ai-report-title-row">
									<h3>{getUploadTitle(selectedUpload)}</h3>
									<span class={`badge ${getStatusBadgeClass(selectedUpload)}`}>{summarizeStatus(selectedUpload)}</span>
								</div>
								<p class="ai-report-subtitle">
								Uploaded {formatDate(selectedUpload.uploadedAt)}
								{#if selectedUpload.uploadedByEmail}
									by {selectedUpload.uploadedByEmail}
								{/if}
								</p>
								</div>

								<button
									class="delete-btn"
									type="button"
									onclick={deleteSelectedUpload}
									disabled={deleting || refreshing || loading}
								>
									{deleting ? 'Deleting...' : 'Delete Upload'}
								</button>
							</div>

							<div class="ai-report-meta-grid">
							<div>
								<span class="ai-meta-label">Source path</span>
								<code>{selectedUpload.storagePath || 'Not available'}</code>
							</div>
							<div>
								<span class="ai-meta-label">Output path</span>
								<code>{selectedUpload.outputPath || 'Pending'}</code>
							</div>
						</div>

						{#if selectedUpload.report}
							<div class="ai-section-chips">
								{#each getSectionCounts(matchedStandards) as item}
									<span class="metric-badge">{item.section}: {item.count}</span>
								{/each}
							</div>
						{/if}
					</div>

					{#if selectedUpload.report}
						<div class="ai-standards-list">
							{#each matchedStandards as standard}
								<article class="ai-standard-card">
									<div class="ai-standard-header">
										<div class="ai-standard-title">
											<span class="metric-badge">{standard.code}</span>
											<h4>{standard.description}</h4>
										</div>
										<span class={`badge ${getConfidenceBadgeClass(standard.confidence)}`}>
											{formatConfidence(standard.confidence)} confidence
										</span>
									</div>

									<p class="ai-rationale">{standard.rationale}</p>

									{#if Array.isArray(standard.evidence) && standard.evidence.length > 0}
										<div class="ai-evidence-list">
											{#each standard.evidence as evidence}
												<div class="ai-evidence-item">
													<div class="ai-evidence-chip">{evidence.chunk_id}</div>
													<blockquote>{evidence.quote}</blockquote>
												</div>
											{/each}
										</div>
									{/if}
								</article>
							{/each}
						</div>
					{:else if selectedUpload.analysisStatus === 'triggered' || selectedUpload.analysisStatus === 'queued'}
						<div class="empty-state">
							<p>The AI job has started, but the JSON report is not available yet.</p>
							<p class="ai-empty-hint">Refresh this tab after a minute or two to pick up the completed output.</p>
						</div>
					{:else}
						<div class="error-state">
							<p>{selectedUpload.analysisError || selectedUpload.reportError || 'No parsed AI report is available for this upload yet.'}</p>
						</div>
					{/if}
				{/if}
			</section>
		</div>
	{/if}
</div>

<style>
	.ai-mapping-card {
		min-height: 640px;
	}

	.ai-warning {
		margin: 1rem 1.5rem 0;
	}

	.ai-empty-hint {
		margin-top: 0.35rem;
		color: var(--admin-gray-500);
	}

	.ai-summary-grid {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 1rem;
		padding: 1.5rem;
		border-bottom: 1px solid var(--admin-gray-200);
		background:
			radial-gradient(circle at top left, rgba(59, 130, 246, 0.08), transparent 38%),
			linear-gradient(180deg, var(--admin-slate-50) 0%, var(--admin-white) 100%);
	}

	.ai-summary-card {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		padding: 1rem 1.1rem;
		border: 1px solid var(--admin-gray-200);
		border-radius: var(--admin-radius-lg);
		background: rgba(255, 255, 255, 0.92);
		box-shadow: var(--admin-shadow-sm);
	}

	.ai-summary-card strong {
		font-size: 2rem;
		line-height: 1;
		color: var(--admin-gray-900);
	}

	.ai-summary-label {
		font-size: 0.76rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--admin-blue-700);
	}

	.ai-summary-meta {
		color: var(--admin-gray-500);
		font-size: var(--admin-font-sm);
	}

	.ai-layout {
		display: grid;
		grid-template-columns: 320px minmax(0, 1fr);
		min-height: 520px;
	}

	.ai-sidebar {
		border-right: 1px solid var(--admin-gray-200);
		background: linear-gradient(180deg, var(--admin-slate-50) 0%, var(--admin-white) 100%);
		padding: 1.25rem;
	}

	.ai-sidebar-header {
		margin-bottom: 1rem;
	}

	.ai-sidebar-hint {
		margin: 0.35rem 0 0;
		font-size: var(--admin-font-sm);
		color: var(--admin-gray-500);
	}

	.ai-upload-list {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.ai-upload-item {
		display: flex;
		flex-direction: column;
		gap: 0.7rem;
		padding: 0.85rem 0.9rem;
		border: 1px solid var(--admin-gray-200);
		border-radius: var(--admin-radius-lg);
		background: var(--admin-white);
		text-align: left;
		transition:
			border-color var(--admin-transition-base),
			box-shadow var(--admin-transition-base),
			transform var(--admin-transition-base);
	}

	.ai-upload-item:hover {
		border-color: var(--admin-primary-light);
		box-shadow: var(--admin-shadow-md);
		transform: translateY(-1px);
	}

	.ai-upload-item.selected {
		border-color: var(--admin-primary);
		box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.16);
		background: linear-gradient(180deg, var(--admin-primary-bg-soft) 0%, var(--admin-white) 100%);
	}

	.ai-sidebar-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.6rem;
		margin-top: 0.85rem;
	}

	.ai-upload-select-row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.75rem;
	}

	.ai-upload-checkbox {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		font-size: var(--admin-font-sm);
		font-weight: 600;
		color: var(--admin-slate-700);
		cursor: pointer;
	}

	.ai-upload-checkbox input {
		width: 1rem;
		height: 1rem;
		margin: 0;
		accent-color: var(--admin-primary);
	}

	.ai-upload-card-button {
		display: flex;
		flex-direction: column;
		gap: 0.65rem;
		padding: 0;
		border: none;
		background: transparent;
		text-align: left;
		cursor: pointer;
	}

	.ai-upload-card-button:focus-visible {
		outline: 2px solid rgba(59, 130, 246, 0.45);
		outline-offset: 4px;
		border-radius: var(--admin-radius-md);
	}

	.ai-upload-top {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 0.75rem;
	}

	.ai-upload-title {
		font-weight: 700;
		color: var(--admin-gray-900);
		word-break: break-word;
	}

	.ai-upload-date {
		margin-top: 0.25rem;
		font-size: var(--admin-font-sm);
		color: var(--admin-gray-500);
	}

	.ai-upload-meta {
		display: flex;
		justify-content: space-between;
		gap: 0.75rem;
		font-size: var(--admin-font-sm);
		color: var(--admin-slate-600);
	}

	.ai-detail {
		padding: 1.5rem;
		display: flex;
		flex-direction: column;
		gap: 1rem;
		background:
			radial-gradient(circle at top right, rgba(14, 165, 233, 0.08), transparent 34%),
			var(--admin-white);
	}

	.ai-report-hero {
		padding: 1.25rem;
		border: 1px solid var(--admin-gray-200);
		border-radius: var(--admin-radius-xl);
		background: linear-gradient(180deg, var(--admin-white) 0%, var(--admin-slate-50) 100%);
		box-shadow: var(--admin-shadow-sm);
	}

	.ai-report-title-row {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 1rem;
	}

	.ai-report-header-row {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 1rem;
	}

	.ai-report-title-row h3 {
		margin: 0;
		font-size: 1.5rem;
		color: var(--admin-gray-900);
		word-break: break-word;
	}

	.ai-report-subtitle {
		margin: 0.55rem 0 0;
		color: var(--admin-gray-500);
	}

	.ai-report-meta-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 1rem;
		margin-top: 1rem;
	}

	.ai-report-meta-grid div {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		padding: 0.85rem 1rem;
		border-radius: var(--admin-radius-lg);
		background: rgba(255, 255, 255, 0.86);
		border: 1px solid var(--admin-gray-200);
	}

	.ai-report-meta-grid code {
		font-size: var(--admin-font-sm);
		color: var(--admin-slate-700);
		word-break: break-all;
	}

	.ai-meta-label {
		font-size: 0.72rem;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--admin-gray-500);
	}

	.ai-section-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 1rem;
	}

	.ai-standards-list {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.ai-standard-card {
		padding: 1.15rem 1.25rem;
		border: 1px solid var(--admin-gray-200);
		border-radius: var(--admin-radius-xl);
		background: linear-gradient(180deg, var(--admin-white) 0%, rgba(248, 250, 252, 0.95) 100%);
		box-shadow: var(--admin-shadow-sm);
	}

	.ai-standard-header {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 1rem;
	}

	.ai-standard-title {
		display: flex;
		align-items: flex-start;
		gap: 0.75rem;
	}

	.ai-standard-title h4 {
		margin: 0;
		font-size: 1rem;
		line-height: 1.45;
		color: var(--admin-gray-900);
	}

	.ai-rationale {
		margin: 0.9rem 0 0;
		color: var(--admin-slate-700);
		line-height: 1.6;
	}

	.ai-evidence-list {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
		gap: 0.75rem;
		margin-top: 1rem;
	}

	.ai-evidence-item {
		padding: 0.9rem 1rem;
		border-radius: var(--admin-radius-lg);
		background: linear-gradient(180deg, var(--admin-primary-bg-soft) 0%, rgba(255, 255, 255, 0.96) 100%);
		border: 1px solid rgba(59, 130, 246, 0.18);
	}

	.ai-evidence-chip {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 0.2rem 0.55rem;
		border-radius: var(--admin-radius-full);
		background: var(--admin-white);
		border: 1px solid rgba(59, 130, 246, 0.24);
		font-size: 0.72rem;
		font-weight: 700;
		color: var(--admin-blue-700);
	}

	.ai-evidence-item blockquote {
		margin: 0.65rem 0 0;
		padding-left: 0.85rem;
		border-left: 3px solid rgba(59, 130, 246, 0.26);
		color: var(--admin-slate-700);
		line-height: 1.55;
	}

	@media (max-width: 1200px) {
		.ai-summary-grid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		.ai-layout {
			grid-template-columns: 1fr;
		}

		.ai-sidebar {
			border-right: none;
			border-bottom: 1px solid var(--admin-gray-200);
		}
	}

	@media (max-width: 768px) {
		.ai-summary-grid {
			grid-template-columns: 1fr;
		}

		.ai-report-title-row,
		.ai-report-header-row,
		.ai-standard-header,
		.ai-upload-top,
		.ai-upload-select-row {
			flex-direction: column;
		}

		.ai-report-meta-grid {
			grid-template-columns: 1fr;
		}
	}
</style>
