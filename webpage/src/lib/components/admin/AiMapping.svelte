<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { fetchFromAPI, fetchResponseFromAPI } from '$lib/api';
	import type {
		AdminAiMappingApprovalMutationResponse,
		AdminAiMappingAnalysisResult,
		AdminAiMappingBatchDeleteResponse,
		AdminAiMappingChunkDetail,
		AdminAiMappingChunkResponse,
		AdminAiMappingDeleteResponse,
		AdminAiMappingReplaceResponse,
		AdminAiMappingResponse,
		AdminAiMappingRerunResponse,
		AdminAiMappingSourcePreviewResponse,
		AdminAiMappingSourcePreviewViewerType,
		AdminAiMappingUpload,
		AiMappingMatchedStandard,
		CAPTEStandard
	} from '$lib/types';
	import './admin.css';

	const ALLOWED_SOURCE_FILE_EXTENSIONS = new Set(['pdf', 'doc', 'docx']);
	const MAX_SOURCE_FILE_SIZE_BYTES = 10 * 1024 * 1024;
	const STALE_ANALYSIS_THRESHOLD_MS = 5 * 60 * 1000;
	const ACTIVE_ANALYSIS_POLL_INTERVAL_MS = 15000;
	const PROGRAM_YEAR_OPTIONS = [1, 2, 3] as const;

	type ReviewFilter = 'pending' | 'approved' | 'denied' | 'all';
	type SourceViewerMode = AdminAiMappingSourcePreviewViewerType | null;
	type ReviewCourseDraft = {
		courseId: string;
		sectionId: string;
		courseName: string;
		semester: string;
		programYear: string;
	};
	type RegisteredCourseOption = {
		id: string;
		courseId: string;
		courseName: string;
		timeline: string;
		year: number | null;
		objectivesCount: number;
	};
	let {
		focusUploadId = null,
		focusReviewFilter = null
	}: {
		focusUploadId?: string | null;
		focusReviewFilter?: ReviewFilter | null;
	} = $props();

	let loading = $state(true);
	let refreshing = $state(false);
	let error = $state<string | null>(null);
	let outputWarning = $state<string | null>(null);
	let actionMessage = $state<string | null>(null);
	let actionError = $state<string | null>(null);
	let deleting = $state(false);
	let openingSourceUploadId = $state<string | null>(null);
	let openingSourceExternalUploadId = $state<string | null>(null);
	let replacingUploadId = $state<string | null>(null);
	let rerunningUploadId = $state<string | null>(null);
	let replaceTargetUploadId = $state<string | null>(null);
	let replaceFileInputEl = $state<HTMLInputElement | null>(null);
	let sourceViewerEl = $state<HTMLElement | null>(null);
	let sourceViewerUploadId = $state<string | null>(null);
	let sourceViewerMode = $state<SourceViewerMode>(null);
	let sourceViewerObjectUrl = $state<string | null>(null);
	let sourceViewerHtml = $state<string | null>(null);
	let sourceViewerText = $state<string | null>(null);
	let sourceViewerCsvRows = $state<string[][]>([]);
	let sourceViewerMessage = $state<string | null>(null);
	let sourceViewerError = $state<string | null>(null);
	let sourceViewerPage = $state<number | null>(null);
	let loadingChunkDetailsUploadId = $state<string | null>(null);
	let savingReviewUploadId = $state<string | null>(null);
	let reviewActionUploadId = $state<string | null>(null);
	let editingReviewUploadId = $state<string | null>(null);
	let reviewFilter = $state<ReviewFilter>('pending');
	let syllabusReviewMode = $state<'view' | 'edit'>('view');
	let uploads = $state<AdminAiMappingUpload[]>([]);
	let registeredCourses = $state<RegisteredCourseOption[]>([]);
	let registeredCoursesError = $state<string | null>(null);
	let loadingRegisteredCourses = $state(false);
	let registeringCourseUploadId = $state<string | null>(null);
	let linkedCourseSelectionByUploadId = $state<Record<string, string>>({});
	let selectedUploadId = $state<string | null>(null);
	let batchSelectedUploadIds = $state<string[]>([]);
	let capteStandards = $state<CAPTEStandard[]>([]);
	let chunkDetailsByUploadId = $state<Record<string, Record<string, AdminAiMappingChunkDetail>>>({});
	let chunkLookupMessageByUploadId = $state<Record<string, string | null>>({});
	let reviewDraftsByUploadId = $state<Record<string, AiMappingMatchedStandard[]>>({});
	let reviewCourseDraftsByUploadId = $state<Record<string, ReviewCourseDraft>>({});

	let visibleUploads = $derived.by(() => uploads.filter((upload) => matchesReviewFilter(upload, reviewFilter)));
	let selectedUpload = $derived.by(() => {
		if (selectedUploadId) {
			const explicit = visibleUploads.find((upload) => upload.id === selectedUploadId);
			if (explicit) return explicit;
		}

		return visibleUploads.find((upload) => upload.report) ?? visibleUploads[0] ?? null;
	});

	let selectedReport = $derived(selectedUpload?.report ?? null);
	let selectedApproval = $derived(selectedUpload?.approval ?? null);
	let isEditingSelectedUpload = $derived(selectedUpload?.id === editingReviewUploadId);
	let selectedReviewCourseDraft = $derived.by(() => {
		if (!selectedUpload) {
			return {
				courseId: '',
				sectionId: '',
				courseName: '',
				semester: '',
				programYear: ''
			};
		}

		if (isEditingSelectedUpload && reviewCourseDraftsByUploadId[selectedUpload.id]) {
			return reviewCourseDraftsByUploadId[selectedUpload.id];
		}

		return {
			courseId: getUploadCourseId(selectedUpload),
			sectionId: getUploadSectionId(selectedUpload),
			courseName: getUploadCourseName(selectedUpload),
			semester: getUploadSemester(selectedUpload),
			programYear: getUploadProgramYear(selectedUpload)
		};
	});
	let matchedStandards = $derived.by(() => {
		if (!selectedUpload) return [];
		if (isEditingSelectedUpload && selectedUpload.id && reviewDraftsByUploadId[selectedUpload.id]) {
			return reviewDraftsByUploadId[selectedUpload.id];
		}
		return getUploadMatchedStandards(selectedUpload);
	});
	let selectedChunkDetails = $derived.by(() => {
		const uploadId = selectedUpload?.id;
		return uploadId ? chunkDetailsByUploadId[uploadId] ?? {} : {};
	});
	let selectedChunkLookupMessage = $derived.by(() => {
		const uploadId = selectedUpload?.id;
		return uploadId ? chunkLookupMessageByUploadId[uploadId] ?? null : null;
	});
	let sourceViewerPdfUrl = $derived.by(() => {
		if (sourceViewerMode !== 'pdf' || !sourceViewerObjectUrl) return null;
		return sourceViewerPage ? `${sourceViewerObjectUrl}#page=${sourceViewerPage}` : sourceViewerObjectUrl;
	});
	let sourceViewerHtmlDocument = $derived.by(() => {
		if (sourceViewerMode !== 'html' || !sourceViewerHtml) return null;
		return buildViewerDocument(sourceViewerHtml, sourceViewerMessage);
	});
	let batchSelectionCount = $derived(batchSelectedUploadIds.length);
	let allUploadsSelected = $derived(
		visibleUploads.length > 0 && visibleUploads.every((upload) => batchSelectedUploadIds.includes(upload.id))
	);
	let registeredCourseMap = $derived.by(() => {
		const byCode = new Map<string, RegisteredCourseOption>();
		for (const course of registeredCourses) {
			const key = normalizeCourseRegistryKey(course.courseId);
			if (!key || byCode.has(key)) continue;
			byCode.set(key, course);
		}
		return byCode;
	});
	let selectedRegisteredCourse = $derived.by(() => {
		if (!selectedUpload) return null;
		const explicitKey = normalizeCourseRegistryKey(linkedCourseSelectionByUploadId[selectedUpload.id]);
		if (explicitKey && registeredCourseMap.has(explicitKey)) {
			return registeredCourseMap.get(explicitKey) ?? null;
		}

		const implicitKey = normalizeCourseRegistryKey(selectedReviewCourseDraft.courseId);
		if (implicitKey && registeredCourseMap.has(implicitKey)) {
			return registeredCourseMap.get(implicitKey) ?? null;
		}

		return null;
	});
	let canRegisterCurrentCourse = $derived.by(() => {
		if (!selectedUpload) return false;
		const normalizedCourseId = normalizeCourseDraftId(selectedReviewCourseDraft.courseId);
		const courseName = String(selectedReviewCourseDraft.courseName || '').trim();
		const programYear = normalizeProgramYear(selectedReviewCourseDraft.programYear);
		return Boolean(normalizedCourseId && courseName && programYear && !selectedRegisteredCourse);
	});
	let capteStandardDescriptions = $derived.by(() => {
		const byCode = new Map<string, string>();
		for (const standard of capteStandards) {
			const code = String(standard.objective_code || '')
				.trim()
				.toUpperCase();
			if (!code) continue;
			byCode.set(code, String(standard.objective_text || '').trim());
		}
		return byCode;
	});

	let summary = $derived.by(() => {
		const uploadsWithReports = uploads.filter((upload) => !!upload.report).length;
		const pendingReview = uploads.filter((upload) => getReviewStatus(upload) === 'pending').length;
		const approvedReview = uploads.filter((upload) => getReviewStatus(upload) === 'approved').length;
		const deniedReview = uploads.filter((upload) => getReviewStatus(upload) === 'denied').length;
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
			pendingReview,
			approvedReview,
			deniedReview,
			highConfidence,
			mediumConfidence,
			lowConfidence,
			evidenceCount
		};
	});

	onMount(async () => {
		await Promise.all([loadReports(), loadCapteStandards(), loadRegisteredCourses()]);
	});

	onDestroy(() => {
		if (sourceViewerObjectUrl) {
			URL.revokeObjectURL(sourceViewerObjectUrl);
		}
	});

	$effect(() => {
		const shouldPoll = uploads.some((upload) => isUploadQueuedOrTriggered(upload));
		if (!shouldPoll) return;

		const timer = window.setInterval(() => {
			if (loading || refreshing || deleting || reviewActionUploadId || savingReviewUploadId) return;
			void loadReports(true);
		}, ACTIVE_ANALYSIS_POLL_INTERVAL_MS);

		return () => window.clearInterval(timer);
	});

	$effect(() => {
		const upload = selectedUpload;
		if (!upload?.id || !upload.report) return;
		void loadChunkDetails(upload);
	});

	$effect(() => {
		const visibleIds = new Set(visibleUploads.map((upload) => upload.id));
		const nextSelectedIds = batchSelectedUploadIds.filter((id) => visibleIds.has(id));
		if (nextSelectedIds.length !== batchSelectedUploadIds.length) {
			batchSelectedUploadIds = nextSelectedIds;
		}
	});

	$effect(() => {
		const currentSelectedId = selectedUpload?.id ?? null;
		if (sourceViewerUploadId && sourceViewerUploadId !== currentSelectedId) {
			clearSourceViewer();
		}
	});

	$effect(() => {
		const targetFilter = focusReviewFilter;
		const targetUploadId = String(focusUploadId || '').trim();

		if (targetFilter && reviewFilter !== targetFilter) {
			reviewFilter = targetFilter;
			return;
		}

		if (!targetUploadId || uploads.length === 0) return;
		const targetUpload = uploads.find((upload) => upload.id === targetUploadId);
		if (!targetUpload) return;

		const effectiveFilter = targetFilter ?? reviewFilter;
		if (effectiveFilter !== 'all' && !matchesReviewFilter(targetUpload, effectiveFilter)) {
			return;
		}

		if (selectedUploadId !== targetUploadId) {
			selectedUploadId = targetUploadId;
		}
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

	function normalizeCourseRegistryKey(value: string | null | undefined): string {
		return String(value || '')
			.trim()
			.replace(/\s+/g, ' ')
			.toUpperCase();
	}

	function normalizeCourseDraftId(value: string | null | undefined): string {
		const normalized = String(value || '')
			.replace(/\.[^.]+$/g, '')
			.replace(/[_-]+/g, ' ')
			.replace(/\s+/g, ' ')
			.trim();
		if (!normalized) return '';

		const match = normalized.match(/\b([A-Za-z]{2,4})\s*[-_ ]?(\d{3})(?:\s*[-_ ]?\d{2})?\b/i);
		if (match) {
			return `${match[1].toUpperCase()} ${match[2]}`;
		}

		return normalized.toUpperCase();
	}

	function normalizeProgramYear(value: string | number | null | undefined): number | null {
		const parsed = Number.parseInt(String(value ?? '').trim(), 10);
		return parsed === 1 || parsed === 2 || parsed === 3 ? parsed : null;
	}

	function formatProgramYearLabel(value: string | number | null | undefined): string {
		const normalized = normalizeProgramYear(value);
		return normalized ? `Year ${normalized}` : 'Program year not set';
	}

	function formatRegisteredCourseLabel(course: RegisteredCourseOption | null | undefined): string {
		if (!course) return '';
		const courseId = String(course.courseId || '').trim();
		const courseName = String(course.courseName || '').trim();
		const yearLabel = normalizeProgramYear(course.year) ? ` (${formatProgramYearLabel(course.year)})` : '';
		if (courseId && courseName) return `${courseId} - ${courseName}${yearLabel}`;
		return courseId || courseName || 'Registered course';
	}

	function getDisplayedCourseCode(upload: AdminAiMappingUpload | null | undefined): string {
		if (!upload) return '';
		if (upload.id === selectedUpload?.id && selectedRegisteredCourse?.courseId) {
			return selectedRegisteredCourse.courseId;
		}
		return getUploadCourseId(upload);
	}

	function getDisplayedCourseName(upload: AdminAiMappingUpload | null | undefined): string {
		if (!upload) return '';
		if (upload.id === selectedUpload?.id && selectedRegisteredCourse?.courseName) {
			return selectedRegisteredCourse.courseName;
		}
		return getUploadCourseName(upload);
	}

	function getDisplayedProgramYear(upload: AdminAiMappingUpload | null | undefined): string {
		if (!upload) return '';
		if (upload.id === selectedUpload?.id && normalizeProgramYear(selectedRegisteredCourse?.year)) {
			return String(selectedRegisteredCourse?.year ?? '');
		}
		return getUploadProgramYear(upload);
	}

	function getFileExtension(fileName: string): string {
		const lastDot = fileName.lastIndexOf('.');
		if (lastDot === -1) return '';
		return fileName.slice(lastDot + 1).toLowerCase();
	}

	function readFileAsBase64(file: File): Promise<string> {
		return new Promise((resolve, reject) => {
			const reader = new FileReader();

			reader.onload = () => {
				if (typeof reader.result !== 'string') {
					reject(new Error(`Failed to read ${file.name}.`));
					return;
				}

				const split = reader.result.split(',', 2);
				const base64 = split[1];
				if (!base64) {
					reject(new Error(`Failed to encode ${file.name}.`));
					return;
				}

				resolve(base64);
			};

			reader.onerror = () => reject(new Error(`Failed to read ${file.name}.`));
			reader.readAsDataURL(file);
		});
	}

	function escapeHtml(value: string): string {
		return value
			.replaceAll('&', '&amp;')
			.replaceAll('<', '&lt;')
			.replaceAll('>', '&gt;')
			.replaceAll('"', '&quot;')
			.replaceAll("'", '&#39;');
	}

	function buildViewerDocument(contentHtml: string, note: string | null = null): string {
		const noteMarkup = note
			? `<p class="preview-note">${escapeHtml(note)}</p>`
			: '';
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
		* {
			box-sizing: border-box;
		}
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

	function setSourceViewerObjectUrl(nextUrl: string | null) {
		if (sourceViewerObjectUrl && sourceViewerObjectUrl !== nextUrl) {
			URL.revokeObjectURL(sourceViewerObjectUrl);
		}
		sourceViewerObjectUrl = nextUrl;
	}

	function clearSourceViewer() {
		setSourceViewerObjectUrl(null);
		sourceViewerUploadId = null;
		sourceViewerMode = null;
		sourceViewerHtml = null;
		sourceViewerText = null;
		sourceViewerCsvRows = [];
		sourceViewerMessage = null;
		sourceViewerError = null;
		sourceViewerPage = null;
	}

	async function focusSourceViewer() {
		await tick();
		sourceViewerEl?.scrollIntoView({
			behavior: 'smooth',
			block: 'start'
		});
	}

	function summarizeSingleUploadAnalysis(analysis: AdminAiMappingAnalysisResult | null | undefined): string {
		if (!analysis) {
			return 'Analysis status was not returned.';
		}

		if (analysis.status === 'triggered' || analysis.status === 'triggered_local') {
			return 'analysis started for this upload.';
		}

		if (analysis.status === 'queued' || analysis.status === 'queued_local') {
			return 'analysis has been queued for this upload.';
		}

		return `analysis did not start cleanly: ${analysis.error || analysis.status}.`;
	}

	function isUploadQueuedOrTriggered(upload: AdminAiMappingUpload | null | undefined): boolean {
		const status = String(upload?.analysisStatus || '').trim().toLowerCase();
		return (
			status === 'triggered' ||
			status === 'queued' ||
			status === 'triggered_local' ||
			status === 'queued_local'
		);
	}

	function getUploadAnalysisAgeMs(upload: AdminAiMappingUpload | null | undefined): number | null {
		const referenceTime = upload?.analysisUpdatedAt || upload?.uploadedAt;
		if (!referenceTime) return null;
		const parsedTime = Date.parse(referenceTime);
		if (Number.isNaN(parsedTime)) return null;
		return Date.now() - parsedTime;
	}

	function isUploadStale(upload: AdminAiMappingUpload | null | undefined): boolean {
		if (!upload) return false;
		if (upload.report || upload.reportError || upload.outputPath || upload.analysisError) return false;
		if (!isUploadQueuedOrTriggered(upload)) return false;
		const ageMs = getUploadAnalysisAgeMs(upload);
		return ageMs !== null && ageMs > STALE_ANALYSIS_THRESHOLD_MS;
	}

	function formatAnalysisAge(upload: AdminAiMappingUpload | null | undefined): string | null {
		const ageMs = getUploadAnalysisAgeMs(upload);
		if (ageMs === null || ageMs < 0) return null;
		const minutes = Math.round(ageMs / 60000);
		if (minutes < 1) return 'less than a minute';
		if (minutes === 1) return 'about 1 minute';
		if (minutes < 60) return `about ${minutes} minutes`;
		const hours = Math.round(minutes / 60);
		if (hours === 1) return 'about 1 hour';
		return `about ${hours} hours`;
	}

	function hasReviewCopy(upload: AdminAiMappingUpload | null | undefined): boolean {
		if (!upload) return false;
		if (upload.approval) return true;
		if (Array.isArray(upload.report?.matched_standards)) return true;
		if ((upload.matchedCount ?? 0) > 0) return true;
		return false;
	}

	function summarizeStatus(upload: AdminAiMappingUpload): string {
		if (hasReviewCopy(upload)) return 'Ready for review';
		if (upload.report) return 'Report ready';
		if (upload.reportError) return 'Report parse error';
		if (upload.analysisError) return 'Analysis failed';
		if (upload.analysisStatus === 'trigger_failed') return 'Trigger failed';
		if (isUploadStale(upload)) return 'Needs attention';
		if (upload.analysisStatus === 'triggered' || upload.analysisStatus === 'triggered_local')
			return 'Processing';
		if (upload.analysisStatus === 'queued' || upload.analysisStatus === 'queued_local')
			return 'Queued';
		return upload.analysisStatus || 'Unknown';
	}

	function getStatusBadgeClass(upload: AdminAiMappingUpload): string {
		if (hasReviewCopy(upload) || upload.report) return 'badge-success';
		if (
			upload.reportError ||
			upload.analysisError ||
			upload.analysisStatus === 'trigger_failed' ||
			isUploadStale(upload)
		) {
			return 'badge-danger';
		}
		if (
			upload.analysisStatus === 'triggered' ||
			upload.analysisStatus === 'queued' ||
			upload.analysisStatus === 'triggered_local' ||
			upload.analysisStatus === 'queued_local'
		) {
			return 'badge-warning';
		}
		return 'badge-info';
	}

	function getUploadTitle(upload: AdminAiMappingUpload): string {
		const courseId = getUploadCourseId(upload);
		const courseName = getUploadCourseName(upload);
		if (courseId && courseName) return `${courseId} ${courseName}`;
		if (courseId) return courseId;
		return upload.approval?.course || upload.report?.course || upload.fileName || `Upload ${upload.id}`;
	}

	function getDraftUploadTitle(
		upload: AdminAiMappingUpload,
		draft: ReviewCourseDraft | null | undefined
	): string {
		const courseId = String(draft?.courseId || '').trim();
		const courseName = String(draft?.courseName || '').trim();
		if (courseId && courseName) return `${courseId} ${courseName}`;
		if (courseId) return courseId;
		if (courseName) return courseName;
		return getUploadTitle(upload);
	}

	function cloneMatchedStandards(standards: AiMappingMatchedStandard[]): AiMappingMatchedStandard[] {
		return (standards || []).map((standard) => ({
			code: String(standard.code || ''),
			description: String(standard.description || ''),
			confidence: String(standard.confidence || 'unknown'),
			rationale: String(standard.rationale || ''),
			evidence: Array.isArray(standard.evidence)
				? standard.evidence.map((item) => ({
						chunk_id: String(item.chunk_id || ''),
						quote: String(item.quote || '')
				  }))
				: []
		}));
	}

	function getUploadMatchedStandards(upload: AdminAiMappingUpload | null | undefined): AiMappingMatchedStandard[] {
		if (!upload) return [];
		if (Array.isArray(upload.approval?.matchedStandards)) {
			return upload.approval.matchedStandards;
		}
		return Array.isArray(upload.report?.matched_standards) ? upload.report.matched_standards : [];
	}

	function getUploadCourseId(upload: AdminAiMappingUpload | null | undefined): string {
		return String(upload?.approval?.courseId || '').trim();
	}

	function getUploadSectionId(upload: AdminAiMappingUpload | null | undefined): string {
		return String(upload?.approval?.sectionId || getUploadCourseId(upload) || '').trim();
	}

	function getUploadCourseName(upload: AdminAiMappingUpload | null | undefined): string {
		return String(upload?.approval?.courseName || upload?.approval?.course || upload?.report?.course || '').trim();
	}

	function getUploadSemester(upload: AdminAiMappingUpload | null | undefined): string {
		return String(upload?.approval?.semester || '').trim();
	}

	function getUploadProgramYear(upload: AdminAiMappingUpload | null | undefined): string {
		const normalized = normalizeProgramYear(upload?.approval?.year ?? upload?.report?.year ?? null);
		return normalized ? String(normalized) : '';
	}

	function cloneReviewCourseDraft(upload: AdminAiMappingUpload): ReviewCourseDraft {
		return {
			courseId: getUploadCourseId(upload),
			sectionId: getUploadSectionId(upload),
			courseName: getUploadCourseName(upload),
			semester: getUploadSemester(upload),
			programYear: getUploadProgramYear(upload)
		};
	}

	function getReviewStatus(upload: AdminAiMappingUpload | null | undefined): 'pending' | 'approved' | 'denied' | 'unavailable' {
		if (!upload) return 'unavailable';
		const normalized = String(upload.approval?.reviewStatus || '')
			.trim()
			.toLowerCase();
		if (normalized === 'approved' || normalized === 'denied' || normalized === 'pending') {
			return normalized;
		}
		return upload.report ? 'pending' : 'unavailable';
	}

	function getReviewBadgeClass(upload: AdminAiMappingUpload | null | undefined): string {
		const status = getReviewStatus(upload);
		if (status === 'approved') return 'badge-success';
		if (status === 'denied') return 'badge-danger';
		if (status === 'pending') return 'badge-warning';
		return 'badge-info';
	}

	function formatReviewStatus(upload: AdminAiMappingUpload | null | undefined): string {
		const status = getReviewStatus(upload);
		if (status === 'approved') return 'Approved';
		if (status === 'denied') return 'Denied';
		if (status === 'pending') return 'Pending Review';
		return 'Review Unavailable';
	}

	function matchesReviewFilter(upload: AdminAiMappingUpload, filter: ReviewFilter): boolean {
		if (filter === 'all') return true;
		const status = getReviewStatus(upload);
		if (filter === 'pending') {
			return status === 'pending' || status === 'unavailable';
		}
		return status === filter;
	}

	function setReviewFilter(nextFilter: ReviewFilter) {
		reviewFilter = nextFilter;
		batchSelectedUploadIds = [];
	}

	function canOpenSourceFile(upload: AdminAiMappingUpload | null | undefined): boolean {
		return Boolean(upload?.id && upload?.storagePath);
	}

	function isPdfUpload(upload: AdminAiMappingUpload | null | undefined): boolean {
		if (!upload) return false;
		const extension = String(upload.fileExtension || '')
			.trim()
			.toLowerCase();
		const mimeType = String(upload.mimeType || '')
			.trim()
			.toLowerCase();
		return extension === 'pdf' || mimeType === 'application/pdf';
	}

	function getEvidenceChunkDetail(chunkId: string | null | undefined): AdminAiMappingChunkDetail | null {
		if (!chunkId) return null;
		return selectedChunkDetails[chunkId] ?? null;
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

	async function loadCapteStandards() {
		try {
			const response = await fetchFromAPI<CAPTEStandard[]>('/capte_standards_v2');
			capteStandards = Array.isArray(response) ? response : [];
		} catch (standardsError) {
			console.warn('Unable to load CAPTE standards for AI mapping editing.', standardsError);
		}
	}

	async function loadChunkDetails(upload: AdminAiMappingUpload) {
		if (!upload.id) return;

		const chunkIds = Array.from(
			new Set(
				getUploadMatchedStandards(upload).flatMap((standard) =>
					Array.isArray(standard.evidence)
						? standard.evidence
								.map((evidence) => String(evidence?.chunk_id || '').trim())
								.filter(Boolean)
						: []
				)
			)
		);

		if (chunkIds.length === 0) return;
		const existingDetails = chunkDetailsByUploadId[upload.id] ?? {};
		if (chunkIds.every((chunkId) => !!existingDetails[chunkId])) return;
		if (loadingChunkDetailsUploadId === upload.id) return;

		loadingChunkDetailsUploadId = upload.id;

		try {
			const search = new URLSearchParams({ ids: chunkIds.join(',') });
			const response = await fetchFromAPI<AdminAiMappingChunkResponse>(
				`/admin/uploads/${upload.id}/chunks?${search.toString()}`
			);
			const detailMap = Object.fromEntries(
				(response.chunks || []).map((chunk) => [chunk.chunkId, chunk])
			);

			chunkDetailsByUploadId = {
				...chunkDetailsByUploadId,
				[upload.id]: {
					...existingDetails,
					...detailMap
				}
			};
			chunkLookupMessageByUploadId = {
				...chunkLookupMessageByUploadId,
				[upload.id]: response.message || null
			};
		} catch (chunkError) {
			chunkLookupMessageByUploadId = {
				...chunkLookupMessageByUploadId,
				[upload.id]:
					chunkError instanceof Error
						? `Unable to locate evidence pages: ${chunkError.message}`
						: 'Unable to locate evidence pages for this upload.'
			};
		} finally {
			if (loadingChunkDetailsUploadId === upload.id) {
				loadingChunkDetailsUploadId = null;
			}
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

		batchSelectedUploadIds = visibleUploads.map((upload) => upload.id);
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

	function formatOpenSourceError(error: unknown): string {
		const message = error instanceof Error ? error.message : 'Unable to open the source syllabus.';

		if (message.includes('HTTP 404')) {
			return 'The source syllabus file could not be found for this upload.';
		}

		if (message.includes('HTTP 401') || message.includes('HTTP 403')) {
			return 'Your session no longer has access to this syllabus file. Refresh the page and sign in again if needed.';
		}

		return message;
	}

	function clearReplaceSelection() {
		replaceTargetUploadId = null;
		if (replaceFileInputEl) {
			replaceFileInputEl.value = '';
		}
	}

	function openReplaceFilePicker(upload: AdminAiMappingUpload | null) {
		if (!upload || replacingUploadId || rerunningUploadId || deleting) return;
		replaceTargetUploadId = upload.id;
		if (replaceFileInputEl) {
			replaceFileInputEl.value = '';
		}
		replaceFileInputEl?.click();
	}

	function buildEmbeddedViewerUrl(upload: AdminAiMappingUpload, page: number | null = null): string {
		if (typeof window === 'undefined') {
			return '/admin/source-viewer';
		}

		const url = new URL('/admin/source-viewer', window.location.origin);
		url.searchParams.set('uploadId', upload.id);
		url.searchParams.set('title', getUploadTitle(upload));
		if (upload.fileName) {
			url.searchParams.set('fileName', upload.fileName);
		}
		if (page !== null && page !== undefined) {
			url.searchParams.set('page', String(page));
		}
		return url.toString();
	}

	async function fetchSourceFileBlob(upload: AdminAiMappingUpload): Promise<Blob> {
		const response = await fetchResponseFromAPI(`/admin/uploads/${upload.id}/file`, {
			headers: {
				Accept: upload.mimeType || 'application/octet-stream'
			}
		});
		return await response.blob();
	}

	async function openSourceFile(upload: AdminAiMappingUpload | null, page: number | null = null) {
		if (!upload || !canOpenSourceFile(upload) || openingSourceUploadId) return;

		actionError = null;
		openingSourceUploadId = upload.id;

		try {
			const viewerUrl = buildEmbeddedViewerUrl(upload, page);
			if (typeof window === 'undefined') {
				throw new Error('Embedded viewer is only available in the browser.');
			}
			const viewerWindow = window.open(viewerUrl, '_blank', 'noopener,noreferrer');
			if (!viewerWindow) {
				throw new Error('Popup blocked. Please allow popups for this site and try again.');
			}
		} catch (openError) {
			const message =
				openError instanceof Error ? openError.message : 'Unable to open the embedded viewer.';
			actionError = message;
		} finally {
			openingSourceUploadId = null;
		}
	}

	async function openSourceFileInNewTab(upload: AdminAiMappingUpload | null, page: number | null = null) {
		if (!upload || !canOpenSourceFile(upload) || openingSourceExternalUploadId) return;

		actionError = null;
		let previewWindow: Window | null = null;

		if (typeof window !== 'undefined') {
			previewWindow = window.open('', '_blank');
			if (previewWindow) {
				previewWindow.document.title = `Opening ${getUploadTitle(upload)}...`;
				previewWindow.document.body.innerHTML =
					'<p style="font-family: sans-serif; padding: 1rem;">Opening source syllabus...</p>';
			}
		}

		openingSourceExternalUploadId = upload.id;

		try {
			const fileBlob = await fetchSourceFileBlob(upload);
			const objectUrl = URL.createObjectURL(fileBlob);
			const targetUrl = page && isPdfUpload(upload) ? `${objectUrl}#page=${page}` : objectUrl;

			if (previewWindow && !previewWindow.closed) {
				previewWindow.location.href = targetUrl;
			} else if (typeof document !== 'undefined') {
				const link = document.createElement('a');
				link.href = targetUrl;
				link.target = '_blank';
				link.rel = 'noopener noreferrer';
				link.click();
			}

			setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
		} catch (openError) {
			if (previewWindow && !previewWindow.closed) {
				previewWindow.close();
			}
			actionError = formatOpenSourceError(openError);
		} finally {
			openingSourceExternalUploadId = null;
		}
	}

	async function replaceSelectedUploadFile(file: File, upload: AdminAiMappingUpload) {
		replacingUploadId = upload.id;
		actionError = null;
		actionMessage = null;

		try {
			const fileContentBase64 = await readFileAsBase64(file);
			const response = await fetchFromAPI<AdminAiMappingReplaceResponse>(
				`/admin/uploads/${upload.id}/replace`,
				{
					method: 'POST',
					body: JSON.stringify({
						fileName: file.name,
						mimeType: file.type,
						fileContentBase64
					})
				}
			);

			if (editingReviewUploadId === upload.id) {
				cancelEditingReview();
			}

			if (sourceViewerUploadId === upload.id) {
				clearSourceViewer();
			}

			actionMessage =
				`${response.message} Removed ${response.deletedOutputCount} stale output file${response.deletedOutputCount === 1 ? '' : 's'}, and ${summarizeSingleUploadAnalysis(response.analysis)}`;
			selectedUploadId = upload.id;
			await loadReports(true);
		} catch (replaceError) {
			actionError =
				replaceError instanceof Error
					? replaceError.message
					: 'Unable to replace the source syllabus file.';
		} finally {
			replacingUploadId = null;
			clearReplaceSelection();
		}
	}

	async function handleReplaceFileSelection(event: Event) {
		const input = event.currentTarget as HTMLInputElement | null;
		const file = input?.files?.[0] ?? null;
		const upload =
			uploads.find((entry) => entry.id === replaceTargetUploadId) ??
			(selectedUpload?.id === replaceTargetUploadId ? selectedUpload : null);

		if (!file || !upload) {
			clearReplaceSelection();
			return;
		}

		const extension = getFileExtension(file.name);
		if (!ALLOWED_SOURCE_FILE_EXTENSIONS.has(extension)) {
			actionError = 'Only PDF, DOC, and DOCX files can replace a syllabus upload.';
			clearReplaceSelection();
			return;
		}

		if (file.size > MAX_SOURCE_FILE_SIZE_BYTES) {
			actionError = `File too large: ${file.name} (${formatFileSize(file.size)}). Max size is 10MB per file.`;
			clearReplaceSelection();
			return;
		}

		const confirmed = confirm(
			`Replace the source syllabus for ${getUploadTitle(upload)} with ${file.name}?\n\nThis keeps the same review item, clears the current derived mapping data, and reruns analysis for this upload.`
		);
		if (!confirmed) {
			clearReplaceSelection();
			return;
		}

		await replaceSelectedUploadFile(file, upload);
	}

	async function rerunSelectedUploadAnalysis() {
		if (!selectedUpload || rerunningUploadId || replacingUploadId || deleting) return;

		const confirmed = confirm(
			`Rerun analysis for ${getUploadTitle(selectedUpload)}?\n\nThis clears the current derived mapping output for this upload and starts a fresh analysis using the existing source syllabus file.`
		);
		if (!confirmed) return;

		rerunningUploadId = selectedUpload.id;
		actionError = null;
		actionMessage = null;

		try {
			const response = await fetchFromAPI<AdminAiMappingRerunResponse>(
				`/admin/uploads/${selectedUpload.id}/rerun`,
				{
					method: 'POST'
				}
			);

			if (editingReviewUploadId === selectedUpload.id) {
				cancelEditingReview();
			}

			actionMessage =
				`${response.message} Removed ${response.deletedOutputCount} stale output file${response.deletedOutputCount === 1 ? '' : 's'}, and ${summarizeSingleUploadAnalysis(response.analysis)}`;
			selectedUploadId = selectedUpload.id;
			await loadReports(true);
		} catch (rerunError) {
			actionError =
				rerunError instanceof Error
					? rerunError.message
					: 'Unable to rerun analysis for this upload.';
		} finally {
			rerunningUploadId = null;
		}
	}

	function updateSelectedUploadApproval(
		uploadId: string,
		approval: AdminAiMappingApprovalMutationResponse['approval']
	) {
		uploads = uploads.map((upload) =>
			upload.id === uploadId
				? {
						...upload,
						approval,
						approvalError: null,
						matchedCount: Array.isArray(approval.matchedStandards)
							? approval.matchedStandards.length
							: upload.matchedCount
				  }
				: upload
		);
	}

	function startEditingReview() {
		if (!selectedUpload) return;
		actionError = null;
		actionMessage = null;
		reviewDraftsByUploadId = {
			...reviewDraftsByUploadId,
			[selectedUpload.id]: cloneMatchedStandards(getUploadMatchedStandards(selectedUpload))
		};
		const selectedCourse = selectedRegisteredCourse;
		reviewCourseDraftsByUploadId = {
			...reviewCourseDraftsByUploadId,
			[selectedUpload.id]: selectedCourse
				? {
						courseId: selectedCourse.courseId,
						sectionId: getUploadSectionId(selectedUpload) || selectedCourse.courseId,
						courseName: selectedCourse.courseName || getUploadCourseName(selectedUpload),
						semester: getUploadSemester(selectedUpload) || selectedCourse.timeline || '',
						programYear:
							selectedCourse.year !== null && selectedCourse.year !== undefined
								? String(selectedCourse.year)
								: getUploadProgramYear(selectedUpload)
					}
				: cloneReviewCourseDraft(selectedUpload)
		};
		editingReviewUploadId = selectedUpload.id;
	}

	function cancelEditingReview() {
		if (!selectedUpload) return;
		const nextDrafts = { ...reviewDraftsByUploadId };
		const nextCourseDrafts = { ...reviewCourseDraftsByUploadId };
		delete nextDrafts[selectedUpload.id];
		delete nextCourseDrafts[selectedUpload.id];
		reviewDraftsByUploadId = nextDrafts;
		reviewCourseDraftsByUploadId = nextCourseDrafts;
		if (editingReviewUploadId === selectedUpload.id) {
			editingReviewUploadId = null;
		}
	}

	function setSyllabusReviewMode(nextMode: 'view' | 'edit') {
		if (syllabusReviewMode === nextMode) return;
		if (nextMode === 'view' && editingReviewUploadId) {
			cancelEditingReview();
		}
		syllabusReviewMode = nextMode;
	}

	function replaceSelectedReviewDraft(nextDraft: AiMappingMatchedStandard[]) {
		if (!selectedUpload) return;
		reviewDraftsByUploadId = {
			...reviewDraftsByUploadId,
			[selectedUpload.id]: cloneMatchedStandards(nextDraft)
		};
	}

	function updateReviewCourseDraft(
		field: keyof ReviewCourseDraft,
		value: string
	) {
		if (!selectedUpload) return;
		reviewCourseDraftsByUploadId = {
			...reviewCourseDraftsByUploadId,
			[selectedUpload.id]: {
				...(reviewCourseDraftsByUploadId[selectedUpload.id] ?? cloneReviewCourseDraft(selectedUpload)),
				[field]: value
			}
		};
	}

	async function loadRegisteredCourses(showUiError = false) {
		loadingRegisteredCourses = true;
		registeredCoursesError = null;

		try {
			const response = await fetchFromAPI<any[]>('/courses');
			const deduped = new Map<string, RegisteredCourseOption>();

			for (const rawCourse of Array.isArray(response) ? response : []) {
				const courseId = normalizeCourseDraftId(
					rawCourse?.CourseID ?? rawCourse?.course_code ?? rawCourse?.id ?? ''
				);
				if (!courseId) continue;

				const key = normalizeCourseRegistryKey(courseId);
				if (deduped.has(key)) continue;

				const objectives = Array.isArray(rawCourse?.Objectives)
					? rawCourse.Objectives
					: rawCourse?.Objectives && typeof rawCourse.Objectives === 'object'
						? Object.values(rawCourse.Objectives)
						: [];

				deduped.set(key, {
					id: String(rawCourse?.id ?? '').trim(),
					courseId,
					courseName: String(rawCourse?.CourseName ?? rawCourse?.course_name ?? '').trim(),
					timeline: String(rawCourse?.Timeline ?? rawCourse?.semester ?? '').trim(),
					year: normalizeProgramYear(rawCourse?.Year ?? rawCourse?.year),
					objectivesCount: objectives.length
				});
			}

			registeredCourses = Array.from(deduped.values()).sort((a, b) =>
				a.courseId.localeCompare(b.courseId, undefined, {
					numeric: true,
					sensitivity: 'base'
				})
			);
		} catch (loadError) {
			registeredCoursesError =
				loadError instanceof Error
					? loadError.message
					: 'Unable to load the registered course list right now.';
			if (showUiError) {
				actionError = registeredCoursesError;
			} else {
				console.error('Unable to load registered syllabus courses:', loadError);
			}
		} finally {
			loadingRegisteredCourses = false;
		}
	}

	function updateLinkedCourseSelection(courseId: string) {
		if (!selectedUpload) return;
		actionError = null;
		actionMessage = null;

		linkedCourseSelectionByUploadId = {
			...linkedCourseSelectionByUploadId,
			[selectedUpload.id]: courseId
		};
	}

	async function registerCurrentCourseForApproval() {
		if (!selectedUpload || registeringCourseUploadId || !canRegisterCurrentCourse) return;

		const candidateCourseId = normalizeCourseDraftId(selectedReviewCourseDraft.courseId);
		const candidateCourseName = String(selectedReviewCourseDraft.courseName || '').trim();
		const candidateSemester = String(selectedReviewCourseDraft.semester || '').trim();
		const candidateProgramYear = normalizeProgramYear(selectedReviewCourseDraft.programYear);

		if (!candidateCourseId || !candidateCourseName || !candidateProgramYear) {
			actionError =
				'Edit the course code, course name, and program year first, then register this course before approval.';
			return;
		}

		registeringCourseUploadId = selectedUpload.id;
		actionError = null;
		actionMessage = null;

		try {
			const response = await fetchFromAPI<{ success: boolean; message?: string; course?: any }>('/courses', {
				method: 'POST',
				body: JSON.stringify({
					CourseID: candidateCourseId,
					CourseName: candidateCourseName,
					Timeline: candidateSemester || null,
					Year: candidateProgramYear,
					Objectives: []
				})
			});

			await loadRegisteredCourses(true);
			updateLinkedCourseSelection(candidateCourseId);
			actionMessage =
				response.message ||
				`Registered ${candidateCourseId}. You can now approve this syllabus under that course.`;
		} catch (registerError) {
			actionError =
				registerError instanceof Error
					? registerError.message
					: 'Unable to register this course right now.';
		} finally {
			registeringCourseUploadId = null;
		}
	}

	function updateReviewStandard(
		index: number,
		field: keyof Pick<AiMappingMatchedStandard, 'code' | 'description' | 'confidence' | 'rationale'>,
		value: string
	) {
		if (!selectedUpload) return;
		const currentDraft = cloneMatchedStandards(reviewDraftsByUploadId[selectedUpload.id] ?? []);
		const target = currentDraft[index];
		if (!target) return;

		target[field] = value;

		if (field === 'code') {
			const matchedDescription = capteStandardDescriptions.get(value.trim().toUpperCase());
			if (matchedDescription) {
				target.description = matchedDescription;
			}
		}

		currentDraft[index] = target;
		replaceSelectedReviewDraft(currentDraft);
	}

	function addReviewStandard() {
		if (!selectedUpload) return;
		const currentDraft = cloneMatchedStandards(reviewDraftsByUploadId[selectedUpload.id] ?? []);
		currentDraft.push({
			code: '',
			description: '',
			confidence: 'medium',
			evidence: [],
			rationale: ''
		});
		replaceSelectedReviewDraft(currentDraft);
	}

	function removeReviewStandard(index: number) {
		if (!selectedUpload) return;
		const currentDraft = cloneMatchedStandards(reviewDraftsByUploadId[selectedUpload.id] ?? []);
		currentDraft.splice(index, 1);
		replaceSelectedReviewDraft(currentDraft);
	}

	function updateReviewEvidence(
		standardIndex: number,
		evidenceIndex: number,
		field: 'chunk_id' | 'quote',
		value: string
	) {
		if (!selectedUpload) return;
		const currentDraft = cloneMatchedStandards(reviewDraftsByUploadId[selectedUpload.id] ?? []);
		const targetStandard = currentDraft[standardIndex];
		const targetEvidence = targetStandard?.evidence?.[evidenceIndex];
		if (!targetStandard || !targetEvidence) return;

		targetEvidence[field] = value;
		targetStandard.evidence[evidenceIndex] = targetEvidence;
		currentDraft[standardIndex] = targetStandard;
		replaceSelectedReviewDraft(currentDraft);
	}

	function addReviewEvidence(standardIndex: number) {
		if (!selectedUpload) return;
		const currentDraft = cloneMatchedStandards(reviewDraftsByUploadId[selectedUpload.id] ?? []);
		const targetStandard = currentDraft[standardIndex];
		if (!targetStandard) return;

		targetStandard.evidence = Array.isArray(targetStandard.evidence) ? targetStandard.evidence : [];
		targetStandard.evidence.push({
			chunk_id: '',
			quote: ''
		});
		currentDraft[standardIndex] = targetStandard;
		replaceSelectedReviewDraft(currentDraft);
	}

	function removeReviewEvidence(standardIndex: number, evidenceIndex: number) {
		if (!selectedUpload) return;
		const currentDraft = cloneMatchedStandards(reviewDraftsByUploadId[selectedUpload.id] ?? []);
		const targetStandard = currentDraft[standardIndex];
		if (!targetStandard) return;

		targetStandard.evidence = Array.isArray(targetStandard.evidence) ? targetStandard.evidence : [];
		targetStandard.evidence.splice(evidenceIndex, 1);
		currentDraft[standardIndex] = targetStandard;
		replaceSelectedReviewDraft(currentDraft);
	}

	async function saveReviewChanges() {
		if (!selectedUpload || editingReviewUploadId !== selectedUpload.id || savingReviewUploadId) return;

		savingReviewUploadId = selectedUpload.id;
		actionError = null;
		actionMessage = null;

		try {
			const matchedStandardsDraft = cloneMatchedStandards(
				reviewDraftsByUploadId[selectedUpload.id] ?? []
			);
			const reviewCourseDraft =
				reviewCourseDraftsByUploadId[selectedUpload.id] ?? cloneReviewCourseDraft(selectedUpload);
			const response = await fetchFromAPI<AdminAiMappingApprovalMutationResponse>(
				`/admin/ai-mappings/${selectedUpload.id}/review`,
				{
					method: 'PUT',
					body: JSON.stringify({
						course_id: reviewCourseDraft.courseId,
						section_id: reviewCourseDraft.sectionId,
						course_name: reviewCourseDraft.courseName,
						year: normalizeProgramYear(reviewCourseDraft.programYear),
						semester: reviewCourseDraft.semester,
						matched_standards: matchedStandardsDraft
					})
				}
			);

			updateSelectedUploadApproval(selectedUpload.id, response.approval);
			actionMessage = response.message || 'Syllabus mapping review copy saved successfully.';
			cancelEditingReview();
		} catch (saveError) {
			actionError =
				saveError instanceof Error
					? saveError.message
					: 'Unable to save the syllabus mapping review copy.';
		} finally {
			savingReviewUploadId = null;
		}
	}

	async function runReviewAction(action: 'approve' | 'deny' | 'reevaluate') {
		if (!selectedUpload || reviewActionUploadId || savingReviewUploadId) return;
		const uploadId = selectedUpload.id;

		if (action === 'approve' && !selectedRegisteredCourse) {
			actionError =
				'Choose a registered course for this syllabus before approving it. If the course is not listed yet, register it first.';
			actionMessage = null;
			return;
		}

		if (action === 'deny') {
			const confirmed = confirm(
				`Deny the syllabus mapping review for ${getUploadTitle(selectedUpload)}?\n\nThis keeps the upload available but marks its mapping as denied.`
			);
			if (!confirmed) return;
		}

		reviewActionUploadId = uploadId;
		actionError = null;
		actionMessage = null;

		try {
			const requestBody =
				action === 'approve' && selectedRegisteredCourse
					? JSON.stringify({
							course_id: selectedRegisteredCourse.courseId,
							course_name: selectedRegisteredCourse.courseName,
							section_id:
								String(selectedReviewCourseDraft.sectionId || '').trim() ||
								selectedRegisteredCourse.courseId,
							year:
								normalizeProgramYear(selectedRegisteredCourse.year) ??
								normalizeProgramYear(selectedReviewCourseDraft.programYear),
							semester:
								String(selectedReviewCourseDraft.semester || '').trim() ||
								selectedRegisteredCourse.timeline ||
								''
					  })
					: undefined;
			const response = await fetchFromAPI<AdminAiMappingApprovalMutationResponse>(
				`/admin/ai-mappings/${uploadId}/${action}`,
				{
					method: 'POST',
					body: requestBody
				}
			);

			updateSelectedUploadApproval(uploadId, response.approval);
			if (action === 'approve') {
				const nextSelections = { ...linkedCourseSelectionByUploadId };
				delete nextSelections[uploadId];
				linkedCourseSelectionByUploadId = nextSelections;
			}
			actionMessage = response.message;
			if (action === 'reevaluate') {
				setReviewFilter('pending');
				selectedUploadId = uploadId;
			}
			if (editingReviewUploadId === uploadId) {
				cancelEditingReview();
			}
		} catch (reviewError) {
			actionError =
				reviewError instanceof Error
					? reviewError.message
					: `Unable to ${action} this syllabus mapping.`;
		} finally {
			reviewActionUploadId = null;
		}
	}

	async function deleteSelectedUpload() {
		if (!selectedUpload || deleting) return;

		const confirmed = confirm(
			`Delete ${getUploadTitle(selectedUpload)} permanently?\n\nThis will remove the Firestore Admin_Uploads record, the AI_Mappings_Syllaby_Approval record, any Client_Mappings_Syllaby record, the uploaded source file, matching AI output JSON files, and then rerun analysis for any uploads that remain.`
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
			if (sourceViewerUploadId === selectedUpload.id) {
				clearSourceViewer();
			}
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
			`Delete ${batchSelectionCount} selected upload${batchSelectionCount === 1 ? '' : 's'} permanently?${titlePreview}\n\nThis will remove each Firestore Admin_Uploads record, each AI_Mappings_Syllaby_Approval record, any Client_Mappings_Syllaby records, the uploaded source files, matching AI output JSON files, and then rerun analysis once for any uploads that remain.`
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

			const deletedSelectedUpload = selectedUploadId ? batchSelectedUploadIds.includes(selectedUploadId) : false;
			batchSelectedUploadIds = [];
			if (deletedSelectedUpload) {
				clearSourceViewer();
			}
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
	<input
		bind:this={replaceFileInputEl}
		type="file"
		accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
		class="upload-input-hidden"
		onchange={handleReplaceFileSelection}
	/>
	<div class="admin-header-simple">
		<div>
			<h2>Review Queue</h2>
			<p class="admin-subtitle-dark">
				Review, edit, and approve syllabus-to-CAPTE mappings generated from uploaded syllabi.
			</p>
		</div>
		<div class="header-actions">
			<div class="ai-mode-toggle" role="tablist" aria-label="Syllabus review mode">
				<button
					class="ai-mode-toggle-btn"
					class:active={syllabusReviewMode === 'view'}
					type="button"
					onclick={() => setSyllabusReviewMode('view')}
				>
					Viewer Mode
				</button>
				<button
					class="ai-mode-toggle-btn"
					class:active={syllabusReviewMode === 'edit'}
					type="button"
					onclick={() => setSyllabusReviewMode('edit')}
				>
					Editor Mode
				</button>
			</div>
			<button
				class="btn btn-secondary"
				type="button"
				onclick={() => Promise.all([loadReports(true), loadRegisteredCourses(true)])}
				disabled={loading || refreshing || loadingRegisteredCourses}
			>
				{refreshing || loadingRegisteredCourses ? 'Refreshing...' : 'Refresh'}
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
				<span class="ai-summary-label">Visible Queue</span>
				<strong>{visibleUploads.length}</strong>
				<span class="ai-summary-meta">{uploads.length} total uploads across all review sections</span>
			</div>
			<div class="ai-summary-card">
				<span class="ai-summary-label">Review Queue</span>
				<strong>{summary.pendingReview}/{summary.approvedReview}/{summary.deniedReview}</strong>
				<span class="ai-summary-meta">pending / approved / denied</span>
			</div>
			<div class="ai-summary-card">
				<span class="ai-summary-label">Matched Standards</span>
				<strong>{selectedUpload?.matchedCount ?? 0}</strong>
				<span class="ai-summary-meta">{summary.evidenceCount} evidence quotes in the selected review copy</span>
			</div>
			<div class="ai-summary-card">
				<span class="ai-summary-label">Confidence Mix</span>
				<strong>{summary.highConfidence}/{summary.mediumConfidence}/{summary.lowConfidence}</strong>
				<span class="ai-summary-meta">high / medium / low</span>
			</div>
		</div>

		<div class="ai-filter-bar">
			<button
				class:active={reviewFilter === 'pending'}
				class="ai-filter-pill"
				type="button"
				onclick={() => setReviewFilter('pending')}
			>
				Pending ({summary.pendingReview})
			</button>
			<button
				class:active={reviewFilter === 'approved'}
				class="ai-filter-pill"
				type="button"
				onclick={() => setReviewFilter('approved')}
			>
				Approved ({summary.approvedReview})
			</button>
			<button
				class:active={reviewFilter === 'denied'}
				class="ai-filter-pill"
				type="button"
				onclick={() => setReviewFilter('denied')}
			>
				Denied ({summary.deniedReview})
			</button>
			<button
				class:active={reviewFilter === 'all'}
				class="ai-filter-pill"
				type="button"
				onclick={() => setReviewFilter('all')}
			>
				All ({uploads.length})
			</button>
		</div>

		<datalist id="ai-capte-standards">
			{#each capteStandards as standard}
				<option value={standard.objective_code}>
					{standard.objective_text}
				</option>
			{/each}
		</datalist>

		<div class="ai-layout">
			<aside class="ai-sidebar">
				<div class="ai-panel-shell">
					<div class="ai-sidebar-header">
						<h3 class="admin-section-title">
							{reviewFilter === 'pending'
								? 'Pending Review'
								: reviewFilter === 'approved'
									? 'Approved Mappings'
									: reviewFilter === 'denied'
										? 'Denied Mappings'
										: 'All Uploads'}
						</h3>
						<p class="ai-section-hint">
							{reviewFilter === 'pending'
								? 'Approved or denied items leave this working queue and can still be reopened from their reviewed sections.'
								: 'Mappings remain editable after review, so you can reopen and revise them any time.'}
						</p>
						<p class="ai-sidebar-hint">
							Each completed syllabus report is mirrored into the Firestore review queue before it can be approved or denied.
						</p>
						{#if syllabusReviewMode === 'edit'}
							<p class="ai-sidebar-hint">Select multiple uploads here to delete them together and rerun analysis once.</p>
							<div class="ai-sidebar-actions">
								<button
									class="btn btn-secondary"
									type="button"
									onclick={toggleSelectAllUploads}
									disabled={deleting || refreshing || loading || visibleUploads.length === 0}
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
						{:else}
							<p class="ai-sidebar-hint">
								Viewer Mode keeps the queue read-only. Switch to <strong>Editor Mode</strong> to approve, deny, delete, or rerun uploads.
							</p>
						{/if}
					</div>

					{#if visibleUploads.length === 0}
						<div class="empty-state ai-empty-panel">
							<p>
								{reviewFilter === 'approved'
									? 'No approved syllabus mappings yet.'
									: reviewFilter === 'denied'
										? 'No denied syllabus mappings yet.'
										: reviewFilter === 'pending'
											? 'No syllabus mappings are waiting for review right now.'
											: 'No uploads match this section.'}
							</p>
						</div>
					{:else}
						<div class="ai-upload-list">
							{#each visibleUploads as upload}
								<div
									class:selected={upload.id === selectedUpload?.id}
									class="ai-upload-item"
								>
									<div class="ai-upload-row">
										<div class="ai-upload-select-cell">
											{#if syllabusReviewMode === 'edit'}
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
											{/if}
											{#if upload.id === selectedUpload?.id}
												<span class="metric-badge">Viewing</span>
											{/if}
										</div>
										<button
											type="button"
											class="ai-upload-card-button"
											onclick={() => selectUpload(upload.id)}
										>
											<div class="ai-upload-topline">
												<div class="ai-upload-primary">
													<div class="ai-upload-title">{getUploadTitle(upload)}</div>
													<div class="ai-upload-date">{formatDate(upload.uploadedAt)}</div>
												</div>
												<div class="ai-upload-matches-pill">
													<strong>{upload.matchedCount}</strong>
													<span>{upload.matchedCount === 1 ? 'match' : 'matches'}</span>
												</div>
											</div>
											<div class="ai-upload-badges">
												<span class={`badge ${getStatusBadgeClass(upload)}`}>{summarizeStatus(upload)}</span>
												<span class={`badge ${getReviewBadgeClass(upload)}`}>{formatReviewStatus(upload)}</span>
											</div>
											<div class="ai-upload-meta">
												<span>{formatFileSize(upload.sizeBytes)}</span>
												<span>{upload.fileName || 'Source file pending'}</span>
											</div>
										</button>
									</div>
									{#if upload.approvalError}
										<p class="ai-upload-warning">{upload.approvalError}</p>
									{/if}
								</div>
							{/each}
						</div>
					{/if}
				</div>
			</aside>

			<section class="ai-detail">
				<div class="ai-panel-shell ai-panel-shell-detail">
					<div class="ai-detail-header">
						<h3 class="admin-section-title">Mapping Details</h3>
						<p class="ai-section-hint">
							Select a syllabus in the queue to inspect the mapped standards, evidence, and approval actions.
						</p>
						<p class="ai-mode-hint">
							{syllabusReviewMode === 'view'
								? 'Viewer Mode is for checking the rationale, evidence, and source syllabus without changing the review state.'
								: 'Editor Mode unlocks mapping edits, approval actions, file replacement, and reruns.'}
						</p>
					</div>
					{#if selectedUpload}
						<div class="ai-report-hero">
						<div class="ai-report-header-row">
							<div class="ai-report-copy">
								<div class="ai-report-title-row">
									<h3>
										{isEditingSelectedUpload
											? getDraftUploadTitle(selectedUpload, selectedReviewCourseDraft)
											: getUploadTitle(selectedUpload)}
									</h3>
									<div class="ai-report-badges">
										<span class={`badge ${getStatusBadgeClass(selectedUpload)}`}>{summarizeStatus(selectedUpload)}</span>
										<span class={`badge ${getReviewBadgeClass(selectedUpload)}`}>{formatReviewStatus(selectedUpload)}</span>
									</div>
								</div>
								<p class="ai-report-subtitle">
									Uploaded {formatDate(selectedUpload.uploadedAt)}
									{#if selectedUpload.uploadedByEmail}
										by {selectedUpload.uploadedByEmail}
									{/if}
								</p>
							</div>

							<div class="ai-review-actions">
								{#if isEditingSelectedUpload}
									<button
										class="btn btn-primary"
										type="button"
										onclick={saveReviewChanges}
										disabled={savingReviewUploadId === selectedUpload.id || reviewActionUploadId === selectedUpload.id}
									>
										{savingReviewUploadId === selectedUpload.id ? 'Saving...' : 'Save Changes'}
									</button>
									<button
										class="btn btn-secondary"
										type="button"
										onclick={cancelEditingReview}
										disabled={savingReviewUploadId === selectedUpload.id}
									>
										Cancel
									</button>
								{:else if syllabusReviewMode === 'edit'}
									{@const reviewStatus = getReviewStatus(selectedUpload)}
									<button
										class="btn btn-secondary"
										type="button"
										onclick={startEditingReview}
										disabled={deleting || refreshing || loading || (!selectedUpload.report && !selectedApproval)}
									>
										Edit Mapping
									</button>
									{#if reviewStatus === 'pending' || reviewStatus === 'unavailable'}
										<button
											class="btn btn-primary"
											type="button"
											onclick={() => runReviewAction('approve')}
											disabled={deleting || refreshing || loading || loadingRegisteredCourses || reviewActionUploadId === selectedUpload.id || matchedStandards.length === 0 || !selectedRegisteredCourse}
										>
											{reviewActionUploadId === selectedUpload.id ? 'Working...' : 'Approve'}
										</button>
										<button
											class="btn btn-danger"
											type="button"
											onclick={() => runReviewAction('deny')}
											disabled={deleting || refreshing || loading || reviewActionUploadId === selectedUpload.id || matchedStandards.length === 0}
										>
											{reviewActionUploadId === selectedUpload.id ? 'Working...' : 'Deny'}
										</button>
									{:else}
										<button
											class="btn btn-secondary"
											type="button"
											onclick={() => runReviewAction('reevaluate')}
											disabled={deleting || refreshing || loading || reviewActionUploadId === selectedUpload.id}
										>
											{reviewActionUploadId === selectedUpload.id ? 'Working...' : 'Put Back in Pending'}
										</button>
									{/if}
								{:else}
									<div class="ai-review-mode-note">
										Switch to <strong>Editor Mode</strong> to change this mapping, approve it, or rerun the analysis.
									</div>
								{/if}
								{#if isEditingSelectedUpload || syllabusReviewMode === 'edit'}
									<button
										class="delete-btn"
										type="button"
										onclick={deleteSelectedUpload}
										disabled={deleting || refreshing || loading || savingReviewUploadId === selectedUpload.id}
									>
										{deleting ? 'Deleting...' : 'Delete Permanently'}
									</button>
								{/if}
							</div>
						</div>

						<div class="ai-report-meta-grid">
							<div class="ai-meta-card ai-meta-card-source">
								<span class="ai-meta-label">Source syllabus</span>
								<code>{selectedUpload.storagePath || 'Not available'}</code>
								<div class="ai-meta-actions">
									{#if syllabusReviewMode === 'edit'}
										<button
											class="ai-action-card"
											type="button"
											onclick={() => openSourceFile(selectedUpload)}
											disabled={!canOpenSourceFile(selectedUpload) || !!openingSourceUploadId || !!openingSourceExternalUploadId || !!replacingUploadId || !!rerunningUploadId}
										>
											<span class="ai-action-card-title">
												{openingSourceUploadId === selectedUpload.id ? 'Opening editor...' : 'Edit Document'}
											</span>
											<span class="ai-action-card-note">
												Best when you want to read the syllabus and compare it to the mapping without leaving this workflow.
											</span>
										</button>
									{/if}
									<button
										class="ai-action-card"
										type="button"
										onclick={() => openSourceFileInNewTab(selectedUpload)}
										disabled={!canOpenSourceFile(selectedUpload) || !!openingSourceUploadId || !!openingSourceExternalUploadId || !!replacingUploadId || !!rerunningUploadId}
									>
										<span class="ai-action-card-title">
											{openingSourceExternalUploadId === selectedUpload.id ? 'Opening original file...' : 'View Original File'}
										</span>
										<span class="ai-action-card-note">
											Use the normal PDF or Word view, or let your browser download the original file.
										</span>
									</button>
									{#if syllabusReviewMode === 'edit'}
										<button
											class="ai-action-card"
											type="button"
											onclick={() => openReplaceFilePicker(selectedUpload)}
											disabled={!selectedUpload.id || !!replacingUploadId || !!rerunningUploadId || deleting}
										>
											<span class="ai-action-card-title">
												{replacingUploadId === selectedUpload.id ? 'Uploading new file...' : 'Upload Updated File'}
											</span>
											<span class="ai-action-card-note">
												Choose this when you have a newer or corrected syllabus and want it to replace this one.
											</span>
										</button>
										<button
											class="ai-action-card"
											type="button"
											onclick={rerunSelectedUploadAnalysis}
											disabled={!selectedUpload.id || !!replacingUploadId || !!rerunningUploadId || deleting}
										>
											<span class="ai-action-card-title">
												{rerunningUploadId === selectedUpload.id ? 'Running mapping again...' : 'Run Mapping Again'}
											</span>
											<span class="ai-action-card-note">
												Use this after changes when you want a fresh syllabus-to-CAPTE result without deleting the review item.
											</span>
										</button>
									{/if}
								</div>
								<p class="ai-meta-hint">
									{syllabusReviewMode === 'edit'
										? 'Choose the option that matches what you want to do with this syllabus file.'
										: 'Viewer Mode keeps file actions read-only. Switch to Editor Mode to replace the file or rerun the mapping.'}
								</p>
							</div>
							<div class="ai-meta-card ai-meta-card-output">
								<span class="ai-meta-label">Output path</span>
								<code>{selectedUpload.outputPath || 'Pending'}</code>
							</div>
							<div class="ai-meta-card">
								{#if syllabusReviewMode === 'edit' && (isEditingSelectedUpload || getReviewStatus(selectedUpload) === 'pending' || getReviewStatus(selectedUpload) === 'unavailable')}
									<label class="ai-field">
										<span class="ai-meta-label">Save approved syllabus to</span>
										<select
											class="ai-input"
											value={selectedRegisteredCourse?.courseId || ''}
											onchange={(event) =>
												updateLinkedCourseSelection(
													(event.currentTarget as HTMLSelectElement).value
												)}
											disabled={loadingRegisteredCourses || registeringCourseUploadId === selectedUpload.id}
										>
											<option value="">
												{loadingRegisteredCourses
													? 'Loading registered courses...'
													: 'Select a registered course'}
											</option>
											{#each registeredCourses as course}
												<option value={course.courseId}>
													{formatRegisteredCourseLabel(course)}
												</option>
											{/each}
										</select>
									</label>
									{#if selectedRegisteredCourse}
										<p class="ai-meta-hint">
											This syllabus will be saved under <strong>{formatRegisteredCourseLabel(selectedRegisteredCourse)}</strong> in Course Directory when you approve it.
										</p>
									{:else if registeredCoursesError}
										<p class="ai-meta-hint">{registeredCoursesError}</p>
									{:else}
										<p class="ai-meta-hint">
											Approval is locked until you choose a registered course. If it is not listed yet, register it first so it has a home in the course directory.
										</p>
									{/if}
									{#if !selectedRegisteredCourse}
										<div class="ai-course-link-actions">
											<button
												class="btn btn-secondary"
												type="button"
												onclick={registerCurrentCourseForApproval}
												disabled={!canRegisterCurrentCourse || registeringCourseUploadId === selectedUpload.id}
											>
												{registeringCourseUploadId === selectedUpload.id
													? 'Registering...'
													: 'Register This Course First'}
											</button>
											<p class="ai-meta-hint">
												Use this when the syllabus points to a course that is not in the registry yet. It creates the course shell first, then you can approve the syllabus into it.
											</p>
										</div>
									{/if}
								{:else}
									<span class="ai-meta-label">
										{getReviewStatus(selectedUpload) === 'approved' ? 'Saved to course' : 'Approval target'}
									</span>
									<code>
										{selectedRegisteredCourse
											? formatRegisteredCourseLabel(selectedRegisteredCourse)
											: getDisplayedCourseCode(selectedUpload) || getDisplayedCourseName(selectedUpload) || 'Choose in Editor Mode'}
									</code>
									<p class="ai-meta-hint">
										{getReviewStatus(selectedUpload) === 'approved'
											? 'This approved syllabus is currently saved under the course above in Course Directory.'
											: 'Use Editor Mode to choose the registered course this syllabus should save into before approval.'}
									</p>
								{/if}
							</div>
							<div class="ai-meta-card">
								{#if isEditingSelectedUpload}
									<label class="ai-field">
										<span class="ai-meta-label">Course code</span>
										<input
											class="ai-input"
											type="text"
											placeholder="PT 618"
											value={selectedReviewCourseDraft.courseId}
											oninput={(event) =>
												updateReviewCourseDraft(
													'courseId',
													(event.currentTarget as HTMLInputElement).value
												)}
										/>
									</label>
									<p class="ai-meta-hint">This drives the title format shown for the syllabus mapping.</p>
								{:else}
									<span class="ai-meta-label">Course code</span>
									<code>{getDisplayedCourseCode(selectedUpload) || 'Best guess pending'}</code>
									<p class="ai-meta-hint">Best guess from the AI result and uploaded syllabus filename.</p>
								{/if}
							</div>
							<div class="ai-meta-card">
								{#if isEditingSelectedUpload}
									<label class="ai-field">
										<span class="ai-meta-label">Course name</span>
										<input
											class="ai-input"
											type="text"
											placeholder="Patient Care Skills"
											value={selectedReviewCourseDraft.courseName}
											oninput={(event) =>
												updateReviewCourseDraft(
													'courseName',
													(event.currentTarget as HTMLInputElement).value
												)}
										/>
									</label>
									<p class="ai-meta-hint">Use the official human-readable course title here.</p>
								{:else}
									<span class="ai-meta-label">Course name</span>
									<code>{getDisplayedCourseName(selectedUpload) || 'Best guess pending'}</code>
								{/if}
							</div>
							<div class="ai-meta-card">
								{#if isEditingSelectedUpload}
									<label class="ai-field">
										<span class="ai-meta-label">Semester</span>
										<select
											class="ai-input"
											value={selectedReviewCourseDraft.semester}
											onchange={(event) =>
												updateReviewCourseDraft(
													'semester',
													(event.currentTarget as HTMLSelectElement).value
												)}
										>
											<option value="">Select semester</option>
											<option value="Semester I">Semester I</option>
											<option value="Semester II">Semester II</option>
											<option value="Summer">Summer</option>
										</select>
									</label>
									<p class="ai-meta-hint">Use Semester I for fall, Semester II for winter or spring, and Summer for summer terms.</p>
								{:else}
									<span class="ai-meta-label">Semester</span>
									<code>{getUploadSemester(selectedUpload) || 'Best guess pending'}</code>
									<p class="ai-meta-hint">Semester I = fall. Semester II = winter or spring. Summer = summer term.</p>
								{/if}
							</div>
							<div class="ai-meta-card">
								{#if isEditingSelectedUpload}
									<label class="ai-field">
										<span class="ai-meta-label">Program year</span>
										<select
											class="ai-input"
											value={selectedReviewCourseDraft.programYear}
											onchange={(event) =>
												updateReviewCourseDraft(
													'programYear',
													(event.currentTarget as HTMLSelectElement).value
												)}
										>
											<option value="">Select program year</option>
											{#each PROGRAM_YEAR_OPTIONS as programYear}
												<option value={programYear}>Year {programYear}</option>
											{/each}
										</select>
									</label>
									<p class="ai-meta-hint">Every registered course must belong to Year 1, Year 2, or Year 3 of the program.</p>
								{:else}
									<span class="ai-meta-label">Program year</span>
									<code>{getDisplayedProgramYear(selectedUpload) ? formatProgramYearLabel(getDisplayedProgramYear(selectedUpload)) : 'Choose before registering'}</code>
									<p class="ai-meta-hint">Pick this before registering a new course from syllabus review.</p>
								{/if}
							</div>
							<div class="ai-meta-card">
								{#if isEditingSelectedUpload}
									<label class="ai-field">
										<span class="ai-meta-label">Section ID</span>
										<input
											class="ai-input"
											type="text"
											placeholder="PT 618"
											value={selectedReviewCourseDraft.sectionId}
											oninput={(event) =>
												updateReviewCourseDraft(
													'sectionId',
													(event.currentTarget as HTMLInputElement).value
												)}
										/>
									</label>
								{:else}
									<span class="ai-meta-label">Section ID</span>
									<code>{getUploadSectionId(selectedUpload) || 'Best guess pending'}</code>
								{/if}
							</div>
							<div class="ai-meta-card">
								<span class="ai-meta-label">Review state</span>
								<code>{formatReviewStatus(selectedUpload)}</code>
								<p class="ai-meta-hint">
									{#if selectedApproval?.reviewedAt}
										Last reviewed {formatDate(selectedApproval.reviewedAt)}
										{#if selectedApproval.reviewedBy}
											by {selectedApproval.reviewedBy}
										{/if}
									{:else if selectedApproval?.updatedAt}
										Last synced {formatDate(selectedApproval.updatedAt)}
									{:else}
										Waiting for admin review.
									{/if}
								</p>
							</div>
						</div>

						{#if sourceViewerUploadId === selectedUpload.id}
							<section class="ai-source-viewer" bind:this={sourceViewerEl}>
								<div class="ai-source-viewer-header">
									<div class="ai-source-viewer-copy">
										<span class="ai-meta-label">Embedded viewer</span>
										<h4>{selectedUpload.fileName || getUploadTitle(selectedUpload)}</h4>
										<p class="ai-meta-hint">
											{sourceViewerMode === 'pdf' && sourceViewerPage
												? `Showing page ${sourceViewerPage} inside the app.`
												: 'Viewing the uploaded source syllabus directly inside the review screen.'}
										</p>
									</div>
									<div class="ai-source-viewer-actions">
										{#if sourceViewerMode === 'pdf' && sourceViewerPage}
											<span class="badge badge-info">Page {sourceViewerPage}</span>
										{/if}
										<button
											class="btn btn-secondary"
											type="button"
											onclick={clearSourceViewer}
											disabled={openingSourceUploadId === selectedUpload.id}
										>
											Close Viewer
										</button>
									</div>
								</div>

								{#if openingSourceUploadId === selectedUpload.id}
									<div class="empty-state ai-source-viewer-empty">
										<p>Loading the embedded syllabus preview...</p>
									</div>
								{:else if sourceViewerError}
									<div class="error-state ai-source-viewer-empty">
										<p>{sourceViewerError}</p>
									</div>
								{:else if sourceViewerMode === 'pdf' && sourceViewerPdfUrl}
									<iframe
										class="ai-source-viewer-frame"
										src={sourceViewerPdfUrl}
										title={`Embedded preview of ${selectedUpload.fileName}`}
									></iframe>
								{:else if sourceViewerMode === 'html' && sourceViewerHtmlDocument}
									<iframe
										class="ai-source-viewer-frame ai-source-viewer-frame-html"
										srcdoc={sourceViewerHtmlDocument}
										title={`Embedded preview of ${selectedUpload.fileName}`}
										sandbox=""
									></iframe>
								{:else if sourceViewerMode === 'csv'}
									{#if sourceViewerCsvRows.length > 0}
										<div>
											<div class="ai-source-viewer-table-wrap">
												<table class="ai-source-viewer-table">
													<thead>
														<tr>
															{#each sourceViewerCsvRows[0] as cell, cellIndex}
																<th scope="col">{cell || `Column ${cellIndex + 1}`}</th>
															{/each}
														</tr>
													</thead>
													<tbody>
														{#each sourceViewerCsvRows.slice(1) as row}
															<tr>
																{#each row as cell}
																	<td>{cell}</td>
																{/each}
															</tr>
														{/each}
													</tbody>
												</table>
											</div>
											{#if sourceViewerMessage}
												<p class="ai-source-viewer-note">{sourceViewerMessage}</p>
											{/if}
										</div>
									{:else if sourceViewerText}
										<div>
											<pre class="ai-source-viewer-text">{sourceViewerText}</pre>
											{#if sourceViewerMessage}
												<p class="ai-source-viewer-note">{sourceViewerMessage}</p>
											{/if}
										</div>
									{:else}
										<div class="empty-state ai-source-viewer-empty">
											<p>{sourceViewerMessage || 'This CSV file did not contain previewable rows.'}</p>
										</div>
									{/if}
								{:else if sourceViewerMode === 'text' && sourceViewerText}
									<div>
										<pre class="ai-source-viewer-text">{sourceViewerText}</pre>
										{#if sourceViewerMessage}
											<p class="ai-source-viewer-note">{sourceViewerMessage}</p>
										{/if}
									</div>
								{:else}
									<div class="empty-state ai-source-viewer-empty">
										<p>{sourceViewerMessage || 'Embedded preview is not available for this file yet.'}</p>
									</div>
								{/if}
							</section>
						{/if}

						{#if matchedStandards.length > 0}
							<div class="ai-section-chips">
								{#each getSectionCounts(matchedStandards) as item}
									<span class="metric-badge">{item.section}: {item.count}</span>
								{/each}
							</div>
						{/if}
					</div>

					{#if selectedUpload.approvalError}
						<div class="alert-message alert-warning ai-inline-message">
							{selectedUpload.approvalError}
						</div>
					{/if}

					{#if selectedChunkLookupMessage}
						<div class="alert-message alert-warning ai-inline-message">
							{selectedChunkLookupMessage}
						</div>
					{/if}

					{#if matchedStandards.length > 0 || selectedApproval}
						<div class="ai-standards-shell">
							<div class="ai-standards-header">
								<h4>Mapped Standards</h4>
								<span>{matchedStandards.length} standard{matchedStandards.length === 1 ? '' : 's'} in this review copy</span>
							</div>
							<div class="ai-standards-list">
							{#if isEditingSelectedUpload}
								<div class="ai-edit-toolbar">
									<p class="ai-edit-hint">
										Editing the Firestore review copy stored in <code>AI_Mappings_Syllaby_Approval</code>.
									</p>
									<button class="btn btn-secondary" type="button" onclick={addReviewStandard}>
										Add Standard
									</button>
								</div>
							{/if}

							{#if matchedStandards.length === 0}
								<div class="empty-state">
									<p>This syllabus review copy does not have any mapped standards yet.</p>
								</div>
							{:else}
								{#each matchedStandards as standard, standardIndex}
									<article class:ai-standard-card-editing={isEditingSelectedUpload} class="ai-standard-card">
										{#if isEditingSelectedUpload}
											<div class="ai-standard-editor-grid">
												<label class="ai-field">
													<span class="ai-field-label">CAPTE Code</span>
													<input
														class="ai-input"
														list="ai-capte-standards"
														type="text"
														value={standard.code}
														oninput={(event) =>
															updateReviewStandard(
																standardIndex,
																'code',
																(event.currentTarget as HTMLInputElement).value
															)}
													/>
												</label>
												<label class="ai-field">
													<span class="ai-field-label">Confidence</span>
													<select
														class="ai-input"
														value={normalizeConfidence(standard.confidence) === 'unknown' ? 'medium' : normalizeConfidence(standard.confidence)}
														onchange={(event) =>
															updateReviewStandard(
																standardIndex,
																'confidence',
																(event.currentTarget as HTMLSelectElement).value
															)}
													>
														<option value="high">High</option>
														<option value="medium">Medium</option>
														<option value="low">Low</option>
													</select>
												</label>
											</div>

											<label class="ai-field">
												<span class="ai-field-label">Description</span>
												<textarea
													class="ai-textarea"
													rows="3"
													oninput={(event) =>
														updateReviewStandard(
															standardIndex,
															'description',
															(event.currentTarget as HTMLTextAreaElement).value
														)}
												>{standard.description}</textarea>
											</label>

											<label class="ai-field">
												<span class="ai-field-label">Rationale</span>
												<textarea
													class="ai-textarea"
													rows="4"
													oninput={(event) =>
														updateReviewStandard(
															standardIndex,
															'rationale',
															(event.currentTarget as HTMLTextAreaElement).value
														)}
												>{standard.rationale}</textarea>
											</label>

											<div class="ai-standard-editor-actions">
												<button
													class="btn btn-secondary"
													type="button"
													onclick={() => addReviewEvidence(standardIndex)}
												>
													Add Evidence
												</button>
												<button
													class="btn btn-danger"
													type="button"
													onclick={() => removeReviewStandard(standardIndex)}
												>
													Remove Standard
												</button>
											</div>

											<div class="ai-evidence-list">
												{#if Array.isArray(standard.evidence) && standard.evidence.length > 0}
													{#each standard.evidence as evidence, evidenceIndex}
														{@const detail = getEvidenceChunkDetail(evidence.chunk_id)}
														<div class="ai-evidence-item ai-evidence-item-editing">
															<div class="ai-evidence-edit-grid">
																<label class="ai-field">
																	<span class="ai-field-label">Chunk ID</span>
																	<input
																		class="ai-input"
																		type="text"
																		value={evidence.chunk_id}
																		oninput={(event) =>
																			updateReviewEvidence(
																				standardIndex,
																				evidenceIndex,
																				'chunk_id',
																				(event.currentTarget as HTMLInputElement).value
																			)}
																	/>
																</label>
																<div class="ai-evidence-inline-actions">
																	{#if detail?.page !== null && detail?.page !== undefined}
																		<span class="ai-evidence-page">Page {detail.page}</span>
																		<button
																			class="btn btn-secondary ai-evidence-open-btn"
																			type="button"
																			onclick={() => openSourceFile(selectedUpload, detail.page)}
																			disabled={!!openingSourceUploadId}
																		>
																			View Page {detail.page}
																		</button>
																	{/if}
																	<button
																		class="btn btn-danger"
																		type="button"
																		onclick={() => removeReviewEvidence(standardIndex, evidenceIndex)}
																	>
																		Remove Evidence
																	</button>
																</div>
															</div>
															<label class="ai-field">
																<span class="ai-field-label">Quote</span>
																<textarea
																	class="ai-textarea"
																	rows="3"
																	oninput={(event) =>
																		updateReviewEvidence(
																			standardIndex,
																			evidenceIndex,
																			'quote',
																			(event.currentTarget as HTMLTextAreaElement).value
																		)}
																>{evidence.quote}</textarea>
															</label>
														</div>
													{/each}
												{:else}
													<div class="ai-evidence-empty">
														No evidence quotes added yet.
													</div>
												{/if}
											</div>
										{:else}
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
														{@const detail = getEvidenceChunkDetail(evidence.chunk_id)}
														<div class="ai-evidence-item">
															<div class="ai-evidence-header">
																<div class="ai-evidence-chip-row">
																	<div class="ai-evidence-chip">{evidence.chunk_id}</div>
																	{#if detail?.page !== null && detail?.page !== undefined}
																		<span class="ai-evidence-page">Page {detail.page}</span>
																	{:else if loadingChunkDetailsUploadId === selectedUpload.id}
																		<span class="ai-evidence-page ai-evidence-page-muted">Locating page...</span>
																	{/if}
																</div>
																{#if detail?.page !== null && detail?.page !== undefined}
																	<button
																		class="btn btn-secondary ai-evidence-open-btn"
																		type="button"
																		onclick={() => openSourceFile(selectedUpload, detail.page)}
																		disabled={!!openingSourceUploadId}
																	>
																		View Page {detail.page}
																	</button>
																{/if}
															</div>
															<blockquote>{evidence.quote}</blockquote>
														</div>
													{/each}
												</div>
											{/if}
										{/if}
									</article>
								{/each}
							{/if}
							</div>
						</div>
					{:else if isUploadQueuedOrTriggered(selectedUpload) && !isUploadStale(selectedUpload) && !selectedUpload.analysisError && !selectedUpload.reportError}
						<div class="empty-state">
							<p>The AI job has started, but the JSON report is not available yet.</p>
							<p class="ai-empty-hint">Refresh this tab after a minute or two to pick up the completed output.</p>
						</div>
					{:else if isUploadStale(selectedUpload)}
						<div class="error-state">
							<p>
								This upload no longer looks like it is actively processing. No report was linked
								{#if formatAnalysisAge(selectedUpload)}
									after {formatAnalysisAge(selectedUpload)}
								{/if}.
							</p>
							<p class="ai-empty-hint">
								Use <strong>Run Mapping Again</strong> to retry the analysis for this file.
							</p>
						</div>
					{:else}
						<div class="error-state">
							<p>{selectedUpload.analysisError || selectedUpload.reportError || 'No parsed AI report is available for this upload yet.'}</p>
						</div>
					{/if}
					{:else}
						<div class="empty-state ai-empty-panel">
							<p>
								{reviewFilter === 'approved'
									? 'Choose an approved mapping from the left to review or edit it.'
									: reviewFilter === 'denied'
										? 'Choose a denied mapping from the left to reopen it or edit it.'
										: reviewFilter === 'pending'
											? 'No syllabus mappings are waiting in the pending queue.'
											: 'Choose an upload from the left to inspect its syllabus mapping.'}
							</p>
						</div>
					{/if}
				</div>
			</section>
		</div>
	{/if}
</div>

<style>
	.ai-mapping-card {
		min-height: 640px;
		min-width: 0;
	}

	.ai-warning {
		margin: 1rem 1.5rem 0;
	}

	.header-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
		align-items: flex-start;
		justify-content: flex-end;
	}

	.ai-mode-toggle {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		padding: 0.25rem;
		border: 1px solid var(--admin-gray-200);
		border-radius: var(--admin-radius-full);
		background: var(--admin-gray-100);
	}

	.ai-mode-toggle-btn {
		border: none;
		background: transparent;
		color: var(--admin-slate-700);
		padding: 0.55rem 0.95rem;
		border-radius: var(--admin-radius-full);
		font: inherit;
		font-weight: 700;
		cursor: pointer;
		transition:
			background var(--admin-transition-base),
			color var(--admin-transition-base),
			box-shadow var(--admin-transition-base);
	}

	.ai-mode-toggle-btn:hover {
		color: var(--admin-primary);
	}

	.ai-mode-toggle-btn.active {
		background: var(--admin-white);
		color: var(--admin-primary);
		box-shadow: var(--admin-shadow-sm);
	}

	.ai-inline-message {
		margin-top: 1rem;
	}

	.ai-empty-hint {
		margin-top: 0.35rem;
		color: var(--admin-gray-500);
	}

	.ai-filter-bar {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
		padding: 1rem 1.5rem 0;
	}

	.ai-filter-pill {
		border: 1px solid var(--admin-gray-200);
		border-radius: var(--admin-radius-full);
		background: var(--admin-white);
		color: var(--admin-slate-700);
		padding: 0.55rem 0.95rem;
		font: inherit;
		font-weight: 700;
		cursor: pointer;
		transition:
			background var(--admin-transition-base),
			border-color var(--admin-transition-base),
			color var(--admin-transition-base),
			box-shadow var(--admin-transition-base);
	}

	.ai-filter-pill:hover {
		border-color: var(--admin-primary-light);
		color: var(--admin-primary);
	}

	.ai-filter-pill.active {
		background: var(--admin-primary);
		border-color: var(--admin-primary);
		color: var(--admin-white);
		box-shadow: 0 10px 24px rgba(37, 99, 235, 0.18);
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
		min-width: 0;
		overflow: hidden;
	}

	.ai-summary-card strong {
		font-size: clamp(1.45rem, 2vw + 0.95rem, 2rem);
		line-height: 1;
		color: var(--admin-gray-900);
		overflow-wrap: anywhere;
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
		overflow-wrap: anywhere;
	}

	.ai-layout {
		display: grid;
		grid-template-columns: minmax(380px, 460px) minmax(0, 1fr);
		gap: 1.5rem;
		padding: 1rem 1.5rem 1.5rem;
		min-width: 0;
		background:
			linear-gradient(180deg, var(--admin-slate-50) 0%, rgba(255, 255, 255, 0.85) 100%);
	}

	.ai-panel-shell {
		background: var(--admin-white);
		border: 1px solid var(--admin-gray-200);
		border-radius: var(--admin-radius-lg);
		box-shadow: var(--admin-shadow-md);
		overflow: hidden;
		min-width: 0;
	}

	.ai-panel-shell-detail {
		min-height: 100%;
	}

	.ai-sidebar {
		min-width: 0;
	}

	.ai-detail {
		min-width: 0;
	}

	.ai-sidebar-header,
	.ai-detail-header {
		padding: 1.25rem 1.5rem 1rem;
		border-bottom: 1px solid var(--admin-gray-200);
		background: linear-gradient(180deg, var(--admin-white) 0%, var(--admin-slate-50) 100%);
	}

	.ai-detail-header {
		background: var(--admin-white);
	}

	.ai-section-hint {
		margin: 0.45rem 0 0;
		font-size: 0.9375rem;
		color: var(--admin-gray-500);
		line-height: 1.5;
	}

	.ai-mode-hint {
		margin: 0.5rem 0 0;
		font-size: 0.875rem;
		color: var(--admin-gray-500);
		line-height: 1.45;
	}

	.ai-sidebar-hint {
		margin: 0.35rem 0 0;
		font-size: var(--admin-font-sm);
		color: var(--admin-gray-500);
		line-height: 1.5;
		overflow-wrap: anywhere;
	}

	.ai-upload-list {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
		padding: 1rem;
		min-width: 0;
	}

	.ai-upload-item {
		display: block;
		padding: 0;
		border: 1px solid var(--admin-gray-200);
		border-radius: var(--admin-radius-lg);
		background: var(--admin-white);
		transition:
			background var(--admin-transition-base),
			border-color var(--admin-transition-base),
			box-shadow var(--admin-transition-base);
		min-width: 0;
		overflow: hidden;
	}

	.ai-upload-item:hover {
		background: var(--admin-gray-50);
		box-shadow: var(--admin-shadow-sm);
	}

	.ai-upload-item.selected {
		background: #eff6ff;
		border-color: rgba(59, 130, 246, 0.35);
		box-shadow:
			inset 3px 0 0 #3b82f6,
			var(--admin-shadow-sm);
	}

	.ai-sidebar-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.6rem;
		margin-top: 0.85rem;
	}

	.ai-upload-row {
		display: flex;
		flex-direction: column;
		gap: 0.85rem;
		padding: 1rem 1.25rem;
		min-width: 0;
	}

	.ai-upload-select-cell {
		display: flex;
		flex-direction: row;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		min-width: 0;
	}

	.ai-upload-checkbox input {
		width: 1rem;
		height: 1rem;
		margin: 0;
		accent-color: var(--admin-primary);
	}

	.ai-upload-checkbox {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--admin-slate-700);
		cursor: pointer;
	}

	.ai-upload-card-button {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		padding: 0;
		border: none;
		background: transparent;
		text-align: left;
		cursor: pointer;
		min-width: 0;
		width: 100%;
	}

	.ai-upload-card-button:focus-visible {
		outline: 2px solid rgba(59, 130, 246, 0.45);
		outline-offset: 2px;
		border-radius: var(--admin-radius-md);
	}

	.ai-upload-topline {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 0.75rem;
		flex-wrap: wrap;
		min-width: 0;
	}

	.ai-upload-primary {
		min-width: 0;
		flex: 1 1 220px;
	}

	.ai-upload-title {
		font-weight: 700;
		font-size: 1rem;
		color: var(--admin-gray-900);
		overflow-wrap: anywhere;
		word-break: break-word;
	}

	.ai-upload-badges {
		display: flex;
		flex-wrap: wrap;
		gap: 0.45rem;
		min-width: 0;
	}

	.ai-upload-matches-pill {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 0.2rem;
		min-width: 92px;
		padding: 0.5rem 0.7rem;
		border-radius: var(--admin-radius-md);
		background: var(--admin-slate-50);
		border: 1px solid var(--admin-gray-200);
		color: var(--admin-gray-500);
		font-size: 0.78rem;
		flex: 0 0 auto;
	}

	.ai-upload-matches-pill strong {
		font-size: 1.2rem;
		line-height: 1;
		color: var(--admin-gray-900);
	}

	.ai-upload-date {
		margin-top: 0.25rem;
		font-size: var(--admin-font-sm);
		color: var(--admin-gray-500);
	}

	.ai-upload-meta {
		display: flex;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 0.75rem;
		padding-top: 0.75rem;
		border-top: 1px solid var(--admin-gray-100);
		font-size: var(--admin-font-sm);
		color: var(--admin-slate-600);
		min-width: 0;
	}

	.ai-upload-meta span:last-child {
		overflow-wrap: anywhere;
		word-break: break-word;
	}

	.ai-upload-warning {
		margin: 0;
		padding: 0 1.25rem 1rem;
		font-size: 0.8rem;
		color: var(--admin-danger-700, #b91c1c);
		overflow-wrap: anywhere;
	}

	.ai-empty-panel {
		min-height: 180px;
		display: flex;
		align-items: center;
		justify-content: center;
		text-align: center;
	}

	.ai-detail {
		min-width: 0;
	}

	.ai-report-hero {
		margin: 1.25rem;
		padding: 1.1rem 1.25rem 1.25rem 1.85rem;
		border: 1px solid var(--admin-gray-200);
		border-left: 3px solid #3b82f6;
		border-radius: var(--admin-radius-lg);
		background: linear-gradient(to right, #f3f4f6, #fafafa);
		box-shadow: none;
		min-width: 0;
		overflow: hidden;
	}

	.ai-report-title-row {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 1rem;
		flex-wrap: wrap;
		min-width: 0;
	}

	.ai-report-header-row {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 1rem;
		flex-wrap: wrap;
		min-width: 0;
	}

	.ai-report-badges,
	.ai-review-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.65rem;
		align-items: flex-start;
	}

	.ai-review-mode-note {
		max-width: 22rem;
		padding: 0.85rem 1rem;
		border: 1px solid var(--admin-blue-200);
		border-radius: var(--admin-radius-lg);
		background: var(--admin-blue-50);
		color: var(--admin-blue-900);
		font-size: 0.9rem;
		line-height: 1.45;
	}

	.ai-report-copy {
		min-width: 0;
		flex: 1 1 340px;
	}

	.ai-report-title-row h3 {
		margin: 0;
		font-size: clamp(1.2rem, 1rem + 1vw, 1.5rem);
		color: var(--admin-gray-900);
		overflow-wrap: anywhere;
		word-break: break-word;
	}

	.ai-report-subtitle {
		margin: 0.55rem 0 0;
		color: var(--admin-gray-500);
		overflow-wrap: anywhere;
	}

	.ai-report-meta-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr));
		gap: 1rem;
		margin-top: 1rem;
	}

	.ai-meta-card {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		padding: 0.85rem 1rem;
		border-radius: var(--admin-radius-lg);
		background: rgba(255, 255, 255, 0.86);
		border: 1px solid var(--admin-gray-200);
		min-width: 0;
		overflow: hidden;
	}

	.ai-meta-card-source {
		grid-column: span 2;
	}

	.ai-meta-card-output {
		min-height: 100%;
	}

	.ai-report-meta-grid code {
		display: block;
		max-width: 100%;
		font-size: var(--admin-font-sm);
		color: var(--admin-slate-700);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		word-break: break-word;
	}

	.ai-meta-actions {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
		gap: 0.75rem;
		min-width: 0;
	}

	.ai-course-link-actions {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		margin-top: 0.35rem;
	}

	.ai-action-card {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.4rem;
		width: 100%;
		padding: 0.9rem 1rem;
		border: 1px solid var(--admin-gray-300);
		border-radius: var(--admin-radius-lg);
		background: var(--admin-white);
		color: var(--admin-gray-900);
		text-align: left;
		cursor: pointer;
		transition:
			border-color var(--admin-transition-fast),
			box-shadow var(--admin-transition-fast),
			background var(--admin-transition-fast),
			transform var(--admin-transition-fast);
		min-height: 124px;
		min-width: 0;
		overflow: hidden;
	}

	.ai-action-card:hover:not(:disabled) {
		background: var(--admin-slate-50);
		border-color: var(--admin-primary-light);
		box-shadow: var(--admin-shadow-sm);
		transform: translateY(-1px);
	}

	.ai-action-card:focus-visible {
		outline: 2px solid rgba(59, 130, 246, 0.22);
		outline-offset: 0;
		border-color: var(--admin-primary);
	}

	.ai-action-card:disabled {
		opacity: 0.65;
		cursor: not-allowed;
		transform: none;
	}

	.ai-action-card-title {
		font-size: 1rem;
		font-weight: 700;
		line-height: 1.2;
		overflow-wrap: anywhere;
	}

	.ai-action-card-note {
		font-size: 0.8125rem;
		line-height: 1.45;
		color: var(--admin-gray-500);
		overflow-wrap: anywhere;
	}

	.ai-meta-hint {
		margin: 0;
		font-size: var(--admin-font-sm);
		line-height: 1.45;
		color: var(--admin-gray-500);
		overflow-wrap: anywhere;
	}

	.ai-meta-label {
		font-size: 0.72rem;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--admin-gray-500);
	}

	.ai-source-viewer {
		margin-top: 1rem;
		border: 1px solid var(--admin-gray-200);
		border-radius: var(--admin-radius-xl);
		background: var(--admin-white);
		box-shadow: var(--admin-shadow-sm);
		overflow: hidden;
		min-width: 0;
	}

	.ai-source-viewer-header {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 1rem;
		flex-wrap: wrap;
		padding: 1rem 1.1rem;
		border-bottom: 1px solid var(--admin-gray-200);
		background:
			radial-gradient(circle at top left, rgba(59, 130, 246, 0.08), transparent 36%),
			linear-gradient(180deg, var(--admin-slate-50) 0%, var(--admin-white) 100%);
	}

	.ai-source-viewer-copy {
		min-width: 0;
		flex: 1 1 320px;
	}

	.ai-source-viewer-copy h4 {
		margin: 0.35rem 0 0;
		font-size: 1.05rem;
		color: var(--admin-gray-900);
		overflow-wrap: anywhere;
		word-break: break-word;
	}

	.ai-source-viewer-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.65rem;
		align-items: center;
	}

	.ai-source-viewer-empty {
		min-height: 180px;
	}

	.ai-source-viewer-frame {
		display: block;
		width: 100%;
		min-height: 680px;
		border: none;
		background: var(--admin-white);
	}

	.ai-source-viewer-frame-html {
		background: var(--admin-slate-50);
	}

	.ai-source-viewer-text {
		margin: 0;
		padding: 1rem 1.1rem 1.15rem;
		max-height: 720px;
		overflow: auto;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		word-break: break-word;
		font-family: ui-monospace, SFMono-Regular, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.94rem;
		line-height: 1.6;
		color: var(--admin-slate-700);
		background: var(--admin-white);
	}

	.ai-source-viewer-note {
		margin: 0;
		padding: 0.85rem 1.1rem 1rem;
		border-top: 1px solid var(--admin-gray-200);
		background: var(--admin-slate-50);
		color: var(--admin-gray-500);
		font-size: var(--admin-font-sm);
		line-height: 1.5;
		overflow-wrap: anywhere;
	}

	.ai-source-viewer-table-wrap {
		max-height: 720px;
		overflow: auto;
		background: var(--admin-white);
	}

	.ai-source-viewer-table {
		width: max-content;
		min-width: 100%;
		border-collapse: collapse;
	}

	.ai-source-viewer-table th,
	.ai-source-viewer-table td {
		padding: 0.8rem 0.9rem;
		border: 1px solid var(--admin-gray-200);
		text-align: left;
		vertical-align: top;
		background: var(--admin-white);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		word-break: break-word;
	}

	.ai-source-viewer-table th {
		position: sticky;
		top: 0;
		z-index: 1;
		background: var(--admin-slate-50);
		color: var(--admin-slate-700);
	}

	.ai-section-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 1rem;
		min-width: 0;
	}

	.ai-standards-list {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		min-width: 0;
	}

	.ai-standards-shell {
		margin: 0 1.25rem 1.25rem;
		padding: 1rem 1.25rem 1.25rem 1.85rem;
		border: 1px solid var(--admin-gray-200);
		border-left: 3px solid #3b82f6;
		border-radius: var(--admin-radius-lg);
		background: linear-gradient(to right, #f3f4f6, #fafafa);
	}

	.ai-standards-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 1rem;
		flex-wrap: wrap;
		margin-bottom: 0.9rem;
		padding-bottom: 0.65rem;
		border-bottom: 1px solid var(--admin-gray-200);
	}

	.ai-standards-header h4 {
		margin: 0;
		font-size: 0.875rem;
		font-weight: 600;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: var(--admin-gray-700);
	}

	.ai-standards-header span {
		font-size: 0.8125rem;
		color: var(--admin-gray-500);
	}

	.ai-edit-toolbar {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 0.75rem;
		padding: 0.95rem 1rem;
		border: 1px dashed rgba(59, 130, 246, 0.28);
		border-radius: var(--admin-radius-lg);
		background: rgba(239, 246, 255, 0.72);
	}

	.ai-edit-hint {
		margin: 0;
		color: var(--admin-slate-700);
		font-size: var(--admin-font-sm);
		overflow-wrap: anywhere;
	}

	.ai-standard-card {
		padding: 1rem 1.1rem;
		border: 1px solid var(--admin-gray-200);
		border-radius: var(--admin-radius-lg);
		background: var(--admin-white);
		box-shadow: var(--admin-shadow-sm);
		min-width: 0;
		overflow: hidden;
	}

	.ai-standard-card-editing {
		background: linear-gradient(180deg, rgba(239, 246, 255, 0.92) 0%, var(--admin-white) 100%);
		border-color: rgba(59, 130, 246, 0.28);
	}

	.ai-standard-header {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 1rem;
		min-width: 0;
	}

	.ai-standard-title {
		display: flex;
		align-items: flex-start;
		gap: 0.75rem;
		min-width: 0;
	}

	.ai-standard-title h4 {
		margin: 0;
		font-size: 1rem;
		line-height: 1.45;
		color: var(--admin-gray-900);
		overflow-wrap: anywhere;
		word-break: break-word;
	}

	.ai-standard-editor-grid,
	.ai-evidence-edit-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 0.75rem;
	}

	.ai-field {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		min-width: 0;
	}

	.ai-field-label {
		font-size: 0.74rem;
		font-weight: 700;
		letter-spacing: 0.03em;
		text-transform: uppercase;
		color: var(--admin-slate-600);
	}

	.ai-input,
	.ai-textarea {
		width: 100%;
		min-width: 0;
		border: 1px solid var(--admin-gray-300);
		border-radius: var(--admin-radius-md);
		background: var(--admin-white);
		color: var(--admin-gray-900);
		padding: 0.7rem 0.8rem;
		font: inherit;
		line-height: 1.45;
	}

	.ai-input:focus,
	.ai-textarea:focus {
		outline: 2px solid rgba(59, 130, 246, 0.18);
		outline-offset: 0;
		border-color: var(--admin-primary);
	}

	.ai-textarea {
		resize: vertical;
	}

	.ai-standard-editor-actions,
	.ai-evidence-inline-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.6rem;
		align-items: center;
	}

	.ai-rationale {
		margin: 0.9rem 0 0;
		color: var(--admin-slate-700);
		line-height: 1.6;
		overflow-wrap: anywhere;
		word-break: break-word;
	}

	.ai-evidence-list {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr));
		gap: 0.75rem;
		margin-top: 1rem;
		min-width: 0;
	}

	.ai-evidence-item {
		padding: 0.9rem 1rem;
		border-radius: var(--admin-radius-lg);
		background: linear-gradient(180deg, var(--admin-primary-bg-soft) 0%, rgba(255, 255, 255, 0.96) 100%);
		border: 1px solid rgba(59, 130, 246, 0.18);
		min-width: 0;
		overflow: hidden;
	}

	.ai-evidence-item-editing {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.ai-evidence-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.75rem;
		flex-wrap: wrap;
		min-width: 0;
	}

	.ai-evidence-chip-row {
		display: flex;
		align-items: center;
		gap: 0.55rem;
		flex-wrap: wrap;
		min-width: 0;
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

	.ai-evidence-page {
		font-size: 0.82rem;
		font-weight: 700;
		color: var(--admin-slate-700);
	}

	.ai-evidence-page-muted {
		color: var(--admin-gray-500);
	}

	.ai-evidence-open-btn {
		padding: 0.45rem 0.7rem;
		font-size: 0.8rem;
		white-space: nowrap;
		max-width: 100%;
	}

	.ai-evidence-empty {
		padding: 0.95rem 1rem;
		border-radius: var(--admin-radius-lg);
		border: 1px dashed rgba(59, 130, 246, 0.24);
		background: rgba(255, 255, 255, 0.88);
		color: var(--admin-gray-500);
		font-size: var(--admin-font-sm);
	}

	.ai-evidence-item blockquote {
		margin: 0.65rem 0 0;
		padding-left: 0.85rem;
		border-left: 3px solid rgba(59, 130, 246, 0.26);
		color: var(--admin-slate-700);
		line-height: 1.55;
		overflow-wrap: anywhere;
		word-break: break-word;
	}

	@media (max-width: 1200px) {
		.ai-summary-grid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		.ai-layout {
			grid-template-columns: 1fr;
		}
	}

	@media (max-width: 768px) {
		.header-actions {
			justify-content: flex-start;
		}

		.ai-mode-toggle {
			width: 100%;
		}

		.ai-mode-toggle-btn {
			flex: 1 1 0;
			text-align: center;
		}

		.ai-summary-grid {
			grid-template-columns: 1fr;
			padding: 1rem;
		}

		.ai-filter-bar {
			padding: 1rem 1rem 0;
		}

		.ai-layout {
			padding: 1rem;
			gap: 1rem;
		}

		.ai-report-title-row,
		.ai-report-header-row,
		.ai-source-viewer-header,
		.ai-standard-header,
		.ai-edit-toolbar {
			flex-direction: column;
		}

		.ai-report-hero,
		.ai-standard-card {
			padding: 1rem;
		}

		.ai-sidebar-header,
		.ai-detail-header {
			padding: 1rem;
		}

		.ai-standards-shell {
			margin: 0 1rem 1rem;
			padding: 1rem;
		}

		.ai-report-hero {
			margin: 1rem;
			padding: 1rem;
		}

		.ai-report-meta-grid {
			grid-template-columns: 1fr;
		}

		.ai-meta-card-source {
			grid-column: auto;
		}

		.ai-sidebar-actions,
		.ai-source-viewer-actions,
		.header-actions,
		.ai-review-actions,
		.ai-standard-editor-actions,
		.ai-evidence-inline-actions {
			width: 100%;
		}

		.ai-sidebar-actions > button,
		.ai-source-viewer-actions > button,
		.header-actions > button,
		.ai-filter-pill,
		.ai-review-actions > button,
		.ai-standard-editor-actions > button,
		.ai-evidence-inline-actions > button {
			width: 100%;
		}

			.ai-source-viewer-frame {
				min-height: 520px;
			}

		.ai-meta-actions {
			grid-template-columns: 1fr;
		}

		.ai-upload-row {
			padding: 1rem;
		}

		.ai-upload-select-cell {
			flex-wrap: wrap;
		}

		.ai-upload-topline {
			flex-direction: column;
		}

		.ai-upload-meta {
			flex-direction: column;
			align-items: flex-start;
		}

		.ai-upload-matches-pill {
			align-items: flex-start;
		}

		.ai-upload-warning {
			padding: 0 1rem 1rem;
		}

		.ai-standard-editor-grid,
		.ai-evidence-edit-grid {
			grid-template-columns: 1fr;
		}

		.ai-evidence-list {
			grid-template-columns: 1fr;
		}
	}

	@media (max-width: 480px) {
		.ai-summary-card strong {
			font-size: 1.35rem;
		}

		.ai-summary-label {
			letter-spacing: 0.04em;
		}

		.ai-report-title-row h3 {
			font-size: 1.15rem;
		}

		.ai-source-viewer-frame {
			min-height: 420px;
		}

		.ai-evidence-item,
		.ai-standard-card,
		.ai-report-hero {
			padding: 0.9rem;
		}
	}
</style>
