<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { authStore } from '$lib/stores/auth';
	import { fetchFromAPI, fetchResponseFromAPI } from '$lib/api';
	import type {
		AdminAiMappingEditableResponse,
		AdminAiMappingPreviewDifference,
		AdminAiMappingPreviewEditedResponse,
		AdminAiMappingPreviewMapping,
		AdminAiMappingPreviewStateResponse,
		AdminAiMappingPromoteEditedResponse,
		AdminAiMappingRerunEditedResponse,
		AdminAiMappingSourcePreviewResponse,
		AdminAiMappingSourcePreviewViewerType,
		AiMappingMatchedStandard
	} from '$lib/types';

	type ViewerMode = AdminAiMappingSourcePreviewViewerType | null;

	let uploadId = $state('');
	let requestedPage = $state<number | null>(null);
	let viewerTitle = $state('Embedded Syllabus Viewer');
	let sourceFileName = $state('');

	let loading = $state(true);
	let error = $state<string | null>(null);
	let viewerMode = $state<ViewerMode>(null);
	let viewerMessage = $state<string | null>(null);
	let viewerHtml = $state<string | null>(null);
	let viewerText = $state<string | null>(null);
	let viewerCsvRows = $state<string[][]>([]);
	let pdfObjectUrl = $state<string | null>(null);
	let loadedKey = $state('');

	let editorLoading = $state(true);
	let editorError = $state<string | null>(null);
	let editorMessage = $state<string | null>(null);
	let editorSupported = $state(false);
	let editorText = $state('');
	let editorDraft = $state('');
	let editorHasSavedCopy = $state(false);
	let editorUpdatedAt = $state<string | null>(null);
	let editorUpdatedBy = $state<string | null>(null);
	let editorSourceMode = $state<string | null>(null);
	let editorNotice = $state<string | null>(null);
	let savingEditor = $state(false);
	let previewingEditor = $state(false);
	let rerunningEditor = $state(false);
	let promotingEditor = $state(false);

	let previewLoading = $state(true);
	let previewError = $state<string | null>(null);
	let previewMessage = $state<string | null>(null);
	let previewStatus = $state('not_started');
	let previewOperationName = $state<string | null>(null);
	let previewUpdatedAt = $state<string | null>(null);
	let previewOutputPath = $state<string | null>(null);
	let currentPreviewMapping = $state<AdminAiMappingPreviewMapping | null>(null);
	let draftPreviewMapping = $state<AdminAiMappingPreviewMapping | null>(null);
	let previewDifferences = $state<AdminAiMappingPreviewDifference[]>([]);
	let previewSummary = $state({
		added: 0,
		removed: 0,
		changed: 0,
		unchanged: 0
	});
	let lastPreviewDraftSnapshot = $state('');

	const pdfViewerUrl = $derived.by(() => {
		if (viewerMode !== 'pdf' || !pdfObjectUrl) return null;
		return requestedPage ? `${pdfObjectUrl}#page=${requestedPage}` : pdfObjectUrl;
	});

	const viewerHtmlDocument = $derived.by(() => {
		if (viewerMode !== 'html' || !viewerHtml) return null;
		return buildViewerDocument(viewerHtml, viewerMessage);
	});

	const hasUnsavedChanges = $derived.by(
		() => editorSupported && normalizeEditorValue(editorDraft) !== normalizeEditorValue(editorText)
	);

	const canSaveEditor = $derived.by(
		() =>
			editorSupported &&
			!savingEditor &&
			!previewingEditor &&
			!rerunningEditor &&
			!promotingEditor &&
			Boolean(editorDraft.trim()) &&
			hasUnsavedChanges
	);

	const canPreviewEditor = $derived.by(
		() =>
			editorSupported &&
			!savingEditor &&
			!previewingEditor &&
			!rerunningEditor &&
			!promotingEditor &&
			Boolean(editorDraft.trim())
	);

	const canRerunEditor = $derived.by(
		() =>
			editorSupported &&
			!savingEditor &&
			!previewingEditor &&
			!rerunningEditor &&
			!promotingEditor &&
			Boolean(editorDraft.trim())
	);

	const canPromoteEditor = $derived.by(
		() =>
			editorSupported &&
			!savingEditor &&
			!previewingEditor &&
			!rerunningEditor &&
			!promotingEditor &&
			Boolean(editorDraft.trim())
	);

	const previewIsRunning = $derived.by(() =>
		['queued', 'triggered', 'queued_local', 'triggered_local'].includes(previewStatus)
	);

	const previewNeedsRefresh = $derived.by(
		() =>
			Boolean(lastPreviewDraftSnapshot) &&
			Boolean(draftPreviewMapping) &&
			lastPreviewDraftSnapshot !== normalizeEditorValue(editorDraft)
	);

	const currentPreviewStandards = $derived.by(
		() => sortMatchedStandards(currentPreviewMapping?.matchedStandards || [])
	);

	const draftPreviewStandards = $derived.by(
		() => sortMatchedStandards(draftPreviewMapping?.matchedStandards || [])
	);

	const previewDifferenceStatusByCode = $derived.by(() => {
		const map = new Map<string, string>();
		for (const difference of previewDifferences) {
			const code = String(difference.code || '').trim().toUpperCase();
			if (!code) continue;
			map.set(code, difference.status);
		}
		return map;
	});

	const editorUpdatedLabel = $derived.by(() => {
		if (!editorUpdatedAt) {
			return editorHasSavedCopy ? 'Saved working copy' : 'Working copy not saved yet';
		}

		const formatted = formatTimestamp(editorUpdatedAt);
		const actor = editorUpdatedBy ? ` by ${editorUpdatedBy}` : '';
		return `Last saved ${formatted}${actor}`;
	});

	const hasEditorPanel = $derived.by(
		() => editorLoading || editorSupported || Boolean(editorError) || Boolean(editorMessage)
	);

	onMount(() => {
		if (typeof window === 'undefined') return;

		const url = new URL(window.location.href);
		uploadId = String(url.searchParams.get('uploadId') || '').trim();
		viewerTitle =
			String(url.searchParams.get('title') || '').trim() || 'Embedded Syllabus Viewer';
		sourceFileName = String(url.searchParams.get('fileName') || '').trim();

		const pageValue = Number(url.searchParams.get('page'));
		requestedPage = Number.isFinite(pageValue) && pageValue > 0 ? pageValue : null;
	});

	onDestroy(() => {
		if (pdfObjectUrl) {
			URL.revokeObjectURL(pdfObjectUrl);
		}
	});

	$effect(() => {
		if ($authStore.loading) return;

		if (!$authStore.user) {
			loading = false;
			editorLoading = false;
			error = 'Please sign in to view this syllabus preview.';
			return;
		}

		if ($authStore.role !== 'admin') {
			loading = false;
			editorLoading = false;
			error = 'Admin access is required to view this syllabus preview.';
			return;
		}

		if (!uploadId) {
			loading = false;
			editorLoading = false;
			error = 'No syllabus upload was provided for this viewer tab.';
			return;
		}

		const nextKey = `${uploadId}:${requestedPage ?? 'all'}`;
		if (loadedKey === nextKey) return;
		loadedKey = nextKey;
		void Promise.all([loadViewer(), loadEditable(), loadPreviewAnalysis()]);
	});

	$effect(() => {
		if (!uploadId || !previewIsRunning) return;

		const timer = window.setInterval(() => {
			if (previewingEditor || savingEditor || rerunningEditor || promotingEditor) return;
			void loadPreviewAnalysis(false);
		}, 5000);

		return () => window.clearInterval(timer);
	});

	function setPdfObjectUrl(nextUrl: string | null) {
		if (pdfObjectUrl && pdfObjectUrl !== nextUrl) {
			URL.revokeObjectURL(pdfObjectUrl);
		}
		pdfObjectUrl = nextUrl;
	}

	function escapeHtml(value: string): string {
		return value
			.replaceAll('&', '&amp;')
			.replaceAll('<', '&lt;')
			.replaceAll('>', '&gt;')
			.replaceAll('"', '&quot;')
			.replaceAll("'", '&#39;');
	}

	function normalizeEditorValue(value: string): string {
		return value.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
	}

	function formatTimestamp(value: string): string {
		const date = new Date(value);
		if (Number.isNaN(date.getTime())) {
			return value;
		}

		return new Intl.DateTimeFormat(undefined, {
			dateStyle: 'medium',
			timeStyle: 'short'
		}).format(date);
	}

	function buildViewerDocument(contentHtml: string, note: string | null = null): string {
		const noteMarkup = note ? `<p class="preview-note">${escapeHtml(note)}</p>` : '';
		return `<!doctype html>
<html lang="en">
<head>
	<meta charset="utf-8" />
	<meta name="viewport" content="width=device-width, initial-scale=1" />
	<title>Embedded syllabus preview</title>
	<style>
		:root {
			color-scheme: light;
			font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
		}
		* { box-sizing: border-box; }
		body {
			margin: 0;
			background: #f8fafc;
			color: #0f172a;
		}
		main {
			max-width: 960px;
			margin: 0 auto;
			padding: 2rem 1.25rem 3rem;
		}
		.preview-note {
			margin: 0 0 1rem;
			padding: 0.85rem 1rem;
			border: 1px solid #cbd5e1;
			border-radius: 0.9rem;
			background: #ffffff;
			color: #475569;
			font-size: 0.95rem;
			line-height: 1.55;
		}
		img {
			max-width: 100%;
			height: auto;
		}
		table {
			border-collapse: collapse;
			width: 100%;
		}
		td,
		th {
			border: 1px solid #cbd5e1;
			padding: 0.55rem 0.7rem;
			text-align: left;
			vertical-align: top;
		}
		p,
		li,
		td,
		th,
		blockquote {
			line-height: 1.65;
		}
		blockquote {
			margin-left: 0;
			padding-left: 1rem;
			border-left: 4px solid #cbd5e1;
			color: #334155;
		}
		pre {
			white-space: pre-wrap;
		}
	</style>
</head>
<body>
	<main>
		${noteMarkup}
		${contentHtml}
	</main>
</body>
</html>`;
	}

	function parseCsvText(value: string): string[][] {
		const rows: string[][] = [];
		let currentRow: string[] = [];
		let currentCell = '';
		let inQuotes = false;

		for (let index = 0; index < value.length; index += 1) {
			const character = value[index];
			const nextCharacter = value[index + 1];

			if (character === '"') {
				if (inQuotes && nextCharacter === '"') {
					currentCell += '"';
					index += 1;
					continue;
				}

				inQuotes = !inQuotes;
				continue;
			}

			if (!inQuotes && (character === ',' || character === '\t')) {
				currentRow.push(currentCell);
				currentCell = '';
				continue;
			}

			if (!inQuotes && (character === '\n' || character === '\r')) {
				if (character === '\r' && nextCharacter === '\n') {
					index += 1;
				}

				currentRow.push(currentCell);
				rows.push(currentRow);
				currentRow = [];
				currentCell = '';
				continue;
			}

			currentCell += character;
		}

		if (currentCell.length > 0 || currentRow.length > 0) {
			currentRow.push(currentCell);
			rows.push(currentRow);
		}

		return rows.filter((row) => row.some((cell) => cell.trim().length > 0));
	}

	function formatOpenSourceError(viewerError: unknown): string {
		const message =
			viewerError instanceof Error ? viewerError.message : 'Unable to open the source syllabus.';

		if (message.includes('HTTP 404')) {
			return 'The source syllabus file could not be found for this upload.';
		}

		if (message.includes('HTTP 401') || message.includes('HTTP 403')) {
			return 'Your session no longer has access to this syllabus file. Refresh the page and sign in again if needed.';
		}

		return message;
	}

	function formatEditorError(editorLoadError: unknown): string {
		const message =
			editorLoadError instanceof Error ? editorLoadError.message : 'Unable to load the working copy.';

		if (message.includes('HTTP 404')) {
			return 'This syllabus upload could not be found anymore.';
		}

		if (message.includes('HTTP 401') || message.includes('HTTP 403')) {
			return 'Your session no longer has access to edit this syllabus. Refresh the page and sign in again if needed.';
		}

		if (message.includes('HTTP 413')) {
			return 'The working copy is too large to save right now.';
		}

		return message;
	}

	function formatPreviewError(previewLoadError: unknown): string {
		const message =
			previewLoadError instanceof Error
				? previewLoadError.message
				: 'Unable to load the mapping preview.';

		if (message.includes('HTTP 404')) {
			return 'This syllabus upload could not be found anymore.';
		}

		if (message.includes('HTTP 401') || message.includes('HTTP 403')) {
			return 'Your session no longer has access to preview this syllabus analysis.';
		}

		return message;
	}

	function sortMatchedStandards(standards: AiMappingMatchedStandard[]): AiMappingMatchedStandard[] {
		return [...standards].sort((left, right) =>
			String(left.code || '').localeCompare(String(right.code || ''))
		);
	}

	function summarizePreviewSource(mapping: AdminAiMappingPreviewMapping | null): string {
		if (!mapping) return 'No mapping loaded yet.';
		if (mapping.source === 'review_copy') {
			return mapping.reviewStatus === 'approved'
				? 'Current approved review copy'
				: 'Current syllabus review copy';
		}
		if (mapping.source === 'current_output') {
			return 'Latest generated mapping output';
		}
		if (mapping.source === 'preview_output') {
			return 'Draft preview from the edited working copy';
		}
		return 'Mapping snapshot';
	}

	function formatPreviewStatus(status: string): string {
		switch (status) {
			case 'queued':
				return 'Queued';
			case 'triggered':
				return 'Running';
			case 'completed':
				return 'Ready';
			case 'analysis_failed':
				return 'Failed';
			case 'trigger_failed':
				return 'Start failed';
			default:
				return 'Not started';
		}
	}

	function formatPreviewStatusHint(status: string, message: string | null): string {
		if (status === 'completed') {
			return message || 'The draft mapping preview is ready to compare.';
		}
		if (status === 'analysis_failed' || status === 'trigger_failed') {
			return message || 'The draft mapping preview could not be generated.';
		}
		if (status === 'queued' || status === 'triggered') {
			return message || 'The draft mapping preview is running now.';
		}
		return message || 'Run a draft preview to compare your edited working copy to the current mapping.';
	}

	function getDifferenceLabelForStandard(code: string): string {
		const status = previewDifferenceStatusByCode.get(String(code || '').trim().toUpperCase()) || 'unchanged';
		switch (status) {
			case 'added':
				return 'Added';
			case 'removed':
				return 'Removed';
			case 'changed':
				return 'Changed';
			default:
				return 'Unchanged';
		}
	}

	function applyPreviewPayload(payload: AdminAiMappingPreviewStateResponse) {
		previewStatus = String(payload.status || 'not_started');
		previewOperationName = payload.operationName || null;
		previewUpdatedAt = payload.updatedAt || null;
		previewOutputPath = payload.previewOutputPath || null;
		currentPreviewMapping = payload.currentMapping || null;
		draftPreviewMapping = payload.draftMapping || null;
		previewDifferences = Array.isArray(payload.differences) ? payload.differences : [];
		previewSummary = payload.summary || {
			added: 0,
			removed: 0,
			changed: 0,
			unchanged: 0
		};
		previewMessage = payload.message || null;
	}

	function applyEditablePayload(payload: AdminAiMappingEditableResponse) {
		editorSupported = payload.editable && payload.editorType === 'text';
		editorMessage = payload.message || null;
		editorHasSavedCopy = payload.hasSavedCopy;
		editorUpdatedAt = payload.updatedAt || null;
		editorUpdatedBy = payload.updatedBy || null;
		editorSourceMode = payload.analysisSourceMode || 'original';
		editorText = payload.text || '';
		editorDraft = payload.text || '';
		sourceFileName = payload.fileName || sourceFileName;
	}

	async function fetchSourceFileBlob(): Promise<Blob> {
		const response = await fetchResponseFromAPI(`/admin/uploads/${uploadId}/file`, {
			headers: {
				Accept: 'application/octet-stream'
			}
		});
		return await response.blob();
	}

	async function loadViewer() {
		loading = true;
		error = null;
		viewerMode = null;
		viewerMessage = null;
		viewerHtml = null;
		viewerText = null;
		viewerCsvRows = [];
		setPdfObjectUrl(null);

		try {
			const preview = await fetchFromAPI<AdminAiMappingSourcePreviewResponse>(
				`/admin/uploads/${uploadId}/preview`
			);
			viewerMode = preview.viewerType;
			viewerMessage = preview.message || null;
			viewerHtml = preview.html || null;
			viewerText = preview.text || null;
			viewerCsvRows = preview.viewerType === 'csv' ? parseCsvText(preview.text || '') : [];
			sourceFileName = preview.fileName || sourceFileName;

			if (preview.viewerType === 'pdf') {
				const fileBlob = await fetchSourceFileBlob();
				setPdfObjectUrl(URL.createObjectURL(fileBlob));
			}
		} catch (viewerError) {
			error = formatOpenSourceError(viewerError);
		} finally {
			loading = false;
		}
	}

	async function loadEditable() {
		editorLoading = true;
		editorError = null;

		try {
			const editable = await fetchFromAPI<AdminAiMappingEditableResponse>(
				`/admin/uploads/${uploadId}/editable`
			);
			applyEditablePayload(editable);
		} catch (editableError) {
			editorSupported = false;
			editorText = '';
			editorDraft = '';
			editorError = formatEditorError(editableError);
		} finally {
			editorLoading = false;
		}
	}

	async function loadPreviewAnalysis(showSpinner = true) {
		if (showSpinner) {
			previewLoading = true;
		}
		previewError = null;

		try {
			const preview = await fetchFromAPI<AdminAiMappingPreviewStateResponse>(
				`/admin/uploads/${uploadId}/preview-edited-analysis`
			);
			applyPreviewPayload(preview);
		} catch (previewLoadError) {
			previewError = formatPreviewError(previewLoadError);
		} finally {
			previewLoading = false;
		}
	}

	async function saveWorkingCopy() {
		if (!editorSupported) return;
		if (!editorDraft.trim()) {
			editorError = 'Add some content before saving the working copy.';
			return;
		}

		savingEditor = true;
		editorError = null;
		editorNotice = null;

		try {
			const response = await fetchFromAPI<AdminAiMappingEditableResponse>(
				`/admin/uploads/${uploadId}/editable`,
				{
					method: 'PUT',
					body: JSON.stringify({
						text: editorDraft
					})
				}
			);

			applyEditablePayload(response);
			editorNotice = response.message || 'Working copy saved.';
		} catch (saveError) {
			editorError = formatEditorError(saveError);
		} finally {
			savingEditor = false;
		}
	}

	async function previewEditedAnalysis() {
		if (!editorSupported) return;
		if (!editorDraft.trim()) {
			editorError = 'Add some content before previewing mapping changes.';
			return;
		}

		previewingEditor = true;
		previewError = null;
		editorError = null;
		editorNotice = null;
		previewMessage = 'Starting draft mapping preview from the working copy...';
		lastPreviewDraftSnapshot = normalizeEditorValue(editorDraft);

		try {
			const response = await fetchFromAPI<AdminAiMappingPreviewEditedResponse>(
				`/admin/uploads/${uploadId}/preview-edited-analysis`,
				{
					method: 'POST',
					body: JSON.stringify({
						text: editorDraft
					})
				}
			);

			previewStatus = response.analysis?.status || 'queued';
			previewOperationName = response.analysis?.operationName || null;
			previewOutputPath = null;
			draftPreviewMapping = null;
			previewDifferences = [];
			previewSummary = {
				added: 0,
				removed: 0,
				changed: 0,
				unchanged: 0
			};
			previewMessage = response.message || 'Draft mapping preview started.';
			await Promise.all([loadEditable(), loadPreviewAnalysis(false)]);
		} catch (previewStartError) {
			previewError = formatPreviewError(previewStartError);
		} finally {
			previewingEditor = false;
		}
	}

	async function rerunFromEditedCopy() {
		if (!editorSupported) return;
		if (!editorDraft.trim()) {
			editorError = 'Add some content before rerunning analysis from the working copy.';
			return;
		}

		rerunningEditor = true;
		editorError = null;
		editorNotice = null;

		try {
			const response = await fetchFromAPI<AdminAiMappingRerunEditedResponse>(
				`/admin/uploads/${uploadId}/rerun-edited`,
				{
					method: 'POST',
					body: JSON.stringify({
						text: editorDraft
					})
				}
			);

			editorNotice = response.message || 'Analysis restarted from the working copy.';
			await loadEditable();
		} catch (rerunError) {
			editorError = formatEditorError(rerunError);
		} finally {
			rerunningEditor = false;
		}
	}

	async function promoteEditedCopyToOriginal() {
		if (!editorSupported) return;
		if (!editorDraft.trim()) {
			editorError = 'Add some content before replacing the original file.';
			return;
		}

		promotingEditor = true;
		editorError = null;
		editorNotice = null;

		try {
			const response = await fetchFromAPI<AdminAiMappingPromoteEditedResponse>(
				`/admin/uploads/${uploadId}/promote-edited`,
				{
					method: 'POST',
					body: JSON.stringify({
						text: editorDraft
					})
				}
			);

			sourceFileName = response.fileName || sourceFileName;
			editorNotice =
				response.message || 'The edited working copy is now the official source file.';
			await Promise.all([loadViewer(), loadEditable()]);
		} catch (promoteError) {
			editorError = formatEditorError(promoteError);
		} finally {
			promotingEditor = false;
		}
	}

	function discardEditorChanges() {
		editorDraft = editorText;
		editorNotice = 'Unsaved changes were discarded.';
		editorError = null;
	}

	async function openOriginalFile() {
		if (!uploadId) return;

		try {
			const fileBlob = await fetchSourceFileBlob();
			const objectUrl = URL.createObjectURL(fileBlob);
			const targetUrl =
				requestedPage && viewerMode === 'pdf' ? `${objectUrl}#page=${requestedPage}` : objectUrl;
			const previewWindow = window.open(targetUrl, '_blank', 'noopener,noreferrer');
			if (!previewWindow) {
				throw new Error('Popup blocked. Please allow popups for this site and try again.');
			}
			setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
		} catch (viewerError) {
			error = formatOpenSourceError(viewerError);
		}
	}
