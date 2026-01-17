<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { fetchFromAPI } from '$lib/api';
	import Pagination from './Pagination.svelte';

	// Debounce helper
	let searchDebounceTimer: ReturnType<typeof setTimeout>;
	let debouncedSearchQuery = '';

	function debounceSearch(value: string, delay = 250) {
		clearTimeout(searchDebounceTimer);
		searchDebounceTimer = setTimeout(() => {
			debouncedSearchQuery = value;
		}, delay);
	}

	onDestroy(() => clearTimeout(searchDebounceTimer));

	// Internal tab state (not from parent)
	let activeTab: 'accreditation' | 'course' = 'accreditation';

	// Data
	let standards: any[] = [];
	let courses: any[] = [];

	// UI state
	let loading = false;
	let error = '';
	let openIndex: number | null = null;
	let searchQuery = '';
	let expandedRows = new Set<number>(); // Track which rows are expanded
	let textHeights = new Map<number, boolean>(); // Track if text needs expansion
	let expandedObjectives = new Set<number>(); // Track expanded objective cells
	let objectivesTooltipLimit: number | null = 5; // If total objectives <= this, use tooltip; null = always tooltip
	let openTooltipIndex: number | null = null; // Track which tooltip is open (for click/keyboard)

	// Pagination state
	let currentPage = 1;
	let itemsPerPage = 25;

	// Helpers
	const text = (v: any, fallback = '—') =>
		v === null || v === undefined || v === '' ? fallback : v;

	const arrList = (a: any, fallback = '—') =>
		Array.isArray(a) && a.length ? a.join(', ') : fallback;

	function preview(s: string, limit = 220) {
		if (!s) return '—';
		return s.length > limit ? s.slice(0, limit) + '...' : s;
	}

	function formatDescription(text: string): string {
		if (!text) return '—';

		// Add line break before bullet points (• and ●) if not already present
		// Then add indentation (4 spaces) to the bullet point line
		let formatted = text.replace(/([^\n])([•●])/g, '$1\n    $2');

		return formatted;
	}

	function toggleExpand(globalIndex: number) {
		if (expandedRows.has(globalIndex)) {
			expandedRows.delete(globalIndex);
		} else {
			expandedRows.add(globalIndex);
		}
		expandedRows = expandedRows; // Trigger reactivity
	}

	function toggleObjectivesExpand(courseIndex: number) {
		if (expandedObjectives.has(courseIndex)) {
			expandedObjectives.delete(courseIndex);
		} else {
			expandedObjectives.add(courseIndex);
		}
		expandedObjectives = expandedObjectives; // Trigger reactivity
	}

	function getObjectiveText(obj: any): string {
		if (typeof obj === 'string') return obj;
		return obj?.objective_text ?? obj?.text ?? '—';
	}

	function toggleTooltip(courseIndex: number) {
		openTooltipIndex = openTooltipIndex === courseIndex ? null : courseIndex;
	}

	function handleTooltipKeydown(event: KeyboardEvent, courseIndex: number) {
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			toggleTooltip(courseIndex);
		} else if (event.key === 'Escape') {
			openTooltipIndex = null;
		}
	}

	let documentClickHandler: ((event: MouseEvent) => void) | null = null;
	let documentFocusInHandler: ((event: FocusEvent) => void) | null = null;

	onMount(() => {
		documentClickHandler = () => {
			if (openTooltipIndex !== null) {
				openTooltipIndex = null;
			}
		};

		documentFocusInHandler = () => {
			if (openTooltipIndex !== null) {
				openTooltipIndex = null;
			}
		};

		document.addEventListener('click', documentClickHandler);
		document.addEventListener('focusin', documentFocusInHandler);

		return () => {
			if (documentClickHandler) {
				document.removeEventListener('click', documentClickHandler);
			}
			if (documentFocusInHandler) {
				document.removeEventListener('focusin', documentFocusInHandler);
			}
		};
	});
	function checkHeight(node: HTMLElement, globalIndex: number) {
		// Check if content is taller than 4 lines (~96px)
		const needsExpansion = node.scrollHeight > 96;
		textHeights.set(globalIndex, needsExpansion);
		textHeights = textHeights; // Trigger reactivity
	}

	function setActiveTab(tab: 'accreditation' | 'course') {
		activeTab = tab;
	}

	async function load() {
		loading = true;
		error = '';
		openIndex = null;
		searchQuery = '';
		currentPage = 1;

		try {
			if (activeTab === 'accreditation') {
				standards = await fetchFromAPI('/standards');
			} else {
				courses = await fetchFromAPI('/courses');
			}
		} catch (e: any) {
			error = e?.message ?? 'Failed to fetch';
		} finally {
			loading = false;
		}
	}

	// Load when tab changes (reactive statement handles initial load too)
	$: (activeTab, load());

	// Debounce the search query to avoid filtering on every keystroke
	$: debounceSearch(searchQuery);

	// Filtered standards by code or text (uses debounced query for performance)
	$: filteredStandards = (() => {
		const q = debouncedSearchQuery.trim().toLowerCase();
		if (!q) return standards;
		return standards.filter((s) => {
			const code = (s.id ?? s.objective_code ?? '').toString().toLowerCase();
			const desc = (s.description ?? s.objective_text ?? '').toString().toLowerCase();
			return code.includes(q) || desc.includes(q);
		});
	})();

	// Paginated data
	$: paginatedStandards = filteredStandards.slice(
		(currentPage - 1) * itemsPerPage,
		currentPage * itemsPerPage
	);

	$: paginatedCourses = courses.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

	// Reset to page 1 when debounced search changes (not on every keystroke)
	$: (debouncedSearchQuery, (currentPage = 1));

	// Reset expansion state when page changes to avoid stale expanded rows
	$: currentPage, (() => {
		expandedRows = new Set();
		expandedObjectives = new Set();
		openTooltipIndex = null;
	})();
