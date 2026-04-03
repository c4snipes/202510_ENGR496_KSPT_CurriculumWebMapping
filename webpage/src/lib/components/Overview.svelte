<!--
  @component Overview — Main viewer-facing data table

  The primary read-only view for KSPT faculty. Displays four tabbed tables:
  - "By Accreditation Standard": CAPTE standards with descriptions and course links
  - "Course Objectives Mappings": Courses with objectives, timelines, and CAPTE standard mappings
  - "Course Directory": Combined course-level hub that merges objective-side and syllabus-side mappings
  - "Course Syllabus Mappings": Approved AI syllabus mappings surfaced as read-only course rows

  Features: pagination, row tone coloring (based on
  threshold compliance), expandable objective/description cells, mobile-responsive
  layout with card vs. table display modes.
-->
<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { swrFetch } from '$lib/Cache';
	import { fetchFromAPI } from '$lib/api';
	import Pagination from './ui/Pagination.svelte';
	import { isMobile } from '$lib/stores/viewport';
	import { Button } from '$lib/components/ui/button';
	import * as Table from '$lib/components/ui/table';

	import {
		classifyCourse,
		classifyStandard,
		resolveThresholds,
		toneToRowClass,
		toArray
	} from '$lib/utils/metricsEngine';
	import { getThresholds } from '$lib/stores/thresholds.svelte';
	import type { AlertTone } from '$lib/utils/metricsEngine';

	import Palette from '@lucide/svelte/icons/palette';
	import StandardCell from '$lib/components/StandardCell.svelte';
	import type {
		CAPTEStandard,
		ClientMapping,
		ClientSyllabusMapping as ClientSyllabyMapping,
		ClientSyllabusObjective as ClientSyllabyObjective,
		Course,
		CourseObjective
	} from '$lib/types';

function isNonNullRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function toRecordArray<T = Record<string, unknown>>(value: unknown): T[] {
	return (Array.isArray(value) ? value : []).filter(isNonNullRecord) as T[];
}

type BasicStandardMatch = { code?: string; description?: string | null };

