<!--
  @component Overview — Main viewer-facing data table

  The primary read-only view for KSPT faculty. Displays two tabbed tables:
  - "By Accreditation Standard": CAPTE standards with descriptions and course links
  - "By Course": Courses with objectives, timelines, and CAPTE standard mappings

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
		toneToRowClass
	} from '$lib/utils/metricsEngine';
	import { getThresholds } from '$lib/stores/thresholds.svelte';
	import type { AlertTone } from '$lib/utils/metricsEngine';

	import Palette from '@lucide/svelte/icons/palette';
	import StandardCell from '$lib/components/StandardCell.svelte';
	import type { CAPTEStandard, Course, CourseObjective, ClientMapping } from '$lib/types';

	let activeTab: 'accreditation' | 'course' = $state('accreditation');

	let standards: CAPTEStandard[] = $state([]);
	let courses: Course[] = $state([]);
	let objectives: (CourseObjective & { courseId: string })[] = $state([]);
	let clientMappings: ClientMapping[] = $state([]);

	type FetchStatus = { stale?: boolean; error?: string } | null;
	let standardsStatus: FetchStatus = $state(null);
	let coursesStatus: FetchStatus = $state(null);
	let objectivesStatus: FetchStatus = $state(null);
	let clientMappingsStatus: FetchStatus = $state(null);

	let showRowColoring = $state(false);
	let resolvedThresholds = $derived(
		resolveThresholds(courses, standards, getThresholds())
	);

	// Derive CAPTE accreditation year from standards collection (all standards share the same year)
	// Firestore documents store the CAPTE accreditation year in the "year" field
	let capteYear = $derived(
		standards.find((s) => s.year)?.year ?? '—'
	);

	function rowClass(tone: AlertTone): string {
		if (!showRowColoring) return '';
		return toneToRowClass(tone);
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

	// Safely coerce Firestore map-objects or arrays into a proper JS array
	function toArray<T>(v: T[] | Record<string, T> | null | undefined): T[] {
		if (Array.isArray(v)) return v;
		if (v && typeof v === 'object') return Object.values(v);
		return [];
	}

	// Set of valid CAPTE standard codes for filtering out junk entries
	let validStandardCodes = $derived(
		new Set(standards.filter((s) => s.objective_code).map((s) => s.objective_code))
	);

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
	function getMappedObjectives(course: Course): CourseObjective[] {
		const code = course.CourseID ?? course.id;
		const cm = code ? clientMappingByCourse.get(code) : undefined;
		const cmObjs = toArray(cm?.Objectives);
		if (cmObjs.length) return cmObjs;
		return toArray(course.Objectives);
	}

	const TTL_MS = 10 * 60 * 1000;

	let loading = $state(true);
	let refreshing = $state(false);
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
				.map((o) => o.Description ?? '')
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



	function setActiveTab(tab: 'accreditation' | 'course') {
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

	async function refreshAll(forceRefresh = false) {
			error = '';
			openIndex = null;
			searchQuery = '';
			currentPage = 1;

			refreshing = forceRefresh;
			loading = !(standards.length || courses.length || objectives.length);

			try {
				await Promise.all([
					swrFetch<CAPTEStandard[]>({
						key: 'standards',
						ttlMs: TTL_MS,
						fetcher: () => fetchFromAPI<CAPTEStandard[]>('/capte_standards_v2'),
						setData: (v) => {
							// coerce unknown incoming data safely to our expected shape
							standards = Array.isArray(v) ? (v as CAPTEStandard[]) : [];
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
							const arr = Array.isArray(v) ? (v as unknown as Record<string, unknown>[]) : [];
							courses = arr.map((c) => ({
								...(c as any),
								CourseID: ((c as any).CourseID ?? (c as any).code ?? (c as any).course_code) as string,
								CourseName: ((c as any).CourseName ?? (c as any).name ?? (c as any).course_name) as string,
								Timeline: ((c as any).Timeline ?? (c as any).semester) as string,
								year: ((c as any).year ?? (c as any).Year ?? 0) as number,
								Objectives: (c as any).Objectives
									? (Array.isArray((c as any).Objectives) ? (c as any).Objectives : Object.values((c as any).Objectives as object))
									: ((c as any).objectives as CourseObjective[] ?? [])
							})) as Course[];
							objectives = arr.flatMap((c) => {
								const objs = (c as any).Objectives
									? (Array.isArray((c as any).Objectives) ? (c as any).Objectives : Object.values((c as any).Objectives as object))
									: [];
								return (objs as CourseObjective[]).map((o) => ({ ...o, courseId: ((c as any).CourseID ?? (c as any).id) as string }));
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
							const arr = Array.isArray(v) ? (v as unknown as Record<string, unknown>[]) : [];
							clientMappings = arr.map((cm) => ({
								...(cm as any),
								id: (cm as any).id as string,
								Objectives: (cm as any).Objectives
									? (Array.isArray((cm as any).Objectives) ? (cm as any).Objectives : Object.values((cm as any).Objectives as object))
									: []
							})) as ClientMapping[];
						},
						setStatus: (v) => (clientMappingsStatus = typeof v === 'function' ? (v(clientMappingsStatus as any) as FetchStatus) : (v as FetchStatus)),
						forceRefresh
					})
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
		if (!s.objective_code) return false;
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

	let paginatedStandards = $derived(filteredStandards.slice(
		(currentPage - 1) * itemsPerPage,
		currentPage * itemsPerPage
	));

	let paginatedCourses = $derived(filteredCourses.slice(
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
			Course Mappings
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
		{#if $isMobile && activeTab === 'course'}
			<Button size="sm" class="bg-[#a51d36] hover:bg-[#8a1829] text-xs" onclick={toggleMobileDisplayMode}>
				{mobileDisplayMode === 'compact' ? 'Details' : 'Compact'}
			</Button>
		{/if}
		<Button variant="outline" onclick={() => activeTab === 'accreditation' ? downloadStandardsCsv() : downloadCoursesCsv()} title={activeTab === 'accreditation' ? 'Download CAPTE standards as CSV' : 'Download course mappings as CSV'}>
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
	{:else}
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
							<th class="whitespace-nowrap p-1.5 text-left text-[10px] md:p-3 md:text-sm">CAPTE Year</th>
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
												<span class="font-semibold text-gray-600">Year:</span>
												<span class="ml-1">{capteYear}</span>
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
								<td class="whitespace-nowrap p-1.5 text-[10px] md:p-3 md:text-sm">{capteYear}</td>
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