</script>

<section class="mx-auto mt-6 w-11/12">
	<!-- Tabs row -->
	<div class="mb-4 flex justify-center gap-3">
		<button
			type="button"
			class="cursor-pointer rounded-md px-4 py-2 text-sm font-semibold transition"
			class:bg-[#a51d36]={activeTab === 'accreditation'}
			class:text-white={activeTab === 'accreditation'}
			class:bg-gray-200={activeTab !== 'accreditation'}
			on:click|preventDefault={() => setActiveTab('accreditation')}
		>
			Accreditation
		</button>

		<button
			type="button"
			class="cursor-pointer rounded-md px-4 py-2 text-sm font-semibold transition"
			class:bg-[#a51d36]={activeTab === 'course'}
			class:text-white={activeTab === 'course'}
			class:bg-gray-200={activeTab !== 'course'}
			on:click|preventDefault={() => setActiveTab('course')}
		>
			Courses
		</button>
	</div>

	{#if loading}
		<p class="text-center text-gray-600">Loading {activeTab} data...</p>
	{:else if error}
		<p class="text-center text-red-600">Error: {error}</p>
	{:else if activeTab === 'accreditation'}
		<!-- ACCREDITATION TABLE -->
		<div class="overflow-hidden rounded-lg bg-white shadow">
			<table class="w-full border-collapse">
				<thead class="bg-[#a51d36] text-white">
					<tr>
						<th class="w-32 p-3 text-left">Standard Code</th>
						<th class="p-3 text-left">
							<div class="flex items-center justify-between gap-3">
								<span>Description</span>
								<input
									type="text"
									placeholder="Search code or keywords..."
									bind:value={searchQuery}
									class="w-72 rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-800 focus:ring-2 focus:ring-[#a51d36] focus:outline-none"
								/>
							</div>
						</th>
					</tr>
				</thead>
				<tbody>
					{#each paginatedStandards as s, i}
						{@const globalIndex = (currentPage - 1) * itemsPerPage + i}
						{@const fullText = text(s.description ?? s.objective_text)}
						{@const isExpanded = expandedRows.has(globalIndex)}
						{@const needsButton = textHeights.get(globalIndex) ?? false}

						<tr class="border-b align-top hover:bg-gray-50">
							<td class="p-3 font-semibold whitespace-nowrap text-[#a51d36]">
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

								<!-- Only show button if content overflows -->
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
		<!-- COURSES TABLE -->
		<div class="overflow-hidden rounded-lg bg-white shadow">
			<table class="w-full table-fixed border-collapse">
				<thead class="bg-[#a51d36] text-white">
					<tr>
						<th class="w-[10rem] p-3 text-left">Course Code</th>
						<th class="p-3 text-left">Course Name</th>
						<th class="w-[10rem] p-3 text-left">Semester</th>
						<th class="w-[18rem] p-3 text-left">Linked Standards</th>
						<th class="w-[18rem] p-3 text-left">
							<div class="flex items-center justify-between gap-2">
								<span>Objectives</span>
								<div class="flex items-center gap-1 text-xs font-normal">
									<label for="tooltip-limit" class="text-white/80">Hover preview up to:</label>
									<select
										id="tooltip-limit"
										bind:value={objectivesTooltipLimit}
										class="rounded border border-gray-300 px-1.5 py-0.5 text-xs text-gray-800 focus:ring-1 focus:ring-white focus:outline-none"
									>
										<option value={3}>3</option>
										<option value={5}>5</option>
										<option value={10}>10</option>
										<option value={15}>15</option>
										<option value={null}>All</option>
									</select>
								</div>
							</div>
						</th>
					</tr>
				</thead>
				<tbody>
					{#each paginatedCourses as c, i}
						{@const courseIndex = (currentPage - 1) * itemsPerPage + i}
						{@const isObjectivesExpanded = expandedObjectives.has(courseIndex)}
						<!-- When objectivesTooltipLimit is null, always use tooltip mode (no limit). Otherwise, use tooltip if objectives count is within limit. -->
						{@const useTooltip =
							objectivesTooltipLimit === null || c.objectives?.length <= objectivesTooltipLimit}
						{@const isTooltipOpen = openTooltipIndex === courseIndex}
						<tr class="border-b align-top hover:bg-gray-50">
							<td class="p-3 font-semibold text-[#a51d36]">
								{text(c.code ?? c.course_code)}
							</td>

							<td class="p-3">{text(c.name ?? c.course_name)}</td>

							<td class="p-3">{text(c.semester)}</td>

							<td class="p-3">
								{arrList(c.linked_standards)}
							</td>

							<td class="p-3 text-sm text-gray-800">
								{#if Array.isArray(c.objectives) && c.objectives.length}
									{#if c.objectives.length === 1}
										<!-- Single objective: just show it -->
										{preview(getObjectiveText(c.objectives[0]))}
									{:else if useTooltip}
										<!-- Small list: show first + tooltip for rest -->
										{preview(getObjectiveText(c.objectives[0]))}
										<span class="tooltip-wrapper" class:tooltip-open={isTooltipOpen}>
											<button
												type="button"
												class="ml-1 cursor-pointer text-gray-500 hover:text-[#a51d36] hover:underline"
												aria-label="Show all {c.objectives.length} objectives"
												aria-expanded={isTooltipOpen}
												on:click={() => toggleTooltip(courseIndex)}
												on:keydown={(e) => handleTooltipKeydown(e, courseIndex)}
											>
												(+{c.objectives.length - 1} more)
											</button>
											<div class="tooltip-content" role="tooltip">
												<ul class="list-disc space-y-1 pl-4">
													{#each c.objectives.slice(1) as obj}
														<li>{preview(getObjectiveText(obj), 150)}</li>
													{/each}
												</ul>
											</div>
										</span>
									{:else}
										<!-- Large list: use expand/collapse -->
										{#if isObjectivesExpanded}
											<ul class="list-disc space-y-1 pl-4">
												{#each c.objectives as obj}
													<li>{getObjectiveText(obj)}</li>
												{/each}
											</ul>
											<button
												type="button"
												class="mt-2 inline-flex items-center gap-1 text-xs text-[#a51d36] hover:underline"
												on:click={() => toggleObjectivesExpand(courseIndex)}
											>
												<span>▲</span> Show less
											</button>
										{:else}
											{preview(getObjectiveText(c.objectives[0]))}
											<button
												type="button"
												class="ml-1 inline-flex items-center gap-1 text-xs text-[#a51d36] hover:underline"
												on:click={() => toggleObjectivesExpand(courseIndex)}
											>
												<span>▼</span> (+{c.objectives.length - 1} more)
											</button>
										{/if}
									{/if}
								{:else}
									—
								{/if}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>

			{#if !courses?.length}
				<p class="py-4 text-center text-gray-500">No courses found.</p>
			{/if}
		</div>

		{#if courses.length > 0}
			<Pagination totalItems={courses.length} bind:currentPage bind:itemsPerPage />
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

	/* Tooltip styles */
	.tooltip-wrapper {
		position: relative;
		display: inline;
	}

	.tooltip-content {
		visibility: hidden;
		opacity: 0;
		position: absolute;
		left: 50%;
		top: 100%;
		transform: translateX(-50%);
		z-index: 50;
		min-width: 250px;
		max-width: 400px;
		padding: 0.75rem;
		background: white;
		border: 1px solid #e5e7eb;
		border-radius: 0.5rem;
		box-shadow:
			0 10px 15px -3px rgba(0, 0, 0, 0.1),
			0 4px 6px -2px rgba(0, 0, 0, 0.05);
		font-size: 0.875rem;
		color: #374151;
		transition:
			opacity 0.2s ease,
			visibility 0.2s ease;
	}

	.tooltip-wrapper:hover .tooltip-content,
	.tooltip-wrapper:focus-within .tooltip-content,
	.tooltip-wrapper.tooltip-open .tooltip-content {
		visibility: visible;
		opacity: 1;
	}
</style>