function normalizeCourseObjectives(
	objectives: Array<CourseObjective | string>
): CourseObjective[] {
	return objectives.filter(
		(objective): objective is CourseObjective =>
			!!objective && typeof objective === 'object'
	);
}

	let { onCapteYearsLoaded }: { onCapteYearsLoaded?: (years: string[]) => void } = $props();

	let activeTab: 'accreditation' | 'course' | 'directory' | 'syllaby' = $state('accreditation');

	let standards: CAPTEStandard[] = $state([]);
	let courses: Course[] = $state([]);
	let objectives: (CourseObjective & { courseId: string })[] = $state([]);
	let clientMappings: ClientMapping[] = $state([]);
	let clientSyllabyMappings: ClientSyllabyMapping[] = $state([]);

	type SyllabyStandardGroup = {
		code: string;
		description: string | null;
		objectives: ClientSyllabyObjective[];
	};

	type CourseDirectorySyllabusSource = {
		id: string;
		title: string;
		semester: string;
		standards: string[];
		objectiveCount: number;
		groupedMappings: SyllabyStandardGroup[];
	};

	type CourseDirectoryEntry = {
		key: string;
		CourseID: string;
		CourseName: string;
		Timeline: string;
		Year: number | null;
		courseObjectives: Array<CourseObjective | string>;
		objectiveStandards: string[];
		approvedSyllabi: CourseDirectorySyllabusSource[];
		syllabusStandards: string[];
		combinedStandards: string[];
	};

	type FetchStatus = { stale?: boolean; error?: string } | null;
	let standardsStatus: FetchStatus = $state(null);
	let coursesStatus: FetchStatus = $state(null);
	let clientMappingsStatus: FetchStatus = $state(null);
	let clientSyllabyMappingsStatus: FetchStatus = $state(null);

	let showRowColoring = $state(false);
	let resolvedThresholds = $derived(
		resolveThresholds(courses, standards, getThresholds())
	);

	// Derive all unique CAPTE accreditation years from standards collection
	let capteYears = $derived(
		[...new Set(standards.map((s) => s?.year).filter(Boolean))] as string[]
	);

	// Default display year (first available)
	let capteYear = $derived(capteYears[0] ?? '—');

	$effect(() => {
		if (capteYears.length > 0) onCapteYearsLoaded?.(capteYears);
	});

	function rowClass(tone: AlertTone): string {
		if (!showRowColoring) return '';
		return toneToRowClass(tone);
	}

	function normalizeProgramYear(value: unknown): number | null {
		const parsed = Number.parseInt(String(value ?? '').trim(), 10);
		return parsed === 1 || parsed === 2 || parsed === 3 ? parsed : null;
	}

	function formatProgramYear(value: unknown): string {
		const normalized = normalizeProgramYear(value);
		return normalized ? `Year ${normalized}` : '—';
	}

	function uniqueSortedCodes(codes: Array<string | null | undefined>): string[] {
		return Array.from(
			new Set(
				codes
					.map((code) => String(code ?? '').trim())
					.filter(Boolean)
			)
		).sort((a, b) =>
			a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
		);
	}

	function getObjectiveDescription(objective: CourseObjective | string | null | undefined): string {
		if (typeof objective === 'string') return objective.trim();
		return String(objective?.Description ?? '').trim();
	}

	function getObjectiveStandardCodes(objective: CourseObjective | string | null | undefined): string[] {
		if (!objective || typeof objective === 'string') return [];
		return uniqueSortedCodes(toArray(objective.CAPTEStandards));
	}

	// Build course→standards mapping from Client_Mappings for richer mapping data
	let clientMappingByCourse = $derived.by(() => {
		const map = new Map<string, ClientMapping>();
		for (const cm of clientMappings) {
			const code = cm.CourseID ?? cm.id;
			map.set(code, cm);
		}
		return map;
	});


	// Set of valid CAPTE standard codes for filtering out junk entries
	let validStandardCodes = $derived(
		new Set(standards.filter((s) => s?.objective_code).map((s) => s.objective_code))
	);

	let standardDescriptionByCode = $derived.by(() => {
		const map = new Map<string, string>();
		for (const standard of standards) {
			if (standard?.objective_code && standard.objective_text) {
				map.set(standard.objective_code, standard.objective_text);
			}
		}
		return map;
	});

	// Get CAPTE standards for a course, preferring Client_Mappings data over embedded Objectives
	function getMappedStandards(course: Course): string[] {
		const code = course.CourseID ?? course.id;
		const cm = code ? clientMappingByCourse.get(code) : undefined;
		const objs = toArray(cm?.Objectives).length ? toArray(cm?.Objectives) : toArray(course.Objectives);
		const all = objs.flatMap((o: any) => toArray(o?.CAPTEStandards));
		// Deduplicate and filter to only valid standard codes
		const seen = new Set<string>();
		return all.filter((s): s is string => {
			if (typeof s !== 'string' || !s || seen.has(s) || !validStandardCodes.has(s)) return false;
			seen.add(s);
			return true;
		});
	}

	// Get objectives for a course, preferring Client_Mappings data
	function getMappedObjectives(course: Course): Array<CourseObjective | string> {
		const code = course.CourseID ?? course.id;
		const cm = code ? clientMappingByCourse.get(code) : undefined;
		const cmObjs = toArray(cm?.Objectives);
		if (cmObjs.length) return cmObjs.filter((objective) => objective != null) as Array<CourseObjective | string>;
		return toArray(course.Objectives).filter((objective) => objective != null) as Array<CourseObjective | string>;
	}

	function getSyllabyMappedStandards(mapping: ClientSyllabyMapping): string[] {
		return getGroupedSyllabyMappings(mapping).map((group) => group.code);
	}

	function getSyllabyObjectives(mapping: ClientSyllabyMapping): ClientSyllabyObjective[] {
		return toArray(mapping.Objectives).filter((objective) => objective != null) as ClientSyllabyObjective[];
	}

	function getSyllabyObjectiveSummary(objective: ClientSyllabyObjective): string {
		return (
			objective.Description?.trim() ||
			objective.matched_standard?.rationale?.trim() ||
			'—'
		);
	}

	function getGroupedSyllabyMappings(mapping: ClientSyllabyMapping): SyllabyStandardGroup[] {
		const groups = new Map<string, SyllabyStandardGroup>();

		for (const objective of getSyllabyObjectives(mapping)) {
			const codes = new Set<string>();

			for (const code of toArray(objective.CAPTEStandards)) {
				if (typeof code === 'string' && code.trim()) {
					codes.add(code.trim());
				}
			}

			const matchedCode = objective.matched_standard?.code?.trim();
			if (matchedCode) {
				codes.add(matchedCode);
			}

			for (const code of codes) {
				const existing = groups.get(code);
				const description =
					objective.matched_standard?.code === code
						? objective.matched_standard.description
						: standardDescriptionByCode.get(code) ?? null;

				if (existing) {
					existing.objectives.push(objective);
					if (!existing.description && description) {
						existing.description = description;
					}
					continue;
				}

				groups.set(code, {
					code,
					description,
					objectives: [objective]
				});
			}
		}

		if (groups.size === 0) {
			const matches = toArray(mapping.matched_standards) as BasicStandardMatch[];
			for (const match of matches) {
				if (!match?.code) continue;
				groups.set(match.code, {
					code: match.code,
					description: match.description ?? standardDescriptionByCode.get(match.code) ?? null,
					objectives: []
				});
			}
		}

		return Array.from(groups.values()).sort((a, b) =>
			a.code.localeCompare(b.code, undefined, { numeric: true, sensitivity: 'base' })
		);
	}

	function getSyllabySemester(mapping: ClientSyllabyMapping): string {
		return String(mapping.Timeline ?? mapping.semester ?? '').trim();
	}

	let expandedDirectoryRows = $state(new Set<number>());
	let expandedDirectoryDetailRows = $state(new Set<number>());

	function toggleDirectoryExpand(directoryIndex: number) {
		const next = new Set(expandedDirectoryRows);
		if (next.has(directoryIndex)) {
			next.delete(directoryIndex);
		} else {
			next.add(directoryIndex);
		}
		expandedDirectoryRows = next;
	}

	function toggleDirectoryDetailRow(directoryIndex: number) {
		const next = new Set(expandedDirectoryDetailRows);
		if (next.has(directoryIndex)) {
			next.delete(directoryIndex);
		} else {
			next.add(directoryIndex);
		}
		expandedDirectoryDetailRows = next;
	}

	function normalizeClientSyllabyMappingsPayload(value: unknown): ClientSyllabyMapping[] {
		const arr = toRecordArray(value);
		return arr.map((mapping) => ({
			...(mapping as any),
			id: String((mapping as any).id ?? ''),
			CourseID: ((mapping as any).CourseID ?? '') as string,
			SectionID: ((mapping as any).SectionID ?? null) as string | null,
			CourseName: ((mapping as any).CourseName ?? (mapping as any).source_course ?? null) as string | null,
			Timeline: ((mapping as any).Timeline ?? (mapping as any).semester ?? null) as string | null,
			semester: ((mapping as any).semester ?? (mapping as any).Timeline ?? null) as string | null,
			Objectives: (mapping as any).Objectives
				? toArray((mapping as any).Objectives).filter((objective) => objective != null)
				: [],
			matched_standards: (mapping as any).matched_standards
				? toArray((mapping as any).matched_standards).filter((match) => match != null)
				: []
		})) as ClientSyllabyMapping[];
	}

	const TTL_MS = 10 * 60 * 1000;
	const SYLLABY_REFRESH_INTERVAL_MS = 15 * 1000;

	let loading = $state(true);
	let refreshing = $state(false);
	let loadingSyllabyMappings = $state(false);
	let error = $state('');
	let openIndex: number | null = $state(null);
	let searchQuery = $state('');
	let selectedSemester: string | null = $state(null);
	let selectedYear: number | null = $state(null);

	// Debounce helper
	let searchDebounceTimer: ReturnType<typeof setTimeout>;
	let debouncedSearchQuery = $state(searchQuery);

	function debounceSearch(value: string, delay = 250) {
		clearTimeout(searchDebounceTimer);
		searchDebounceTimer = setTimeout(() => {
			debouncedSearchQuery = value;
		}, delay);
	}

	onDestroy(() => clearTimeout(searchDebounceTimer));

	// Expansion state
	let expandedRows = $state(new Set<number>());
	let expandedObjectives = $state(new Set<number>());
	let mobileDisplayMode: 'compact' | 'details' = $state<'compact' | 'details'>('compact');
	let expandedDetailRows = $state(new Set<number>());

	function toggleMobileDisplayMode() {
		mobileDisplayMode = mobileDisplayMode === 'compact' ? 'details' : 'compact';
	}


	let currentPage = $state(1);
	let itemsPerPage = $state(25);

	// --- CSV helpers ---
	function escapeCsvCell(value: string): string {
		if (value.includes(',') || value.includes('"') || value.includes('\n')) {
			return `"${value.replace(/"/g, '""')}"`;
		}
		return value;
	}

	function downloadCsv(filename: string, csvContent: string) {
		const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = filename;
		a.click();
		URL.revokeObjectURL(url);
	}

	function downloadStandardsCsv() {
		const headers = ['Code', 'Description'];
		const rows = filteredStandards.map((s) => [
			escapeCsvCell(s.objective_code ?? ''),
			escapeCsvCell((s.objective_text ?? '').replace(/\n/g, ' '))
		]);
		const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
		downloadCsv('capte_standards.csv', csv);
	}

	function downloadCoursesCsv() {
		const headers = ['Course Code', 'Course Name', 'Semester', 'Year', 'CAPTE Standards', 'Objectives'];
		const rows = filteredCourses.map((c) => {
			const capteStandards = getMappedStandards(c).join('; ');
			const objectiveDescs = getMappedObjectives(c)
				.map((o) => typeof o === 'string' ? o : (o.Description ?? ''))
				.filter(Boolean)
				.join('; ');
			return [
				escapeCsvCell(c.CourseID ?? ''),
				escapeCsvCell(c.CourseName ?? ''),
				escapeCsvCell(c.Timeline ?? ''),
				escapeCsvCell(capteYear),
				escapeCsvCell(capteStandards),
				escapeCsvCell(objectiveDescs)
			];
		});
		const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
		downloadCsv('course_mappings.csv', csv);
	}

	function downloadSyllabyMappingsCsv() {
		const headers = [
			'Course Code',
			'Course Name',
			'Semester',
			'Section ID',
			'Source Course',
			'CAPTE Standards',
			'Approved Mappings'
		];
		const rows = filteredSyllabyMappings.map((mapping) => [
			escapeCsvCell(mapping.CourseID ?? ''),
			escapeCsvCell(mapping.CourseName ?? ''),
			escapeCsvCell(getSyllabySemester(mapping)),
			escapeCsvCell(mapping.SectionID ?? ''),
			escapeCsvCell(mapping.source_course ?? ''),
			escapeCsvCell(getSyllabyMappedStandards(mapping).join('; ')),
			escapeCsvCell(
				getSyllabyObjectives(mapping)
					.map((objective) => objective.Description ?? '')
					.filter(Boolean)
					.join('; ')
			)
		]);
		const csv = [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
		downloadCsv('course_syllaby_mappings.csv', csv);
	}

	function downloadCourseDirectoryCsv() {
		const headers = [
			'Course Code',
			'Course Name',
			'Semester',
			'Program Year',
			'Objective Count',
			'Approved Syllabi',
			'Objective Standards',
			'Syllabus Standards',
			'Combined Standards'
		];
		const rows = filteredCourseDirectoryEntries.map((entry) => [
			escapeCsvCell(entry.CourseID),
			escapeCsvCell(entry.CourseName),
			escapeCsvCell(entry.Timeline),
			escapeCsvCell(formatProgramYear(entry.Year)),
			escapeCsvCell(String(entry.courseObjectives.length)),
			escapeCsvCell(String(entry.approvedSyllabi.length)),
			escapeCsvCell(entry.objectiveStandards.join('; ')),
			escapeCsvCell(entry.syllabusStandards.join('; ')),
			escapeCsvCell(entry.combinedStandards.join('; '))
		]);
		const csv = [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
		downloadCsv('course_directory.csv', csv);
	}

	const text = (v: string | number | null | undefined, fallback = '—') =>
		v === null || v === undefined || v === '' ? fallback : v;

	const arrList = (a: string[] | undefined | null, fallback = '—') =>
		Array.isArray(a) && a.length ? a.join(', ') : fallback;

	function preview(s: string, limit = 220) {
		if (!s) return '—';
		return s.length > limit ? s.slice(0, limit) + '...' : s;
	}

	function toggleExpand(globalIndex: number) {
		const next = new Set(expandedRows);
		if (next.has(globalIndex)) {
			next.delete(globalIndex);
		} else {
			next.add(globalIndex);
		}
		expandedRows = next;
	}

	function toggleObjectivesExpand(courseIndex: number) {
		const next = new Set(expandedObjectives);
		if (next.has(courseIndex)) {
			next.delete(courseIndex);
		} else {
			next.add(courseIndex);
		}
		expandedObjectives = next;
	}

	function toggleDetailRow(courseIndex: number) {
		const next = new Set(expandedDetailRows);
		if (next.has(courseIndex)) {
			next.delete(courseIndex);
		} else {
			next.add(courseIndex);
		}
		expandedDetailRows = next;
	}



	function setActiveTab(tab: 'accreditation' | 'course' | 'directory' | 'syllaby') {
		activeTab = tab;
		if (tab === 'course') {
			selectedSemester = null;
			selectedYear = null;
		}
	}

	export function setFilters(filters: { semester?: string | null; year?: number | null }) {
		if (filters.semester !== undefined) {
			selectedSemester = filters.semester;
		}
		if (filters.year !== undefined) {
			selectedYear = filters.year;
		}
		load();
	}

	async function loadSyllabyMappings(forceRefresh = false) {
		if (loadingSyllabyMappings) return;
		loadingSyllabyMappings = true;

		try {
			await swrFetch<ClientSyllabyMapping[]>({
				key: 'client_mappings_syllaby',
				ttlMs: TTL_MS,
				fetcher: () => fetchFromAPI<ClientSyllabyMapping[]>('/client_mappings_syllaby'),
				setData: (v) => {
					clientSyllabyMappings = normalizeClientSyllabyMappingsPayload(v);
				},
				setStatus: (v) =>
					(clientSyllabyMappingsStatus =
						typeof v === 'function'
							? (v(clientSyllabyMappingsStatus as any) as FetchStatus)
							: (v as FetchStatus)),
				forceRefresh
			});
		} finally {
			loadingSyllabyMappings = false;
		}
	}

	async function refreshAll(forceRefresh = false) {
			error = '';
			openIndex = null;
			searchQuery = '';
			currentPage = 1;

			refreshing = forceRefresh;
			loading = !(standards.length || courses.length || objectives.length || clientSyllabyMappings.length);

			try {
				await Promise.all([
					swrFetch<CAPTEStandard[]>({
						key: 'standards',
						ttlMs: TTL_MS,
						fetcher: () => fetchFromAPI<CAPTEStandard[]>('/capte_standards_v2'),
						setData: (v) => {
							// coerce unknown incoming data safely to our expected shape
							standards = toRecordArray<CAPTEStandard>(v);
						},
						setStatus: (v) =>
							// swrFetch may pass a Status or a function updater; coerce to any to satisfy types
							(standardsStatus = typeof v === 'function' ? (v(standardsStatus as any) as FetchStatus) : (v as FetchStatus)),
						forceRefresh
					}),
					swrFetch<Course[]>({
						key: 'courses',
						ttlMs: TTL_MS,
						fetcher: () => fetchFromAPI<Course[]>('/courses'),
						setData: (v) => {
							// Treat incoming v as unknown first to avoid incorrect direct casting
							const arr = toRecordArray(v);
							courses = arr.map((c) => ({
								...(c as any),
								CourseID: ((c as any).CourseID ?? (c as any).code ?? (c as any).course_code) as string,
								CourseName: ((c as any).CourseName ?? (c as any).name ?? (c as any).course_name) as string,
								Timeline: ((c as any).Timeline ?? (c as any).semester) as string,
								year: ((c as any).year ?? (c as any).Year ?? 0) as number,
								Objectives: (c as any).Objectives
									? toArray((c as any).Objectives).filter((objective) => objective != null)
									: toArray((c as any).objectives).filter((objective) => objective != null)
							})) as Course[];
							objectives = arr.flatMap((c) => {
								const objs = (c as any).Objectives
									? toArray((c as any).Objectives).filter((objective) => isNonNullRecord(objective))
									: [];
								return objs.map((o) => ({ ...(o as unknown as CourseObjective), courseId: ((c as any).CourseID ?? (c as any).id) as string }));
							});
						},
						setStatus: (v) => (coursesStatus = typeof v === 'function' ? (v(coursesStatus as any) as FetchStatus) : (v as FetchStatus)),
						forceRefresh
					}),
					swrFetch<ClientMapping[]>({
						key: 'client_mappings',
						ttlMs: TTL_MS,
						fetcher: () => fetchFromAPI<ClientMapping[]>('/client_mappings'),
						setData: (v) => {
							const arr = toRecordArray(v);
							clientMappings = arr.map((cm) => ({
								...(cm as any),
								id: (cm as any).id as string,
								Objectives: (cm as any).Objectives
									? toArray((cm as any).Objectives).filter((objective) => objective != null)
									: []
							})) as ClientMapping[];
						},
						setStatus: (v) => (clientMappingsStatus = typeof v === 'function' ? (v(clientMappingsStatus as any) as FetchStatus) : (v as FetchStatus)),
						forceRefresh
					}),
					loadSyllabyMappings(forceRefresh)
				]);
			} catch (e: unknown) {
				error = e instanceof Error ? e.message : 'Failed to fetch';
			} finally {
				loading = false;
				refreshing = false;
			}
		}

	async function load() {
		await refreshAll();
	}

	onMount(() => {
		load();
	});

	let filteredStandards = $derived(standards.filter((s) => {
		if (!s?.objective_code) return false;
		const code = s.objective_code.toLowerCase();
		const q = debouncedSearchQuery.toLowerCase();
		if (!q) return true;
		const desc = (s.objective_text ?? '').toLowerCase();
		return code.includes(q) || desc.includes(q);
	}));

	let filteredCourses = $derived(courses.filter((c) => {
		const q = debouncedSearchQuery.toLowerCase();
		let match = true;
		if (q) {
			const code = (c.CourseID ?? '').toLowerCase();
			const name = (c.CourseName ?? '').toLowerCase();
			match = code.includes(q) || name.includes(q);
		}
		if (selectedSemester && c.Timeline !== selectedSemester) match = false;
		if (selectedYear !== null && c.year !== selectedYear) match = false;
		return match;
	}));

	let filteredSyllabyMappings = $derived(clientSyllabyMappings.filter((mapping) => {
		const q = debouncedSearchQuery.toLowerCase();
		const code = (mapping.CourseID ?? '').toLowerCase();
		const name = (mapping.CourseName ?? '').toLowerCase();
		const semester = getSyllabySemester(mapping).toLowerCase();
		const section = (mapping.SectionID ?? '').toLowerCase();
		const sourceCourse = (mapping.source_course ?? '').toLowerCase();
		const standards = getSyllabyMappedStandards(mapping).join(' ').toLowerCase();
		const objectiveDescriptions = getSyllabyObjectives(mapping)
			.map((objective) => objective.Description ?? '')
			.join(' ')
			.toLowerCase();

		const matchesSearch =
			!q ||
			code.includes(q) ||
			name.includes(q) ||
			semester.includes(q) ||
			section.includes(q) ||
			sourceCourse.includes(q) ||
			standards.includes(q) ||
			objectiveDescriptions.includes(q);

		if (!matchesSearch) return false;
		if (selectedSemester && getSyllabySemester(mapping) !== selectedSemester) return false;
		return true;
	}));

	let courseDirectoryEntries = $derived.by(() => {
		const entryMap = new Map<string, CourseDirectoryEntry>();

		function ensureEntry(key: string): CourseDirectoryEntry {
			if (!entryMap.has(key)) {
				entryMap.set(key, {
					key,
					CourseID: key,
					CourseName: '',
					Timeline: '',
					Year: null,
					courseObjectives: [],
					objectiveStandards: [],
					approvedSyllabi: [],
					syllabusStandards: [],
					combinedStandards: []
				});
			}
			return entryMap.get(key)!;
		}

		for (const course of courses) {
			const courseCode = String(course?.CourseID ?? course?.id ?? '').trim();
			if (!courseCode) continue;

			const entry = ensureEntry(courseCode);
			entry.CourseID = entry.CourseID || courseCode;
			entry.CourseName = entry.CourseName || String(course?.CourseName ?? '').trim();
			entry.Timeline = entry.Timeline || String(course?.Timeline ?? '').trim();
			entry.Year = entry.Year ?? normalizeProgramYear(course?.Year ?? course?.year);
			entry.courseObjectives = getMappedObjectives(course);
		}

		for (const mapping of clientMappings) {
			const courseCode = String(mapping?.CourseID ?? mapping?.id ?? '').trim();
			if (!courseCode) continue;

			const entry = ensureEntry(courseCode);
			const mappedObjectives = toArray(mapping?.Objectives).filter(
				(objective) => getObjectiveDescription(objective as CourseObjective).length > 0
			) as CourseObjective[];

			entry.CourseID = entry.CourseID || courseCode;
			entry.CourseName = entry.CourseName || String(mapping?.CourseName ?? '').trim();
			entry.Year = entry.Year ?? normalizeProgramYear(mapping?.Year ?? mapping?.year);
			if (mappedObjectives.length > 0) {
				entry.courseObjectives = mappedObjectives;
			}
		}

		for (const mapping of clientSyllabyMappings) {
			const reviewStatus = String(mapping?.review_status ?? 'approved').trim().toLowerCase();
			if (reviewStatus && reviewStatus !== 'approved') continue;

			const courseCode = String(
				mapping?.CourseID ??
				mapping?.SectionID ??
				mapping?.CourseName ??
				mapping?.id ??
				''
			).trim();
			if (!courseCode) continue;

			const entry = ensureEntry(courseCode);
			const semester = getSyllabySemester(mapping);

			entry.CourseID = entry.CourseID || courseCode;
			entry.CourseName =
				entry.CourseName ||
				String(mapping?.CourseName ?? mapping?.source_course ?? '').trim();
			entry.Timeline = entry.Timeline || semester;
			entry.Year = entry.Year ?? normalizeProgramYear(mapping?.Year ?? mapping?.year);
			entry.approvedSyllabi.push({
				id: String(mapping?.id ?? ''),
				title: String(mapping?.source_course ?? mapping?.CourseName ?? mapping?.id ?? '').trim() || 'Approved syllabus',
				semester,
				standards: getSyllabyMappedStandards(mapping),
				objectiveCount: getSyllabyObjectives(mapping).length,
				groupedMappings: getGroupedSyllabyMappings(mapping)
			});
		}

		return Array.from(entryMap.values())
			.map((entry) => {
				const objectiveStandards = uniqueSortedCodes(
					entry.courseObjectives.flatMap((objective) => getObjectiveStandardCodes(objective))
				);
				const syllabusStandards = uniqueSortedCodes(
					entry.approvedSyllabi.flatMap((syllabus) => syllabus.standards)
				);

				return {
					...entry,
					objectiveStandards,
					syllabusStandards,
					combinedStandards: uniqueSortedCodes([
						...objectiveStandards,
						...syllabusStandards
					])
				};
			})
			.sort((a, b) =>
				String(a.CourseID || a.CourseName).localeCompare(
					String(b.CourseID || b.CourseName),
					undefined,
					{ numeric: true, sensitivity: 'base' }
				)
			);
	});

	let filteredCourseDirectoryEntries = $derived(courseDirectoryEntries.filter((entry) => {
		const q = debouncedSearchQuery.toLowerCase();
		const matchesSearch =
			!q ||
			[
				entry.CourseID,
				entry.CourseName,
				entry.Timeline,
				formatProgramYear(entry.Year),
				...entry.combinedStandards,
				...entry.approvedSyllabi.map((syllabus) => syllabus.title),
				...entry.courseObjectives.map((objective) => getObjectiveDescription(objective))
			]
				.filter(Boolean)
				.join(' ')
				.toLowerCase()
				.includes(q);

		if (!matchesSearch) return false;
		if (selectedSemester && entry.Timeline !== selectedSemester) return false;
		if (selectedYear !== null && entry.Year !== selectedYear) return false;
		return true;
	}));

	let paginatedStandards = $derived(filteredStandards.slice(
		(currentPage - 1) * itemsPerPage,
		currentPage * itemsPerPage
	));

	let paginatedCourses = $derived(filteredCourses.slice(
		(currentPage - 1) * itemsPerPage,
		currentPage * itemsPerPage
	));

	let paginatedSyllabyMappings = $derived(filteredSyllabyMappings.slice(
		(currentPage - 1) * itemsPerPage,
		currentPage * itemsPerPage
	));

	let paginatedCourseDirectoryEntries = $derived(filteredCourseDirectoryEntries.slice(
		(currentPage - 1) * itemsPerPage,
		currentPage * itemsPerPage
	));

	$effect(() => {
		activeTab;
		currentPage = 1;
	});

	$effect(() => {
		debouncedSearchQuery;
		currentPage = 1;
	});

	$effect(() => {
		if (typeof window === 'undefined' || activeTab !== 'syllaby') return;

		void loadSyllabyMappings(true);

		const intervalId = window.setInterval(() => {
			void loadSyllabyMappings(true);
		}, SYLLABY_REFRESH_INTERVAL_MS);

		return () => {
			window.clearInterval(intervalId);
		};
	});
</script>

<section class="mx-auto max-w-7xl space-y-6 px-4 py-8">
	<div class="flex items-center justify-between">
		<h1 class="text-3xl font-bold text-gray-800">Overview</h1>
		<Button class="bg-[#a51d36] hover:bg-[#8a1829]" onclick={() => refreshAll(true)} disabled={refreshing}>
			{#if refreshing}
				<svg class="animate-spin" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
				Refreshing...
			{:else}
				Refresh All
			{/if}
		</Button>
	</div>

	{#if error}
		<div class="rounded border border-red-400 bg-red-100 px-4 py-3 text-red-700">
			{error}
		</div>
	{/if}

	<div class="flex gap-4 border-b border-gray-200">
		<button
			type="button"
			class="px-4 py-2 font-semibold transition-colors duration-200"
			class:text-[#a51d36]={activeTab === 'accreditation'}
			class:border-b-2={activeTab === 'accreditation'}
			class:border-[#a51d36]={activeTab === 'accreditation'}
			class:text-gray-600={activeTab !== 'accreditation'}
			onclick={() => setActiveTab('accreditation')}
		>
			Accreditation Standards
		</button>
		<button
			type="button"
			class="px-4 py-2 font-semibold transition-colors duration-200"
			class:text-[#a51d36]={activeTab === 'course'}
			class:border-b-2={activeTab === 'course'}
			class:border-[#a51d36]={activeTab === 'course'}
			class:text-gray-600={activeTab !== 'course'}
			onclick={() => setActiveTab('course')}
		>
			Course Objectives Mappings
		</button>
		<button
			type="button"
			class="px-4 py-2 font-semibold transition-colors duration-200"
			class:text-[#a51d36]={activeTab === 'directory'}
			class:border-b-2={activeTab === 'directory'}
			class:border-[#a51d36]={activeTab === 'directory'}
			class:text-gray-600={activeTab !== 'directory'}
			onclick={() => setActiveTab('directory')}
		>
			Course Directory
		</button>
		<button
			type="button"
			class="px-4 py-2 font-semibold transition-colors duration-200"
			class:text-[#a51d36]={activeTab === 'syllaby'}
			class:border-b-2={activeTab === 'syllaby'}
			class:border-[#a51d36]={activeTab === 'syllaby'}
			class:text-gray-600={activeTab !== 'syllaby'}
			onclick={() => setActiveTab('syllaby')}
		>
			Course Syllaby Mappings
		</button>
	</div>

	<div class="flex items-center gap-3 flex-wrap">
		<input
			type="text"
			placeholder="Search..."
			bind:value={searchQuery}
			oninput={(e) => debounceSearch(e.currentTarget.value)}
			class="min-w-0 flex-1 rounded border border-gray-300 px-4 py-2 focus:ring-2 focus:ring-[#a51d36] focus:outline-none"
		/>
		{#if searchQuery}
			<Button variant="outline" size="sm" onclick={() => { searchQuery = ''; debouncedSearchQuery = ''; }}>
				Clear
			</Button>
		{/if}
		{#if $isMobile && (activeTab === 'course' || activeTab === 'directory' || activeTab === 'syllaby')}
			<Button size="sm" class="bg-[#a51d36] hover:bg-[#8a1829] text-xs" onclick={toggleMobileDisplayMode}>
				{mobileDisplayMode === 'compact' ? 'Details' : 'Compact'}
			</Button>
		{/if}
		<Button
			variant="outline"
			onclick={() =>
				activeTab === 'accreditation'
					? downloadStandardsCsv()
					: activeTab === 'course'
						? downloadCoursesCsv()
						: activeTab === 'directory'
							? downloadCourseDirectoryCsv()
						: downloadSyllabyMappingsCsv()}
			title={
				activeTab === 'accreditation'
					? 'Download CAPTE standards as CSV'
					: activeTab === 'course'
						? 'Download course objectives mappings as CSV'
						: activeTab === 'directory'
							? 'Download course directory as CSV'
						: 'Download course syllaby mappings as CSV'
			}
		>
			<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
			Download CSV
		</Button>
		<Button
			variant={showRowColoring ? 'default' : 'outline'}
			size="sm"
			onclick={() => (showRowColoring = !showRowColoring)}
		>
			<Palette class="h-4 w-4" />
			{showRowColoring ? 'Hide Colors' : 'Show Colors'}
		</Button>
	</div>

	{#if loading}
		<div class="py-8 text-center">
			<p class="text-gray-500">Loading...</p>
		</div>
	{:else if activeTab === 'accreditation'}
		<div class="rounded-lg bg-white shadow">
			<Table.Root class="w-full">
				<Table.Header class="bg-[#a51d36] text-white [&_th]:text-white">
					<Table.Row class="hover:bg-[#a51d36]/90 border-none">
						<Table.Head class="w-32 p-3">Code</Table.Head>
						<Table.Head class="p-3">Description</Table.Head>
					</Table.Row>
				</Table.Header>
				<Table.Body>
					{#each paginatedStandards as s, i}
						{@const globalIndex = (currentPage - 1) * itemsPerPage + i}
						{@const isExpanded = expandedRows.has(globalIndex)}
						{@const fullText = s.objective_text ?? ''}
						{@const stdTone = classifyStandard(s, courses, resolvedThresholds, clientMappingByCourse)}
						<Table.Row class="align-top {rowClass(stdTone)}">
							<Table.Cell class="p-3 font-semibold text-[#a51d36]">
								{text(s.objective_code)}
							</Table.Cell>

							<Table.Cell class="p-3 text-base leading-relaxed text-gray-900 whitespace-normal">
								<StandardCell
									text={fullText}
									{isExpanded}
									onToggle={() => toggleExpand(globalIndex)}
								/>
							</Table.Cell>
						</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>

			{#if filteredStandards.length === 0}
				<p class="py-8 text-center text-gray-400">No matching standards</p>
			{/if}
		</div>

		{#if filteredStandards.length > 0}
			<Pagination
				totalItems={filteredStandards.length}
				currentPage={currentPage}
				itemsPerPage={itemsPerPage}
				onPageChange={(page) => currentPage = page}
				onItemsPerPageChange={(size) => { itemsPerPage = size; currentPage = 1; }}
			/>
		{/if}
	{:else if activeTab === 'course'}
		<div class="overflow-x-auto rounded-lg bg-white shadow">
			<table class="w-full table-auto border-collapse">
				<thead class="bg-[#a51d36] text-white">
					<tr>
						{#if $isMobile && mobileDisplayMode === 'details'}
							<th class="w-20 p-2 text-left text-xs">Code</th>
							<th class="p-2 text-left text-xs">Name</th>
							<th class="w-24 p-2 text-left text-xs">Objectives</th>
						{:else}
							<th class="whitespace-nowrap p-1.5 text-left text-[10px] md:p-3 md:text-sm">Code</th>
							<th class="p-1.5 text-left text-[10px] md:p-3 md:text-sm">Course Name</th>
							<th class="whitespace-nowrap p-1.5 text-left text-[10px] md:p-3 md:text-sm">Semester</th>
							<th class="whitespace-nowrap p-1.5 text-left text-[10px] md:p-3 md:text-sm">Year Offered</th>
							<th class="p-1.5 text-left text-[10px] md:p-3 md:text-sm">Mapped CAPTE Standards</th>
							<th class="min-w-[200px] p-1.5 text-right text-[10px] md:p-3 md:text-sm">Objectives</th>
						{/if}
					</tr>
				</thead>
				<tbody>
					{#each paginatedCourses as c, i}
						{@const courseIndex = (currentPage - 1) * itemsPerPage + i}
						{@const courseTone = classifyCourse(c, resolvedThresholds, standards.length, validStandardCodes, clientMappingByCourse)}
						{#if $isMobile && mobileDisplayMode === 'details'}
							<tr
								class="cursor-pointer border-b align-top hover:bg-gray-50 {rowClass(courseTone)}"
								onclick={(e) => {
									if ((e.target as HTMLElement).closest('a, button, input, select')) return;
									toggleDetailRow(courseIndex);
								}}
							>
								<td class="p-2 text-xs font-semibold text-[#a51d36]">
									{text(c.CourseID)}
									<span class="ml-1 text-gray-400"
										>{expandedDetailRows.has(courseIndex) ? '▲' : '▼'}</span
									>
								</td>
								<td class="p-2 text-xs">{text(c.CourseName)}</td>
								<td class="p-2 text-xs text-gray-600">
									{#if getMappedObjectives(c).length}
										{getMappedObjectives(c).length} obj
									{:else}
										—
									{/if}
								</td>
							</tr>
							{#if expandedDetailRows.has(courseIndex)}
								<tr class="border-b bg-gray-50">
									<td colspan="3" class="p-3">
										<div class="space-y-2 text-xs">
											<div>
												<span class="font-semibold text-gray-600">Semester:</span>
												<span class="ml-1">{text(c.Timeline)}</span>
											</div>
											<div>
												<span class="font-semibold text-gray-600">Year Offered:</span>
												<span class="ml-1">{formatProgramYear(c.Year ?? c.year)}</span>
											</div>
											<div>
												<span class="font-semibold text-gray-600">Standards:</span>
												<span class="ml-1">
													{#if getMappedStandards(c).length}
														{#each getMappedStandards(c) as std, idx}
															<button
																class="text-[#a51d36] hover:underline hover:text-[#8a1829] font-medium"
																onclick={(e) => {
																	e.stopPropagation();
																	setActiveTab('accreditation');
																	searchQuery = std;
																	debouncedSearchQuery = std;
																}}
																type="button"
															>
																{std}
															</button>{#if idx < getMappedStandards(c).length - 1}, {/if}
														{/each}
													{:else}
														—
													{/if}
												</span>
											</div>
											<div>
												<span class="font-semibold text-gray-600">Objectives:</span>
												{#if getMappedObjectives(c).length}
													<ol class="mt-1 list-decimal space-y-1 pl-4">
														{#each getMappedObjectives(c) as obj}
															<li class="text-gray-700">
																{typeof obj === 'string'
																	? obj
																	: (obj?.Description ?? '—')}
															</li>
														{/each}
													</ol>
												{:else}
													<span class="ml-1">—</span>
												{/if}
											</div>
										</div>
									</td>
								</tr>
							{/if}
						{:else}
							<tr
								class="cursor-pointer border-b align-top hover:bg-gray-50 {rowClass(courseTone)}"
								onclick={(e) => {
									if ((e.target as HTMLElement).closest('a, button, input, select')) return;
									toggleObjectivesExpand(courseIndex);
								}}
							>
								<td class="whitespace-nowrap p-1.5 text-[10px] font-semibold text-[#a51d36] md:p-3 md:text-sm">
									{text(c.CourseID)}
								</td>
								<td class="p-1.5 text-[10px] md:p-3 md:text-sm">{text(c.CourseName)}</td>
								<td class="whitespace-nowrap p-1.5 text-[10px] md:p-3 md:text-sm">{text(c.Timeline)}</td>
								<td class="whitespace-nowrap p-1.5 text-[10px] md:p-3 md:text-sm">{formatProgramYear(c.Year ?? c.year)}</td>
								<td class="p-1.5 text-[10px] md:p-3 md:text-sm">
									{#if getMappedStandards(c).length}
										{#each getMappedStandards(c) as std, idx}
											<button
												class="text-[#a51d36] hover:underline hover:text-[#8a1829] font-medium"
												onclick={(e) => {
													e.stopPropagation();
													setActiveTab('accreditation');
													searchQuery = std;
													debouncedSearchQuery = std;
												}}
												type="button"
											>
												{std}
											</button>{#if idx < getMappedStandards(c).length - 1}, {/if}
										{/each}
									{:else}
										—
									{/if}
								</td>
								<td class="p-1.5 text-[10px] text-gray-800 md:p-3 md:text-sm text-right">
									{#if getMappedObjectives(c).length}
										<span class="inline-flex items-center justify-end gap-1">
											{getMappedObjectives(c).length} objective{getMappedObjectives(c).length !== 1 ? 's' : ''}
											<span class="text-gray-400 text-xs">{expandedObjectives.has(courseIndex) ? '▲' : '▼'}</span>
										</span>
									{:else}
										—
									{/if}
								</td>
							</tr>
							{#if expandedObjectives.has(courseIndex)}
								<tr class="border-b bg-gray-50">
									<td colspan="6" class="p-3">
										<ol class="list-decimal space-y-1.5 pl-5 text-sm text-gray-700">
											{#each getMappedObjectives(c) as obj}
												<li class="pl-1">{typeof obj === 'string' ? obj : (obj?.Description ?? '—')}</li>
											{/each}
										</ol>
									</td>
								</tr>
							{/if}
						{/if}
					{/each}
				</tbody>
			</table>

			{#if filteredCourses.length === 0}
				<p class="py-8 text-center text-gray-400">No courses found</p>
			{/if}
		</div>

		{#if filteredCourses.length > 0}
			<Pagination
				totalItems={filteredCourses.length}
				currentPage={currentPage}
				itemsPerPage={itemsPerPage}
				onPageChange={(page) => currentPage = page}
				onItemsPerPageChange={(size) => { itemsPerPage = size; currentPage = 1; }}
			/>
		{/if}
	{:else if activeTab === 'directory'}
		<div class="overflow-x-auto rounded-lg bg-white shadow">
			<table class="w-full table-auto border-collapse">
				<thead class="bg-[#a51d36] text-white">
					<tr>
						{#if $isMobile && mobileDisplayMode === 'details'}
							<th class="w-20 p-2 text-left text-xs">Code</th>
							<th class="p-2 text-left text-xs">Name</th>
							<th class="w-24 p-2 text-left text-xs">Mapped</th>
						{:else}
							<th class="whitespace-nowrap p-1.5 text-left text-[10px] md:p-3 md:text-sm">Code</th>
							<th class="p-1.5 text-left text-[10px] md:p-3 md:text-sm">Course Name</th>
							<th class="whitespace-nowrap p-1.5 text-left text-[10px] md:p-3 md:text-sm">Semester</th>
							<th class="whitespace-nowrap p-1.5 text-left text-[10px] md:p-3 md:text-sm">Program Year</th>
							<th class="whitespace-nowrap p-1.5 text-left text-[10px] md:p-3 md:text-sm">Objective Mapping</th>
							<th class="whitespace-nowrap p-1.5 text-left text-[10px] md:p-3 md:text-sm">Approved Syllabi</th>
							<th class="p-1.5 text-left text-[10px] md:p-3 md:text-sm">Combined CAPTE Standards</th>
						{/if}
					</tr>
				</thead>
				<tbody>
					{#each paginatedCourseDirectoryEntries as entry, i}
						{@const directoryIndex = (currentPage - 1) * itemsPerPage + i}
						{@const mappingTone = classifyCourse(
							{
								id: entry.CourseID,
								CourseID: entry.CourseID,
								CourseName: entry.CourseName,
								Timeline: entry.Timeline,
								year: entry.Year ?? 0,
								Objectives: normalizeCourseObjectives(entry.courseObjectives)
							},
							resolvedThresholds,
							standards.length,
							validStandardCodes
						)}
						{#if $isMobile && mobileDisplayMode === 'details'}
							<tr
								class="cursor-pointer border-b align-top hover:bg-gray-50 {rowClass(mappingTone)}"
								onclick={(e) => {
									if ((e.target as HTMLElement).closest('a, button, input, select')) return;
									toggleDirectoryDetailRow(directoryIndex);
								}}
							>
								<td class="p-2 text-xs font-semibold text-[#a51d36]">
									{text(entry.CourseID)}
									<span class="ml-1 text-gray-400">{expandedDirectoryDetailRows.has(directoryIndex) ? '▲' : '▼'}</span>
								</td>
								<td class="p-2 text-xs">{text(entry.CourseName)}</td>
								<td class="p-2 text-xs text-gray-600">
									{entry.combinedStandards.length}
								</td>
							</tr>
							{#if expandedDirectoryDetailRows.has(directoryIndex)}
								<tr class="border-b bg-gray-50">
									<td colspan="3" class="p-3">
										<div class="space-y-3 text-xs">
											<div><span class="font-semibold text-gray-600">Semester:</span> <span class="ml-1">{text(entry.Timeline)}</span></div>
											<div><span class="font-semibold text-gray-600">Program Year:</span> <span class="ml-1">{formatProgramYear(entry.Year)}</span></div>
											<div><span class="font-semibold text-gray-600">Objective mapping:</span> <span class="ml-1">{entry.courseObjectives.length} objective(s)</span></div>
											<div><span class="font-semibold text-gray-600">Approved syllabi:</span> <span class="ml-1">{entry.approvedSyllabi.length}</span></div>
											<div>
												<span class="font-semibold text-gray-600">Combined standards:</span>
												<span class="ml-1">
													{#if entry.combinedStandards.length}
														{#each entry.combinedStandards as std, idx}
															<button
																class="text-[#a51d36] hover:underline hover:text-[#8a1829] font-medium"
																onclick={(e) => {
																	e.stopPropagation();
																	setActiveTab('accreditation');
																	searchQuery = std;
																	debouncedSearchQuery = std;
																}}
																type="button"
															>
																{std}
															</button>{#if idx < entry.combinedStandards.length - 1}, {/if}
														{/each}
													{:else}
														—
													{/if}
												</span>
											</div>
											<div class="space-y-3">
												<div>
													<div class="font-semibold text-gray-600">Objective-side details</div>
													{#if entry.courseObjectives.length}
														<ol class="mt-1 list-decimal space-y-1 pl-4 text-gray-700">
															{#each entry.courseObjectives as objective}
																<li>{getObjectiveDescription(objective) || '—'}</li>
															{/each}
														</ol>
													{:else}
														<p class="mt-1 text-gray-500">No objective mapping saved yet.</p>
													{/if}
												</div>
												<div>
													<div class="font-semibold text-gray-600">Approved syllabus sources</div>
													{#if entry.approvedSyllabi.length}
														<div class="mt-1 space-y-2">
															{#each entry.approvedSyllabi as syllabus}
																<div class="rounded border border-gray-200 bg-white p-3">
																	<div class="flex flex-wrap items-start justify-between gap-2">
																		<strong>{syllabus.title}</strong>
																		<span class="text-gray-500">{text(syllabus.semester)}</span>
																	</div>
																	<div class="mt-2 flex flex-wrap gap-2">
																		{#each syllabus.standards as standardCode}
																			<span class="rounded-full border border-[#a51d36]/30 px-2 py-0.5 text-[11px] font-semibold text-[#a51d36]">
																				{standardCode}
																			</span>
																		{/each}
																	</div>
																</div>
															{/each}
														</div>
													{:else}
														<p class="mt-1 text-gray-500">No approved syllabus mapping saved yet.</p>
													{/if}
												</div>
											</div>
										</div>
									</td>
								</tr>
							{/if}
						{:else}
							<tr
								class="cursor-pointer border-b align-top hover:bg-gray-50 {rowClass(mappingTone)}"
								onclick={(e) => {
									if ((e.target as HTMLElement).closest('a, button, input, select')) return;
									toggleDirectoryExpand(directoryIndex);
								}}
							>
								<td class="whitespace-nowrap p-1.5 text-[10px] font-semibold text-[#a51d36] md:p-3 md:text-sm">
									{text(entry.CourseID)}
								</td>
								<td class="p-1.5 text-[10px] md:p-3 md:text-sm">{text(entry.CourseName)}</td>
								<td class="whitespace-nowrap p-1.5 text-[10px] md:p-3 md:text-sm">{text(entry.Timeline)}</td>
								<td class="whitespace-nowrap p-1.5 text-[10px] md:p-3 md:text-sm">{formatProgramYear(entry.Year)}</td>
								<td class="whitespace-nowrap p-1.5 text-[10px] md:p-3 md:text-sm">{entry.courseObjectives.length}</td>
								<td class="whitespace-nowrap p-1.5 text-[10px] md:p-3 md:text-sm">{entry.approvedSyllabi.length}</td>
								<td class="p-1.5 text-[10px] md:p-3 md:text-sm">
									{#if entry.combinedStandards.length}
										{#each entry.combinedStandards as std, idx}
											<button
												class="text-[#a51d36] hover:underline hover:text-[#8a1829] font-medium"
												onclick={(e) => {
													e.stopPropagation();
													setActiveTab('accreditation');
													searchQuery = std;
													debouncedSearchQuery = std;
												}}
												type="button"
											>
												{std}
											</button>{#if idx < entry.combinedStandards.length - 1}, {/if}
										{/each}
									{:else}
										—
									{/if}
								</td>
							</tr>
							{#if expandedDirectoryRows.has(directoryIndex)}
								<tr class="border-b bg-gray-50">
									<td colspan="7" class="space-y-4 p-3">
										<div class="grid gap-4 lg:grid-cols-2">
											<div class="rounded border border-gray-200 bg-white p-4">
												<div class="mb-3 flex items-center justify-between gap-2">
													<div>
														<div class="text-sm font-semibold text-gray-900">Course Objective Mapping</div>
														<div class="text-xs text-gray-500">Current objective-side view for this course.</div>
													</div>
													<span class="rounded-full border border-gray-300 px-3 py-1 text-xs font-semibold text-gray-600">
														{entry.courseObjectives.length} objective(s)
													</span>
												</div>
												{#if entry.courseObjectives.length}
													<div class="space-y-3">
														{#each entry.courseObjectives as objective, objectiveIndex}
															<div class="rounded border border-gray-200 p-3">
																<div class="text-sm font-semibold text-gray-900">Objective {objectiveIndex + 1}</div>
																<p class="mt-2 text-sm text-gray-700">{getObjectiveDescription(objective) || '—'}</p>
																<div class="mt-3 flex flex-wrap gap-2">
																	{#if getObjectiveStandardCodes(objective).length}
																		{#each getObjectiveStandardCodes(objective) as standardCode}
																			<span class="rounded-full border border-[#2563eb]/20 px-2 py-0.5 text-xs font-semibold text-[#2563eb]">
																				{standardCode}
																			</span>
																		{/each}
																	{:else}
																		<span class="text-xs text-gray-500">No CAPTE standards linked yet</span>
																	{/if}
																</div>
															</div>
														{/each}
													</div>
												{:else}
													<p class="text-sm text-gray-500">No course objectives are saved for this course yet.</p>
												{/if}
											</div>
											<div class="rounded border border-gray-200 bg-white p-4">
												<div class="mb-3 flex items-center justify-between gap-2">
													<div>
														<div class="text-sm font-semibold text-gray-900">Approved Syllabus Mapping</div>
														<div class="text-xs text-gray-500">Approved syllabus-side source(s) for this course.</div>
													</div>
													<span class="rounded-full border border-gray-300 px-3 py-1 text-xs font-semibold text-gray-600">
														{entry.approvedSyllabi.length} syllabus source(s)
													</span>
												</div>
												{#if entry.approvedSyllabi.length}
													<div class="space-y-3">
														{#each entry.approvedSyllabi as syllabus}
															<div class="rounded border border-gray-200 p-3">
																<div class="flex flex-wrap items-start justify-between gap-2">
																	<strong class="text-sm text-gray-900">{syllabus.title}</strong>
																	<span class="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-700">
																		{text(syllabus.semester)}
																	</span>
																</div>
																<p class="mt-2 text-sm text-gray-600">
																	{syllabus.objectiveCount} matched syllabus objective(s)
																</p>
																<div class="mt-3 flex flex-wrap gap-2">
																	{#if syllabus.standards.length}
																		{#each syllabus.standards as standardCode}
																			<span class="rounded-full border border-[#a51d36]/25 px-2 py-0.5 text-xs font-semibold text-[#a51d36]">
																				{standardCode}
																			</span>
																		{/each}
																	{:else}
																		<span class="text-xs text-gray-500">No syllabus-side CAPTE standards saved yet</span>
																	{/if}
																</div>
																{#if syllabus.groupedMappings.length}
																	<div class="mt-4 space-y-3">
																		{#each syllabus.groupedMappings as group}
																			<div class="rounded border border-gray-100 bg-gray-50 p-3">
																				<div class="flex flex-wrap items-start gap-2 text-sm">
																					<button
																						class="font-semibold text-[#a51d36] hover:underline hover:text-[#8a1829]"
																						onclick={(e) => {
																							e.stopPropagation();
																							setActiveTab('accreditation');
																							searchQuery = group.code;
																							debouncedSearchQuery = group.code;
																						}}
																						type="button"
																					>
																						{group.code}
																					</button>
																					{#if group.description}
																						<span class="text-gray-600">{group.description}</span>
																					{/if}
																				</div>
																				{#if group.objectives.length}
																					<ol class="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-gray-700">
																						{#each group.objectives as objective}
																							<li class="pl-1">{getSyllabyObjectiveSummary(objective)}</li>
																						{/each}
																					</ol>
																				{/if}
																			</div>
																		{/each}
																	</div>
																{/if}
															</div>
														{/each}
													</div>
												{:else}
													<p class="text-sm text-gray-500">No approved syllabus mapping has been saved for this course yet.</p>
												{/if}
											</div>
										</div>
									</td>
								</tr>
							{/if}
						{/if}
					{/each}
				</tbody>
			</table>

			{#if filteredCourseDirectoryEntries.length === 0}
				<p class="py-8 text-center text-gray-400">No course directory entries found</p>
			{/if}
		</div>

		{#if filteredCourseDirectoryEntries.length > 0}
			<Pagination
				totalItems={filteredCourseDirectoryEntries.length}
				currentPage={currentPage}
				itemsPerPage={itemsPerPage}
				onPageChange={(page) => currentPage = page}
				onItemsPerPageChange={(size) => { itemsPerPage = size; currentPage = 1; }}
			/>
		{/if}
	{:else}
		<div class="overflow-x-auto rounded-lg bg-white shadow">
			<table class="w-full table-auto border-collapse">
				<thead class="bg-[#a51d36] text-white">
					<tr>
						{#if $isMobile && mobileDisplayMode === 'details'}
							<th class="w-20 p-2 text-left text-xs">Code</th>
							<th class="p-2 text-left text-xs">Name</th>
							<th class="w-24 p-2 text-left text-xs">Mappings</th>
						{:else}
							<th class="whitespace-nowrap p-1.5 text-left text-[10px] md:p-3 md:text-sm">Code</th>
							<th class="p-1.5 text-left text-[10px] md:p-3 md:text-sm">Course Name</th>
							<th class="whitespace-nowrap p-1.5 text-left text-[10px] md:p-3 md:text-sm">Semester</th>
							<th class="p-1.5 text-left text-[10px] md:p-3 md:text-sm">Source Syllabus</th>
							<th class="p-1.5 text-left text-[10px] md:p-3 md:text-sm">Mapped CAPTE Standards</th>
							<th class="min-w-[200px] p-1.5 text-right text-[10px] md:p-3 md:text-sm">Approved Mappings</th>
						{/if}
					</tr>
				</thead>
				<tbody>
					{#each paginatedSyllabyMappings as mapping, i}
						{@const mappingIndex = (currentPage - 1) * itemsPerPage + i}
						{@const groupedMappings = getGroupedSyllabyMappings(mapping)}
						{@const mappingTone = classifyCourse(
							{
								id: mapping.id ?? mapping.CourseID ?? '',
								CourseID: mapping.CourseID ?? '',
								CourseName: mapping.CourseName ?? mapping.source_course ?? '',
								Timeline: getSyllabySemester(mapping),
								year: 0,
								Objectives: getSyllabyObjectives(mapping)
							},
							resolvedThresholds,
							standards.length,
							validStandardCodes
						)}
						{#if $isMobile && mobileDisplayMode === 'details'}
							<tr
								class="cursor-pointer border-b align-top hover:bg-gray-50 {rowClass(mappingTone)}"
								onclick={(e) => {
									if ((e.target as HTMLElement).closest('a, button, input, select')) return;
									toggleDetailRow(mappingIndex);
								}}
							>
								<td class="p-2 text-xs font-semibold text-[#a51d36]">
									{text(mapping.CourseID)}
									<span class="ml-1 text-gray-400">{expandedDetailRows.has(mappingIndex) ? '▲' : '▼'}</span>
								</td>
								<td class="p-2 text-xs">{text(mapping.CourseName ?? mapping.source_course)}</td>
								<td class="p-2 text-xs text-gray-600">
									{#if getSyllabyObjectives(mapping).length}
										{getSyllabyObjectives(mapping).length} map
									{:else}
										—
									{/if}
								</td>
							</tr>
							{#if expandedDetailRows.has(mappingIndex)}
								<tr class="border-b bg-gray-50">
									<td colspan="3" class="p-3">
										<div class="space-y-2 text-xs">
											<div>
												<span class="font-semibold text-gray-600">Semester:</span>
												<span class="ml-1">{text(getSyllabySemester(mapping))}</span>
											</div>
											<div>
												<span class="font-semibold text-gray-600">Source syllabus:</span>
												<span class="ml-1">{text(mapping.source_course)}</span>
											</div>
											<div>
												<span class="font-semibold text-gray-600">Standards:</span>
												<span class="ml-1">
													{#if getSyllabyMappedStandards(mapping).length}
														{#each getSyllabyMappedStandards(mapping) as std, idx}
															<button
																class="text-[#a51d36] hover:underline hover:text-[#8a1829] font-medium"
																onclick={(e) => {
																	e.stopPropagation();
																	setActiveTab('accreditation');
																	searchQuery = std;
																	debouncedSearchQuery = std;
																}}
																type="button"
															>
																{std}
															</button>{#if idx < getSyllabyMappedStandards(mapping).length - 1}, {/if}
														{/each}
													{:else}
														—
													{/if}
												</span>
											</div>
											<div>
												<span class="font-semibold text-gray-600">Approved mappings by standard:</span>
												{#if groupedMappings.length}
													<div class="mt-2 space-y-3">
														{#each groupedMappings as group}
															<div class="rounded border border-gray-200 bg-white p-3">
																<div class="flex flex-wrap items-start gap-2">
																	<button
																		class="font-semibold text-[#a51d36] hover:underline hover:text-[#8a1829]"
																		onclick={(e) => {
																			e.stopPropagation();
																			setActiveTab('accreditation');
																			searchQuery = group.code;
																			debouncedSearchQuery = group.code;
																		}}
																		type="button"
																	>
																		{group.code}
																	</button>
																	{#if group.description}
																		<span class="text-gray-600">{group.description}</span>
																	{/if}
																</div>
																{#if group.objectives.length}
																	<ol class="mt-2 list-decimal space-y-1 pl-4 text-gray-700">
																		{#each group.objectives as objective}
																			<li>{getSyllabyObjectiveSummary(objective)}</li>
																		{/each}
																	</ol>
																{:else}
																	<p class="mt-2 text-gray-500">No approved justification text was saved for this standard.</p>
																{/if}
															</div>
														{/each}
													</div>
												{:else}
													<span class="ml-1">—</span>
												{/if}
											</div>
										</div>
									</td>
								</tr>
							{/if}
						{:else}
							<tr
								class="cursor-pointer border-b align-top hover:bg-gray-50 {rowClass(mappingTone)}"
								onclick={(e) => {
									if ((e.target as HTMLElement).closest('a, button, input, select')) return;
									toggleObjectivesExpand(mappingIndex);
								}}
							>
								<td class="whitespace-nowrap p-1.5 text-[10px] font-semibold text-[#a51d36] md:p-3 md:text-sm">
									{text(mapping.CourseID)}
								</td>
								<td class="p-1.5 text-[10px] md:p-3 md:text-sm">
									{text(mapping.CourseName ?? mapping.source_course)}
								</td>
								<td class="whitespace-nowrap p-1.5 text-[10px] md:p-3 md:text-sm">{text(getSyllabySemester(mapping))}</td>
								<td class="p-1.5 text-[10px] md:p-3 md:text-sm">{text(mapping.source_course)}</td>
								<td class="p-1.5 text-[10px] md:p-3 md:text-sm">
									{#if getSyllabyMappedStandards(mapping).length}
										{#each getSyllabyMappedStandards(mapping) as std, idx}
											<button
												class="text-[#a51d36] hover:underline hover:text-[#8a1829] font-medium"
												onclick={(e) => {
													e.stopPropagation();
													setActiveTab('accreditation');
													searchQuery = std;
													debouncedSearchQuery = std;
												}}
												type="button"
											>
												{std}
											</button>{#if idx < getSyllabyMappedStandards(mapping).length - 1}, {/if}
										{/each}
									{:else}
										—
									{/if}
								</td>
								<td class="p-1.5 text-[10px] text-gray-800 md:p-3 md:text-sm text-right">
									{#if getSyllabyObjectives(mapping).length}
										<span class="inline-flex items-center justify-end gap-1">
											{getSyllabyObjectives(mapping).length} mapping{getSyllabyObjectives(mapping).length !== 1 ? 's' : ''}
											<span class="text-gray-400 text-xs">{expandedObjectives.has(mappingIndex) ? '▲' : '▼'}</span>
										</span>
									{:else}
										—
									{/if}
								</td>
							</tr>
							{#if expandedObjectives.has(mappingIndex)}
								<tr class="border-b bg-gray-50">
									<td colspan="6" class="space-y-3 p-3">
										<div class="text-xs text-gray-500">
											Semester: {text(getSyllabySemester(mapping))}
										</div>
										<div class="text-xs text-gray-500">
											Source syllabus: {text(mapping.source_course)}
										</div>
										<div class="space-y-3">
											<div class="text-xs font-semibold text-gray-600">
												Approved mappings by standard
											</div>
											{#if groupedMappings.length}
												{#each groupedMappings as group}
													<div class="rounded border border-gray-200 bg-white p-3">
														<div class="flex flex-wrap items-start gap-2 text-sm">
															<button
																class="font-semibold text-[#a51d36] hover:underline hover:text-[#8a1829]"
																onclick={(e) => {
																	e.stopPropagation();
																	setActiveTab('accreditation');
																	searchQuery = group.code;
																	debouncedSearchQuery = group.code;
																}}
																type="button"
															>
																{group.code}
															</button>
															{#if group.description}
																<span class="text-gray-600">{group.description}</span>
															{/if}
														</div>
														{#if group.objectives.length}
															<ol class="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-gray-700">
																{#each group.objectives as objective}
																	<li class="pl-1">{getSyllabyObjectiveSummary(objective)}</li>
																{/each}
															</ol>
														{:else}
															<p class="mt-2 text-sm text-gray-500">No approved justification text was saved for this standard.</p>
														{/if}
													</div>
												{/each}
											{:else}
												<p class="text-sm text-gray-500">—</p>
											{/if}
										</div>
									</td>
								</tr>
							{/if}
						{/if}
					{/each}
				</tbody>
			</table>

			{#if filteredSyllabyMappings.length === 0}
				<p class="py-8 text-center text-gray-400">No approved syllabus mappings found</p>
			{/if}
		</div>

		{#if filteredSyllabyMappings.length > 0}
			<Pagination
				totalItems={filteredSyllabyMappings.length}
				currentPage={currentPage}
				itemsPerPage={itemsPerPage}
				onPageChange={(page) => currentPage = page}
				onItemsPerPageChange={(size) => { itemsPerPage = size; currentPage = 1; }}
			/>
		{/if}
	{/if}
</section>

<style>
	input::placeholder {
		color: #8b8b8b;
	}
	button {
		transition: color 0.2s ease;
	}

</style>
