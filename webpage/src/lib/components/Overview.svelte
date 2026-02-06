<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { swrFetch } from '$lib/Cache';
	import { fetchFromAPI } from '$lib/api';
	import Pagination from './Pagination.svelte';
	import StandardRow from './StandardRow.svelte';
	import { isMobile } from '$lib/stores/viewport';
	import Alerts from './Alerts.svelte';

	let activeTab: 'accreditation' | 'course' = 'accreditation';

	let standards: any[] = [];
	let courses: any[] = [];
	let objectives: any[] = [];

	let standardsStatus: any = null;
	let coursesStatus: any = null;
	let objectivesStatus: any = null;

	const TTL_MS = 10 * 60 * 1000;

	let loading = false;
	let refreshing = false;
	let error = '';
	let openIndex: number | null = null;
	let searchQuery = '';
	let selectedSemester: string | null = null;
	let selectedYear: number | null = null;

	// Debounce helper
	let searchDebounceTimer: ReturnType<typeof setTimeout>;
	let debouncedSearchQuery = searchQuery;

	function debounceSearch(value: string, delay = 250) {
		clearTimeout(searchDebounceTimer);
		searchDebounceTimer = setTimeout(() => {
			debouncedSearchQuery = value;
		}, delay);
	}

	onDestroy(() => clearTimeout(searchDebounceTimer));

	// Expansion state
	let expandedRows = new Set<number>();
	let expandedObjectives = new Set<number>();
	let mobileDisplayMode: 'compact' | 'details' = 'compact';
	let expandedDetailRows = new Set<number>();

	function toggleMobileDisplayMode() {
		mobileDisplayMode = mobileDisplayMode === 'compact' ? 'details' : 'compact';
	}
	let textHeights = new Map<number, boolean>();

	let currentPage = 1;
	let itemsPerPage = 25;

	const text = (v: any, fallback = '—') =>
		v === null || v === undefined || v === '' ? fallback : v;

	const arrList = (a: any, fallback = '—') =>
		Array.isArray(a) && a.length ? a.join(', ') : fallback;

	function preview(s: string, limit = 220) {
		if (!s) return '—';
		return s.length > limit ? s.slice(0, limit) + '...' : s;
	}

	function formatDescription(t: string): string {
		if (!t) return '—';
		return t.replace(/([^\n])([•●])/g, '$1\n    $2');
	}

	function toggleExpand(globalIndex: number) {
		if (expandedRows.has(globalIndex)) {
			expandedRows.delete(globalIndex);
		} else {
			expandedRows.add(globalIndex);
		}
		expandedRows = expandedRows;
	}

	function toggleObjectivesExpand(courseIndex: number) {
		if (expandedObjectives.has(courseIndex)) {
			expandedObjectives.delete(courseIndex);
		} else {
			expandedObjectives.add(courseIndex);
		}
		expandedObjectives = expandedObjectives;
	}

	function toggleDetailRow(courseIndex: number) {
		if (expandedDetailRows.has(courseIndex)) {
			expandedDetailRows.delete(courseIndex);
		} else {
			expandedDetailRows.add(courseIndex);
		}
		expandedDetailRows = expandedDetailRows;
	}

	function checkHeight(node: HTMLElement, globalIndex: number) {
		const needsExpansion = node.scrollHeight > 96;
		textHeights.set(globalIndex, needsExpansion);
		textHeights = textHeights;
	}

	function setActiveTab(tab: 'accreditation' | 'course') {
		activeTab = tab;
		if (tab === 'course') {
			selectedSemester = null;
			selectedYear = null;
		}
	}

	export function setFilters(filters: { semester?: string | null; year?: number | null }) {
		console.log('🔄 setFilters called:', filters);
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

		loading = !(standards.length || courses.length || objectives.length);

		try {
			await Promise.all([
				swrFetch<any[]>({
					key: 'standards',
					ttlMs: TTL_MS,
					fetcher: () => fetchFromAPI('/Capte_Standards'),
					setData: (v: any) => (standards = Array.isArray(v) ? v : []),
					setStatus: (v: any) =>
						(standardsStatus = typeof v === 'function' ? v(standardsStatus) : v),
					forceRefresh
				}),
				swrFetch<any[]>({
					key: 'courses',
					ttlMs: TTL_MS,
					fetcher: () => fetchFromAPI('/Courses_Objectives'),
					setData: (v: any) => {
						const arr = Array.isArray(v) ? v : [];
						courses = arr.map((c: any) => ({
							...c,
							code: c.CourseID ?? c.code ?? c.course_code,
							name: c.CourseName ?? c.name ?? c.course_name,
							semester: c.Timeline ?? c.semester,
							objectives: c.Objectives
								? (Array.isArray(c.Objectives) ? c.Objectives : Object.values(c.Objectives))
								: (c.objectives ?? []),
							objectives_expanded: c.Objectives
								? (Array.isArray(c.Objectives) ? c.Objectives : Object.values(c.Objectives))
								: (c.objectives_expanded ?? [])
						}));
					},
					setStatus: (v: any) => (coursesStatus = typeof v === 'function' ? v(coursesStatus) : v),
					forceRefresh
				}),
				swrFetch<any[]>({
					key: 'objectives',
					ttlMs: TTL_MS,
					fetcher: () => fetchFromAPI('/Courses_Objectives'),
					setData: (v: any) => {
						const arr = Array.isArray(v) ? v : [];
						objectives = arr.flatMap((c: any) => {
							const objs = c.Objectives
								? (Array.isArray(c.Objectives) ? c.Objectives : Object.values(c.Objectives))
								: [];
							return objs.map((o: any) => ({ ...o, courseId: c.CourseID ?? c.id }));
						});
					},
					setStatus: (v: any) =>
						(objectivesStatus = typeof v === 'function' ? v(objectivesStatus) : v),
					forceRefresh
				})
			]);
		} catch (e: any) {
			error = e?.message ?? 'Failed to fetch';
		} finally {
			loading = false;
		}
	}

	async function load() {
		await refreshAll();
	}

	onMount(() => {
		load();
	});

	$: filteredStandards = standards.filter((s) => {
		const code = (s.id ?? s.code ?? '').toLowerCase();
		// Only show "7" standards (relevant to physical therapy curriculum)
		if (!code.startsWith('7')) return false;

		const q = debouncedSearchQuery.toLowerCase();
		if (!q) return true;
		const desc = (s.objective_text ?? s.description ?? s.text ?? '').toLowerCase();
		return code.includes(q) || desc.includes(q);
	});

	$: filteredCourses = courses.filter((c) => {
		const q = debouncedSearchQuery.toLowerCase();
		let match = true;
		if (q) {
			const code = (c.code ?? c.course_code ?? '').toLowerCase();
			const name = (c.name ?? c.course_name ?? '').toLowerCase();
			match = code.includes(q) || name.includes(q);
		}
		if (selectedSemester && c.semester !== selectedSemester) match = false;
		if (selectedYear !== null && c.year !== selectedYear) match = false;
		return match;
	});

	$: paginatedStandards = filteredStandards.slice(
		(currentPage - 1) * itemsPerPage,
		currentPage * itemsPerPage
	);

	$: paginatedCourses = filteredCourses.slice(
		(currentPage - 1) * itemsPerPage,
		currentPage * itemsPerPage
	);

	$: {
		if (activeTab) currentPage = 1;
	}

	$: {
		if (debouncedSearchQuery !== undefined) currentPage = 1;
	}