</script>

<svelte:head>
	<title>{viewerTitle}</title>
</svelte:head>

{#if $authStore.loading}
	<div class="viewer-shell viewer-center">
		<p>Loading your session...</p>
	</div>
{:else if loading && editorLoading}
	<div class="viewer-shell viewer-center">
		<p>Loading the syllabus viewer workspace...</p>
	</div>
{:else}
	<div class="viewer-shell">
		<header class="viewer-header">
			<div class="viewer-copy">
				<p class="viewer-eyebrow">Syllabus workspace</p>
				<h1>{viewerTitle}</h1>
				<p class="viewer-subtitle">{sourceFileName || 'Original uploaded source file'}</p>
			</div>
			<div class="viewer-actions">
				{#if requestedPage}
					<span class="viewer-badge">Page {requestedPage}</span>
				{/if}
				{#if editorSourceMode === 'working_copy'}
					<span class="viewer-badge viewer-badge-success">Using edited working copy</span>
				{/if}
				<a class="viewer-btn viewer-btn-secondary" href="/admin">Back to Admin</a>
				<button class="viewer-btn viewer-btn-primary" type="button" onclick={openOriginalFile}>
					Open Original File
				</button>
			</div>
		</header>

		<div class="viewer-workspace" class:viewer-workspace-editor={hasEditorPanel}>
			<section class="viewer-panel viewer-preview-panel">
				<div class="viewer-panel-header">
					<div>
						<p class="viewer-panel-eyebrow">Original upload</p>
						<h2>Preview</h2>
					</div>
				</div>

				{#if error}
					<div class="viewer-center viewer-empty">
						<p class="viewer-error">{error}</p>
					</div>
				{:else if loading}
					<div class="viewer-center viewer-empty">
						<p>Loading the original file preview...</p>
					</div>
				{:else if viewerMode === 'pdf' && pdfViewerUrl}
					<iframe class="viewer-frame" src={pdfViewerUrl} title={viewerTitle}></iframe>
				{:else if viewerMode === 'html' && viewerHtmlDocument}
					<iframe
						class="viewer-frame viewer-frame-html"
						srcdoc={viewerHtmlDocument}
						title={viewerTitle}
						sandbox=""
					></iframe>
				{:else if viewerMode === 'csv'}
					{#if viewerCsvRows.length > 0}
						<div class="viewer-table-wrap">
							<table class="viewer-table">
								<thead>
									<tr>
										{#each viewerCsvRows[0] as cell, cellIndex}
											<th scope="col">{cell || `Column ${cellIndex + 1}`}</th>
										{/each}
									</tr>
								</thead>
								<tbody>
									{#each viewerCsvRows.slice(1) as row}
										<tr>
											{#each row as cell}
												<td>{cell}</td>
											{/each}
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					{:else if viewerText}
						<pre class="viewer-text">{viewerText}</pre>
					{:else}
						<div class="viewer-center viewer-empty">
							<p>{viewerMessage || 'This CSV file did not contain previewable rows.'}</p>
						</div>
					{/if}
					{#if viewerMessage}
						<p class="viewer-note">{viewerMessage}</p>
					{/if}
				{:else if viewerMode === 'text' && viewerText}
					<pre class="viewer-text">{viewerText}</pre>
					{#if viewerMessage}
						<p class="viewer-note">{viewerMessage}</p>
					{/if}
				{:else}
					<div class="viewer-center viewer-empty">
						<p>{viewerMessage || 'Embedded preview is not available for this file yet.'}</p>
					</div>
				{/if}
			</section>

			{#if hasEditorPanel}
				<section class="viewer-panel viewer-editor-panel">
					<div class="viewer-panel-header viewer-editor-header">
						<div>
							<p class="viewer-panel-eyebrow">Working copy</p>
							<h2>Editor</h2>
							<p class="viewer-editor-subtitle">
								Save changes here as a working copy, rerun analysis from it, or promote it so it becomes the official uploaded source file.
							</p>
						</div>
						{#if editorHasSavedCopy}
							<span class="viewer-badge viewer-badge-neutral">Saved copy</span>
						{/if}
					</div>

					{#if editorLoading}
						<div class="viewer-center viewer-empty">
							<p>Preparing the editable working copy...</p>
						</div>
					{:else if editorError}
						<div class="viewer-center viewer-empty">
							<p class="viewer-error">{editorError}</p>
						</div>
					{:else if editorSupported}
						<div class="viewer-editor-meta">
							<span>{editorUpdatedLabel}</span>
							<span>
								Current analysis source:
								<strong>{editorSourceMode === 'working_copy' ? 'Working copy' : 'Original upload'}</strong>
							</span>
						</div>

						{#if editorMessage}
							<p class="viewer-note viewer-note-inline">{editorMessage}</p>
						{/if}

						{#if editorNotice}
							<p class="viewer-success">{editorNotice}</p>
						{/if}

						<textarea
							class="viewer-editor-textarea"
							bind:value={editorDraft}
							spellcheck="false"
							placeholder="The editable working copy will appear here."
						></textarea>

						<div class="viewer-editor-actions">
							<button
								class="viewer-btn viewer-btn-secondary"
								type="button"
								onclick={discardEditorChanges}
								disabled={
									!hasUnsavedChanges ||
									savingEditor ||
									previewingEditor ||
									rerunningEditor ||
									promotingEditor
								}
							>
								Discard Changes
							</button>
							<button
								class="viewer-btn viewer-btn-secondary"
								type="button"
								onclick={saveWorkingCopy}
								disabled={!canSaveEditor}
							>
								{savingEditor ? 'Saving...' : 'Save Changes'}
							</button>
							<button
								class="viewer-btn viewer-btn-secondary"
								type="button"
								onclick={previewEditedAnalysis}
								disabled={!canPreviewEditor}
							>
								{previewingEditor ? 'Starting Preview...' : 'Preview Mapping Changes'}
							</button>
							<button
								class="viewer-btn viewer-btn-primary"
								type="button"
								onclick={rerunFromEditedCopy}
								disabled={!canRerunEditor}
							>
								{rerunningEditor ? 'Restarting Analysis...' : 'Rerun Analysis From Edited Copy'}
							</button>
							<button
								class="viewer-btn viewer-btn-success"
								type="button"
								onclick={promoteEditedCopyToOriginal}
								disabled={!canPromoteEditor}
							>
								{promotingEditor ? 'Replacing Original...' : 'Replace Original With Edited Copy'}
							</button>
						</div>

						<section class="viewer-diff-panel">
							<div class="viewer-diff-header">
								<div>
									<p class="viewer-panel-eyebrow">Draft analysis preview</p>
									<h3>Mapping Comparison</h3>
									<p class="viewer-diff-subtitle">
										Preview the syllabus-to-CAPTE mapping from this working copy before you update the real review queue.
									</p>
								</div>
								<div class="viewer-diff-status">
									<span
										class={`viewer-badge ${
											previewStatus === 'completed'
												? 'viewer-badge-success'
												: previewStatus === 'analysis_failed' || previewStatus === 'trigger_failed'
													? 'viewer-badge-danger'
													: previewStatus === 'queued' || previewStatus === 'triggered'
														? 'viewer-badge-warning'
														: 'viewer-badge-neutral'
										}`}
									>
										{formatPreviewStatus(previewStatus)}
									</span>
									{#if previewUpdatedAt}
										<span class="viewer-diff-updated">Updated {formatTimestamp(previewUpdatedAt)}</span>
									{/if}
								</div>
							</div>

							{#if previewError}
								<p class="viewer-error viewer-inline-error">{previewError}</p>
							{:else if previewLoading}
								<p class="viewer-note viewer-note-inline">Loading the current mapping comparison...</p>
							{:else}
								<p class="viewer-note viewer-note-inline">
									{formatPreviewStatusHint(previewStatus, previewMessage)}
								</p>

								{#if previewNeedsRefresh}
									<p class="viewer-warning">
										The draft preview below no longer matches your current editor text. Run
										`Preview Mapping Changes` again to refresh it.
									</p>
								{/if}

								{#if previewOperationName && previewIsRunning}
									<p class="viewer-note viewer-note-inline">
										Preview operation: <code>{previewOperationName}</code>
									</p>
								{/if}

								{#if previewStatus === 'completed' && draftPreviewMapping}
									<div class="viewer-diff-summary-grid">
										<div class="viewer-diff-summary-card">
											<span class="viewer-diff-summary-label">Added</span>
											<strong>{previewSummary.added}</strong>
										</div>
										<div class="viewer-diff-summary-card">
											<span class="viewer-diff-summary-label">Removed</span>
											<strong>{previewSummary.removed}</strong>
										</div>
										<div class="viewer-diff-summary-card">
											<span class="viewer-diff-summary-label">Changed</span>
											<strong>{previewSummary.changed}</strong>
										</div>
										<div class="viewer-diff-summary-card">
											<span class="viewer-diff-summary-label">Unchanged</span>
											<strong>{previewSummary.unchanged}</strong>
										</div>
									</div>
								{/if}

								<div class="viewer-diff-columns">
									<section class="viewer-diff-column">
										<div class="viewer-diff-column-header">
											<div>
												<h4>Current Mapping</h4>
												<p>{summarizePreviewSource(currentPreviewMapping)}</p>
											</div>
											{#if currentPreviewMapping}
												<span class="viewer-badge viewer-badge-neutral">
													{currentPreviewStandards.length} standard(s)
												</span>
											{/if}
										</div>

										{#if currentPreviewMapping && currentPreviewStandards.length > 0}
											<div class="viewer-diff-card-stack">
												{#each currentPreviewStandards as standard}
													<article class="viewer-standard-card">
														<div class="viewer-standard-card-header">
															<div>
																<strong>{standard.code}</strong>
																<span>{standard.description}</span>
															</div>
															<div class="viewer-standard-badges">
																<span class="viewer-standard-diff">
																	{getDifferenceLabelForStandard(standard.code)}
																</span>
																<span class="viewer-standard-confidence">
																	{standard.confidence}
																</span>
															</div>
														</div>
														{#if standard.rationale}
															<p class="viewer-standard-rationale">{standard.rationale}</p>
														{/if}
														{#if standard.evidence?.length}
															<ul class="viewer-standard-evidence-list">
																{#each standard.evidence as evidence}
																	<li>
																		<strong>{evidence.chunk_id}</strong>
																		<span>{evidence.quote}</span>
																	</li>
																{/each}
															</ul>
														{/if}
													</article>
												{/each}
											</div>
										{:else}
											<div class="viewer-empty viewer-empty-inline">
												<p>No current mapping is available for comparison yet.</p>
											</div>
										{/if}
									</section>

									<section class="viewer-diff-column">
										<div class="viewer-diff-column-header">
											<div>
												<h4>Draft Mapping</h4>
												<p>
													{draftPreviewMapping
														? summarizePreviewSource(draftPreviewMapping)
														: 'The draft preview will appear here after you run it.'}
												</p>
											</div>
											{#if draftPreviewMapping}
												<span class="viewer-badge viewer-badge-neutral">
													{draftPreviewStandards.length} standard(s)
												</span>
											{/if}
										</div>

										{#if draftPreviewMapping && draftPreviewStandards.length > 0}
											<div class="viewer-diff-card-stack">
												{#each draftPreviewStandards as standard}
													<article class="viewer-standard-card viewer-standard-card-draft">
														<div class="viewer-standard-card-header">
															<div>
																<strong>{standard.code}</strong>
																<span>{standard.description}</span>
															</div>
															<div class="viewer-standard-badges">
																<span class="viewer-standard-diff">
																	{getDifferenceLabelForStandard(standard.code)}
																</span>
																<span class="viewer-standard-confidence">
																	{standard.confidence}
																</span>
															</div>
														</div>
														{#if standard.rationale}
															<p class="viewer-standard-rationale">{standard.rationale}</p>
														{/if}
														{#if standard.evidence?.length}
															<ul class="viewer-standard-evidence-list">
																{#each standard.evidence as evidence}
																	<li>
																		<strong>{evidence.chunk_id}</strong>
																		<span>{evidence.quote}</span>
																	</li>
																{/each}
															</ul>
														{/if}
													</article>
												{/each}
											</div>
										{:else if previewStatus === 'completed'}
											<div class="viewer-empty viewer-empty-inline">
												<p>The draft preview did not return any matched standards.</p>
											</div>
										{:else}
											<div class="viewer-empty viewer-empty-inline">
												<p>Run `Preview Mapping Changes` to generate a draft comparison.</p>
											</div>
										{/if}
									</section>
								</div>
							{/if}
						</section>
					{:else}
						<div class="viewer-center viewer-empty">
							<p>{editorMessage || 'Editing is not available for this file yet.'}</p>
						</div>
					{/if}
				</section>
			{/if}
		</div>
	</div>
{/if}

<style>
	.viewer-shell {
		max-width: 1600px;
		margin: 0 auto;
		padding: 1.5rem;
	}

	.viewer-center {
		min-height: 50vh;
		display: flex;
		align-items: center;
		justify-content: center;
		text-align: center;
		color: #475569;
	}

	.viewer-header {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 1rem;
		flex-wrap: wrap;
		margin-bottom: 1rem;
		padding: 1.1rem 1.25rem;
		border: 1px solid #dbe3ee;
		border-radius: 1.25rem;
		background:
			radial-gradient(circle at top left, rgba(59, 130, 246, 0.08), transparent 38%),
			linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
		box-shadow: 0 18px 42px rgba(15, 23, 42, 0.08);
	}

	.viewer-copy {
		min-width: 0;
		flex: 1 1 420px;
	}

	.viewer-eyebrow,
	.viewer-panel-eyebrow {
		margin: 0;
		font-size: 0.74rem;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #64748b;
	}

	.viewer-copy h1,
	.viewer-panel-header h2 {
		margin: 0.4rem 0 0;
		color: #0f172a;
		overflow-wrap: anywhere;
		word-break: break-word;
	}

	.viewer-copy h1 {
		font-size: clamp(1.6rem, 1.1rem + 1.3vw, 2.2rem);
	}

	.viewer-panel-header h2 {
		font-size: 1.3rem;
	}

	.viewer-subtitle,
	.viewer-editor-subtitle {
		margin: 0.55rem 0 0;
		color: #64748b;
		overflow-wrap: anywhere;
		word-break: break-word;
	}

	.viewer-editor-subtitle {
		font-size: 0.95rem;
		line-height: 1.55;
	}

	.viewer-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.7rem;
		align-items: center;
	}

	.viewer-badge {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 0.45rem 0.75rem;
		border-radius: 999px;
		background: #dbeafe;
		color: #1d4ed8;
		font-size: 0.8rem;
		font-weight: 700;
	}

	.viewer-badge-success {
		background: #dcfce7;
		color: #166534;
	}

	.viewer-badge-warning {
		background: #fef3c7;
		color: #b45309;
	}

	.viewer-badge-danger {
		background: #fee2e2;
		color: #b91c1c;
	}

	.viewer-badge-neutral {
		background: #e2e8f0;
		color: #334155;
	}

	.viewer-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 2.85rem;
		padding: 0.7rem 1rem;
		border-radius: 0.9rem;
		border: 1px solid transparent;
		font: inherit;
		font-weight: 700;
		text-decoration: none;
		cursor: pointer;
		transition:
			transform 0.15s ease,
			box-shadow 0.15s ease,
			background 0.15s ease;
	}

	.viewer-btn:hover:enabled {
		transform: translateY(-1px);
		box-shadow: 0 10px 24px rgba(15, 23, 42, 0.08);
	}

	.viewer-btn:disabled {
		cursor: not-allowed;
		opacity: 0.58;
		box-shadow: none;
	}

	.viewer-btn-primary {
		background: #2563eb;
		border-color: #2563eb;
		color: #ffffff;
	}

	.viewer-btn-success {
		background: #0f766e;
		border-color: #0f766e;
		color: #ffffff;
	}

	.viewer-btn-secondary {
		background: #ffffff;
		border-color: #cbd5e1;
		color: #334155;
	}

	.viewer-workspace {
		display: grid;
		gap: 1rem;
	}

	.viewer-workspace-editor {
		grid-template-columns: minmax(0, 1.15fr) minmax(360px, 0.85fr);
		align-items: start;
	}

	.viewer-panel {
		border: 1px solid #dbe3ee;
		border-radius: 1.25rem;
		background: #ffffff;
		box-shadow: 0 18px 42px rgba(15, 23, 42, 0.08);
		overflow: hidden;
		min-width: 0;
	}

	.viewer-panel-header {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 1rem;
		padding: 1rem 1.15rem;
		border-bottom: 1px solid #dbe3ee;
		background: linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
	}

	.viewer-editor-header {
		align-items: center;
	}

	.viewer-frame {
		display: block;
		width: 100%;
		min-height: calc(100vh - 255px);
		border: none;
		background: #ffffff;
	}

	.viewer-frame-html {
		background: #f8fafc;
	}

	.viewer-table-wrap {
		max-height: calc(100vh - 295px);
		overflow: auto;
	}

	.viewer-table {
		width: max-content;
		min-width: 100%;
		border-collapse: collapse;
	}

	.viewer-table th,
	.viewer-table td {
		padding: 0.85rem 0.95rem;
		border: 1px solid #dbe3ee;
		text-align: left;
		vertical-align: top;
		background: #ffffff;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		word-break: break-word;
	}

	.viewer-table th {
		position: sticky;
		top: 0;
		z-index: 1;
		background: #f8fafc;
		color: #334155;
	}

	.viewer-text {
		margin: 0;
		padding: 1.2rem 1.25rem;
		max-height: calc(100vh - 295px);
		overflow: auto;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		word-break: break-word;
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.95rem;
		line-height: 1.62;
		color: #334155;
	}

	.viewer-note {
		margin: 0;
		padding: 0.9rem 1.25rem 1rem;
		border-top: 1px solid #dbe3ee;
		background: #f8fafc;
		color: #64748b;
		font-size: 0.92rem;
		line-height: 1.55;
		overflow-wrap: anywhere;
	}

	.viewer-note-inline {
		margin: 0 1.15rem 0.95rem;
		padding: 0.9rem 1rem;
		border: 1px solid #dbe3ee;
		border-radius: 0.9rem;
		background: #f8fafc;
	}

	.viewer-success {
		margin: 0 1.15rem 0.95rem;
		padding: 0.9rem 1rem;
		border: 1px solid #bbf7d0;
		border-radius: 0.9rem;
		background: #f0fdf4;
		color: #166534;
		font-size: 0.95rem;
		line-height: 1.55;
	}

	.viewer-warning {
		margin: 0 1.15rem 0.95rem;
		padding: 0.9rem 1rem;
		border: 1px solid #fcd34d;
		border-radius: 0.9rem;
		background: #fffbeb;
		color: #92400e;
		font-size: 0.95rem;
		line-height: 1.55;
	}

	.viewer-error {
		color: #b91c1c;
	}

	.viewer-inline-error {
		margin: 0 1.15rem 0.95rem;
		padding: 0.9rem 1rem;
		border: 1px solid #fecaca;
		border-radius: 0.9rem;
		background: #fef2f2;
	}

	.viewer-empty {
		padding: 2rem 1.5rem;
	}

	.viewer-empty-inline {
		min-height: auto;
		padding: 1rem;
		border: 1px dashed #cbd5e1;
		border-radius: 1rem;
		background: #f8fafc;
	}

	.viewer-editor-panel {
		display: flex;
		flex-direction: column;
	}

	.viewer-editor-meta {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem 1rem;
		padding: 1rem 1.15rem 0;
		color: #475569;
		font-size: 0.92rem;
	}

	.viewer-editor-textarea {
		width: calc(100% - 2.3rem);
		min-height: calc(100vh - 430px);
		margin: 0 1.15rem 1rem;
		padding: 1rem 1.05rem;
		border: 1px solid #cbd5e1;
		border-radius: 1rem;
		background: #fcfdff;
		color: #0f172a;
		font: inherit;
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.95rem;
		line-height: 1.62;
		resize: vertical;
	}

	.viewer-editor-textarea:focus {
		outline: 2px solid rgba(37, 99, 235, 0.22);
		outline-offset: 2px;
		border-color: #60a5fa;
	}

	.viewer-editor-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
		padding: 0 1.15rem 1.15rem;
	}

	.viewer-diff-panel {
		margin: 0 1.15rem 1.15rem;
		padding: 1rem;
		border: 1px solid #dbe3ee;
		border-radius: 1rem;
		background:
			radial-gradient(circle at top right, rgba(14, 165, 233, 0.08), transparent 36%),
			linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
	}

	.viewer-diff-header {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 1rem;
		flex-wrap: wrap;
		margin-bottom: 1rem;
	}

	.viewer-diff-header h3,
	.viewer-diff-column-header h4 {
		margin: 0.35rem 0 0;
		color: #0f172a;
	}

	.viewer-diff-subtitle,
	.viewer-diff-column-header p,
	.viewer-diff-updated {
		margin: 0.5rem 0 0;
		color: #64748b;
		font-size: 0.92rem;
		line-height: 1.55;
	}

	.viewer-diff-status {
		display: flex;
		flex-wrap: wrap;
		gap: 0.6rem;
		align-items: center;
	}

	.viewer-diff-summary-grid {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 0.75rem;
		margin-bottom: 1rem;
	}

	.viewer-diff-summary-card {
		padding: 0.95rem 1rem;
		border: 1px solid #dbe3ee;
		border-radius: 1rem;
		background: #ffffff;
	}

	.viewer-diff-summary-card strong {
		display: block;
		margin-top: 0.35rem;
		font-size: 1.5rem;
		color: #0f172a;
	}

	.viewer-diff-summary-label {
		display: block;
		color: #64748b;
		font-size: 0.82rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.viewer-diff-columns {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 1rem;
	}

	.viewer-diff-column {
		min-width: 0;
	}

	.viewer-diff-column-header {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 1rem;
		margin-bottom: 0.85rem;
	}

	.viewer-diff-card-stack {
		display: grid;
		gap: 0.85rem;
	}

	.viewer-standard-card {
		padding: 1rem;
		border: 1px solid #dbe3ee;
		border-radius: 1rem;
		background: #ffffff;
		box-shadow: 0 10px 24px rgba(15, 23, 42, 0.04);
	}

	.viewer-standard-card-draft {
		border-color: #bfdbfe;
		background:
			radial-gradient(circle at top left, rgba(37, 99, 235, 0.06), transparent 40%),
			#ffffff;
	}

	.viewer-standard-card-header {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 0.75rem;
	}

	.viewer-standard-card-header strong {
		display: inline-block;
		margin-right: 0.5rem;
		font-size: 1rem;
		color: #0f172a;
	}

	.viewer-standard-card-header span {
		color: #334155;
		line-height: 1.45;
	}

	.viewer-standard-badges {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		justify-content: flex-end;
	}

	.viewer-standard-diff,
	.viewer-standard-confidence {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 0.3rem 0.6rem;
		border-radius: 999px;
		font-size: 0.78rem;
		font-weight: 700;
	}

	.viewer-standard-diff {
		background: #e2e8f0;
		color: #334155;
	}

	.viewer-standard-confidence {
		background: #dbeafe;
		color: #1d4ed8;
		text-transform: capitalize;
	}

	.viewer-standard-rationale {
		margin: 0.85rem 0 0;
		color: #334155;
		line-height: 1.65;
	}

	.viewer-standard-evidence-list {
		margin: 0.9rem 0 0;
		padding: 0;
		list-style: none;
		display: grid;
		gap: 0.6rem;
	}

	.viewer-standard-evidence-list li {
		padding: 0.75rem 0.85rem;
		border-left: 3px solid #bfdbfe;
		background: #f8fafc;
		border-radius: 0.8rem;
	}

	.viewer-standard-evidence-list strong {
		display: block;
		margin-bottom: 0.25rem;
		color: #1d4ed8;
		font-size: 0.82rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.viewer-standard-evidence-list span {
		color: #334155;
		line-height: 1.55;
	}

	@media (max-width: 1180px) {
		.viewer-workspace-editor {
			grid-template-columns: 1fr;
		}

		.viewer-editor-textarea,
		.viewer-frame {
			min-height: 60vh;
		}

		.viewer-diff-columns,
		.viewer-diff-summary-grid {
			grid-template-columns: 1fr;
		}
	}

	@media (max-width: 768px) {
		.viewer-shell {
			padding: 1rem;
		}

		.viewer-header,
		.viewer-panel-header {
			padding: 1rem;
		}

		.viewer-actions,
		.viewer-editor-actions {
			width: 100%;
		}

		.viewer-btn {
			width: 100%;
		}

		.viewer-editor-textarea {
			width: calc(100% - 2rem);
			margin: 0 1rem 1rem;
			min-height: 55vh;
		}

		.viewer-note-inline,
		.viewer-success,
		.viewer-warning,
		.viewer-inline-error,
		.viewer-editor-meta,
		.viewer-diff-panel {
			margin-left: 1rem;
			margin-right: 1rem;
		}
	}
</style>