</script>

<section class="mx-auto max-w-7xl space-y-6 px-4 py-8">
	<div class="flex items-center justify-between">
		<h1 class="text-3xl font-bold text-gray-800">Overview</h1>
		<button
			type="button"
			class="rounded bg-[#a51d36] px-4 py-2 text-white transition hover:bg-[#8a1829]"
			on:click={() => refreshAll(true)}
		>
			Refresh All
		</button>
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
			on:click={() => setActiveTab('accreditation')}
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
			on:click={() => setActiveTab('course')}
		>
			Course Mappings
		</button>
	</div>

	<div class="flex items-center gap-4">
		<input
			type="text"
			placeholder="Search..."
			bind:value={searchQuery}
			on:input={(e) => debounceSearch(e.currentTarget.value)}
			class="flex-1 rounded border border-gray-300 px-4 py-2 focus:ring-2 focus:ring-[#a51d36] focus:outline-none"
		/>
		{#if $isMobile && activeTab === 'course'}
			<button
				type="button"
				class="rounded bg-[#a51d36] px-3 py-2 text-xs text-white transition hover:bg-[#8a1829]"
				on:click={toggleMobileDisplayMode}
			>
				{mobileDisplayMode === 'compact' ? 'Details' : 'Compact'}
			</button>
		{/if}
	</div>

	{#if loading}
		<div class="py-8 text-center">
			<p class="text-gray-500">Loading...</p>
		</div>
	{:else if activeTab === 'accreditation'}
		<div class="overflow-hidden rounded-lg bg-white shadow">
			<table class="w-full border-collapse">
				<thead class="bg-[#a51d36] text-white">
					<tr>
						<th class="w-32 p-3 text-left">Code</th>
						<th class="p-3 text-left">Description</th>
					</tr>
				</thead>
				<tbody>
					{#each paginatedStandards as s, i}
						{@const globalIndex = (currentPage - 1) * itemsPerPage + i}
						{@const isExpanded = expandedRows.has(globalIndex)}
						{@const needsButton = textHeights.get(globalIndex) ?? false}
						{@const fullText = s.objective_text ?? s.description ?? s.text ?? ''}
						<tr class="border-b align-top hover:bg-gray-50">
							<td class="p-3 font-semibold text-[#a51d36]">
								{text(s.id ?? s.code)}
							</td>

							<td class="p-3 text-base leading-relaxed text-gray-900">
								<div
									class="overflow-hidden break-words whitespace-pre-wrap transition-all duration-300"
									class:max-h-24={!isExpanded}
									class:line-clamp-none={isExpanded}
									style={!isExpanded
										? 'display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical;'
										: ''}
									use:checkHeight={globalIndex}
								>
									{@html formatDescription(fullText)
										.replace(/\n/g, '<br>')
										.replace(/    /g, '&nbsp;&nbsp;&nbsp;&nbsp;')}
								</div>

								{#if needsButton}
									<button
										type="button"
										class="mt-3 inline-flex items-center gap-1 text-xs text-[#a51d36] hover:underline"
										on:click={() => toggleExpand(globalIndex)}
									>
										{#if isExpanded}
											<span>▲</span> Show less
										{:else}
											<span>▼</span> Show more
										{/if}
									</button>
								{/if}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>

			{#if filteredStandards.length === 0}
				<p class="py-4 text-center text-gray-500">No matching standards.</p>
			{/if}
		</div>

		{#if filteredStandards.length > 0}
			<Pagination totalItems={filteredStandards.length} bind:currentPage bind:itemsPerPage />
		{/if}
	{:else}
		<div class="overflow-hidden rounded-lg bg-white shadow">
			<table class="w-full table-fixed border-collapse">
				<thead class="bg-[#a51d36] text-white">
					<tr>
						{#if $isMobile && mobileDisplayMode === 'details'}
							<th class="w-20 p-2 text-left text-xs">Code</th>
							<th class="p-2 text-left text-xs">Name</th>
							<th class="w-24 p-2 text-left text-xs">Objectives</th>
						{:else}
							<th class="w-14 p-1.5 text-left text-[10px] md:w-28 md:p-3 md:text-sm">Code</th>
							<th class="p-1.5 text-left text-[10px] md:p-3 md:text-sm">Course Name</th>
							<th class="w-12 p-1.5 text-left text-[10px] md:w-28 md:p-3 md:text-sm">Semester</th>
							<th class="w-12 p-1.5 text-left text-[10px] md:w-28 md:p-3 md:text-sm">Year</th>
							<th class="w-16 p-1.5 text-left text-[10px] md:w-40 md:p-3 md:text-sm"
								>Mapped CAPTE Standards</th
							>
							<th class="w-24 p-1.5 text-left text-[10px] md:w-48 md:p-3 md:text-sm">Objectives</th>
						{/if}
					</tr>
				</thead>
				<tbody>
					{#each paginatedCourses as c, i}
						{@const courseIndex = (currentPage - 1) * itemsPerPage + i}
						{#if $isMobile && mobileDisplayMode === 'details'}
							<tr
								class="cursor-pointer border-b align-top hover:bg-gray-50"
								on:click={(e) => {
									if ((e.target as HTMLElement).closest('a, button, input, select')) return;
									toggleDetailRow(courseIndex);
								}}
							>
								<td class="p-2 text-xs font-semibold text-[#a51d36]">
									{text(c.code ?? c.course_code)}
									<span class="ml-1 text-gray-400"
										>{expandedDetailRows.has(courseIndex) ? '▲' : '▼'}</span
									>
								</td>
								<td class="p-2 text-xs">{text(c.name ?? c.course_name)}</td>
								<td class="p-2 text-xs text-gray-600">
									{#if Array.isArray(c.objectives) && c.objectives.length}
										{c.objectives.length} obj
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
												<span class="ml-1">{text(c.semester)}</span>
											</div>
											<div>
												<span class="font-semibold text-gray-600">Year:</span>
												<span class="ml-1">{text(c.year)}</span>
											</div>
											<div>
												<span class="font-semibold text-gray-600">Standards:</span>
												<span class="ml-1">{arrList(c.linked_standards)}</span>
											</div>
											<div>
												<span class="font-semibold text-gray-600">Objectives:</span>
												{#if Array.isArray(c.objectives) && c.objectives.length}
													<ul class="mt-1 list-disc space-y-1 pl-4">
														{#each c.objectives as obj}
															<li class="text-gray-700">
																{typeof obj === 'string'
																	? obj
																	: (obj?.objective_text ?? obj?.text ?? '—')}
															</li>
														{/each}
													</ul>
												{:else}
													<span class="ml-1">—</span>
												{/if}
											</div>
										</div>
									</td>
								</tr>
							{/if}
						{:else}
							<tr class="border-b align-top hover:bg-gray-50">
								<td class="p-1.5 text-[10px] font-semibold text-[#a51d36] md:p-3 md:text-sm">
									{text(c.code ?? c.course_code)}
								</td>
								<td class="p-1.5 text-[10px] md:p-3 md:text-sm">{text(c.name ?? c.course_name)}</td>
								<td class="p-1.5 text-[10px] md:p-3 md:text-sm">{text(c.semester)}</td>
								<td class="p-1.5 text-[10px] md:p-3 md:text-sm">{text(c.year)}</td>
								<td class="p-1.5 text-[10px] md:p-3 md:text-sm">{arrList(c.linked_standards)}</td>
								<td class="p-1.5 text-[10px] text-gray-800 md:p-3 md:text-sm">
									{#if Array.isArray(c.objectives_expanded) && c.objectives_expanded.length}
										{preview(
											c.objectives_expanded[0]?.objective_text ??
												c.objectives_expanded[0]?.text ??
												''
										)}
										{#if c.objectives_expanded.length > 1}
											<span class="text-gray-500">(+{c.objectives_expanded.length - 1} more)</span>
										{/if}
									{:else if Array.isArray(c.objectives) && c.objectives.length}
										{#if typeof c.objectives[0] === 'string'}
											{preview(c.objectives[0])}
										{:else}
											{preview(c.objectives[0]?.objective_text ?? c.objectives[0]?.text)}
										{/if}
										{#if c.objectives.length > 1}
											<span class="text-gray-500">(+{c.objectives.length - 1} more)</span>
										{/if}
									{:else}
										—
									{/if}
								</td>
							</tr>
						{/if}
					{/each}
				</tbody>
			</table>

			{#if filteredCourses.length === 0}
				<p class="py-4 text-center text-gray-500">No courses found.</p>
			{/if}
		</div>

		{#if filteredCourses.length > 0}
			<Pagination totalItems={filteredCourses.length} bind:currentPage bind:itemsPerPage />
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
