<!--
  StandardsMapping.svelte — Bidirectional Course↔Standard Mapping Visualizer

  Shows the relationship between courses and CAPTE accreditation standards
  from two perspectives:
  - "By Course" tab: each course row expands to show linked standard chips
  - "By Standard" tab: standards grouped by section (7A-7D), each expanding
    to show which courses reference it

  Data sources: /courses, /capte_standards_v2, /client_mappings (three parallel fetches)

  Key derived state:
  - standardToCourses: inverted index Map<standardCode, Set<courseCode>>
  - courseToStandards: forward index Map<courseCode, Set<standardCode>>
  - summary: aggregate counts (total, mapped, unmapped for both sides)
  - standardsByGroup: standards bucketed by CAPTE section prefix (7A, 7B, 7C, 7D)

  Coverage visualization uses color-coded badges and progress bars.
  Integrates KeyAlertsPanel as a toggleable popup overlay.
-->
<script lang="ts">
	import './admin.css';
	import { fetchFromAPI } from '$lib/api';
	import KeyAlertsPanel from './KeyAlertsPanel.svelte';


	// --- Types ---
	interface Course {
		id: string;
		CourseID?: string;
		CourseName?: string;
		Timeline?: string;
		Objectives?: Array<{
			Description?: string;
			BloomsLevel?: string[];
			CAPTEStandards?: string[];
		}>;
		importedAt?: string;
	}

	interface Standard {
		id: string;
		objective_code?: string;
		objective_text?: string;
		year?: string;
	}

	interface ClientMapping {
		id: string;
		CourseID?: string;
		CourseName?: string;
		Objectives?: Array<{
			Description?: string;
			BloomsLevel?: string[];
			CAPTEStandards?: string[];
		}>;
	}

	// --- State ---
	let courses = $state<Course[]>([]);
	let standards = $state<Standard[]>([]);
	let clientMappings = $state<ClientMapping[]>([]);
	let loading = $state(true);
	let error = $state('');
	let viewMode = $state<'course' | 'standard'>('course');
	let expandedId = $state<string | null>(null);
	let searchQuery = $state('');
	let showKeyAlerts = $state(false);


	// --- Derived ---

	// Inverted index: for each standard code, tracks which courses reference it.
	// Built by scanning all client_mappings → Objectives → CAPTEStandards arrays.
	let standardToCourses = $derived.by(() => {
		const map = new Map<string, Set<string>>();
		for (const cm of clientMappings) {
			const courseCode = cm.CourseID ?? cm.id;
			if (cm.Objectives) {
				for (const obj of cm.Objectives) {
					if (obj.CAPTEStandards) {
						for (const std of obj.CAPTEStandards) {
							if (!map.has(std)) map.set(std, new Set());
							map.get(std)!.add(courseCode);
						}
					}
				}
			}
		}
		return map;
	});

	// Build course -> standards from client_mappings (richer than courses.linked_standards)
	let courseToStandards = $derived.by(() => {
		const map = new Map<string, Set<string>>();
		for (const cm of clientMappings) {
			const courseCode = cm.CourseID ?? cm.id;
			if (!map.has(courseCode)) map.set(courseCode, new Set());
			if (cm.Objectives) {
				for (const obj of cm.Objectives) {
					if (obj.CAPTEStandards) {
						for (const std of obj.CAPTEStandards) {
							map.get(courseCode)!.add(std);
						}
					}
				}
			}
		}
		return map;
	});

	// Summary stats
	let summary = $derived.by(() => {
		const totalCourses = courses.length;
		const totalStandards = standards.filter((s) => (s.id ?? s.objective_code ?? '').startsWith('7')).length;
		const mappedCourses = Array.from(courseToStandards.entries()).filter(([, stds]) => stds.size > 0).length;
		const mappedStandards = standardToCourses.size;
		const totalMappings = Array.from(courseToStandards.values()).reduce((sum, s) => sum + s.size, 0);
		return {
			totalCourses,
			totalStandards,
			mappedCourses,
			unmappedCourses: totalCourses - mappedCourses,
			mappedStandards,
			unmappedStandards: totalStandards - mappedStandards,
			totalMappings
		};
	});

	// Group standards by prefix (7A, 7B, 7C, 7D)
	let standardsByGroup = $derived.by(() => {
		const groups = new Map<string, Standard[]>();
		const filtered = standards.filter((s) => {
			const code = (s.id ?? s.objective_code ?? '').toUpperCase();
			if (!code.startsWith('7')) return false;
			if (!searchQuery) return true;
			const q = searchQuery.toLowerCase();
			return (
				code.toLowerCase().includes(q) ||
				(s.objective_text ?? '').toLowerCase().includes(q)
			);
		});
		for (const s of filtered) {
			const code = (s.id ?? s.objective_code ?? '').toUpperCase();
			// Extract group: "7A", "7B", "7C", "7D" from codes like "7A.01", "7B1", "7D1C4"
			const match = code.match(/^(7[A-D])/);
			const group = match ? match[1] : '7-Other';
			if (!groups.has(group)) groups.set(group, []);
			groups.get(group)!.push(s);
		}
		return groups;
	});

	// Filtered courses
	let filteredCourses = $derived.by(() => {
		if (!searchQuery) return courses;
		const q = searchQuery.toLowerCase();
		return courses.filter((c) => {
			const code = (c.CourseID ?? '').toLowerCase();
			const name = (c.CourseName ?? '').toLowerCase();
			return code.includes(q) || name.includes(q);
		});
	});

	// --- Actions ---

	async function loadData() {
		loading = true;
		error = '';
		try {
			const [coursesData, standardsData, mappingsData] = await Promise.all([
				fetchFromAPI<any[]>('/courses'),
				fetchFromAPI<Standard[]>('/capte_standards_v2'),
				fetchFromAPI<any[]>('/client_mappings')
			]);
			courses = Array.isArray(coursesData) ? coursesData.map((c: any) => ({
				...c,
				code: c.CourseID ?? c.code,
				name: c.CourseName ?? c.name
			})) : [];
			standards = Array.isArray(standardsData) ? standardsData : [];
			clientMappings = Array.isArray(mappingsData) ? mappingsData.map((cm: any) => ({
				...cm,
				Objectives: cm.Objectives
					? (Array.isArray(cm.Objectives) ? cm.Objectives : Object.values(cm.Objectives))
					: []
			})) : [];
		} catch (e: any) {
			error = e?.message ?? 'Failed to load mapping data';
		} finally {
			loading = false;
		}
	}

	function toggleExpand(id: string) {
		expandedId = expandedId === id ? null : id;
	}

	function getCoverageClass(count: number, total: number): string {
		if (count === 0) return 'coverage-none';
		const pct = total > 0 ? count / total : 0;
		if (pct >= 0.5) return 'coverage-good';
		return 'coverage-low';
	}

	function getStandardDescription(code: string): string {
		const s = standards.find(
			(s) => s.objective_code === code || s.id === code
		);
		return s ? (s.objective_text ?? '') : '';
	}

	function getCourseName(code: string): string {
		const c = courses.find(
			(c) => c.CourseID === code || c.id === code
		);
		return c ? (c.CourseName ?? code) : code;
	}

	// Load on mount
	$effect(() => {
		loadData();
	});
</script>

<div class="admin-card standards-mapping">
	<!-- Header -->
	<div class="admin-header-simple">
		<div>
			<h2>Standards Mapping</h2>
			<p class="admin-subtitle-dark">Course-to-CAPTE standard bidirectional mapping</p>
		</div>
		<div class="header-actions">
			<button class="refresh-btn" onclick={loadData} disabled={loading}>
				<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<path stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
				</svg>
				Refresh
			</button>
			<button
				class="refresh-btn"
				onclick={() => showKeyAlerts = !showKeyAlerts}
				class:active={showKeyAlerts}
			>
				<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<path stroke-linecap="round" stroke-linejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
				</svg>
				{showKeyAlerts ? "Hide" : "Show"} Alerts
			</button>
		</div>
	</div>

	{#if loading}
		<div class="loading">
			<div class="spinner"></div>
			<p>Loading mapping data...</p>
		</div>
	{:else if error}
		<div class="error">
			<p>{error}</p>
			<button class="btn btn-primary btn-sm" onclick={loadData}>Retry</button>
		</div>
	{:else}
		<!-- Summary Bar -->
		<div class="summary-bar">
			<div class="summary-stat">
				<span class="summary-value">{summary.totalCourses}</span>
				<span class="summary-label">Courses</span>
			</div>
			<div class="summary-stat">
				<span class="summary-value">{summary.totalStandards}</span>
				<span class="summary-label">Standards</span>
			</div>
			<div class="summary-stat">
				<span class="summary-value">{summary.totalMappings}</span>
				<span class="summary-label">Mappings</span>
			</div>
			<div class="summary-stat" class:warning={summary.unmappedCourses > 0}>
				<span class="summary-value">{summary.unmappedCourses}</span>
				<span class="summary-label">Unmapped Courses</span>
			</div>
			<div class="summary-stat" class:warning={summary.unmappedStandards > 0}>
				<span class="summary-value">{summary.unmappedStandards}</span>
				<span class="summary-label">Unmapped Standards</span>
			</div>
		</div>

		<!-- View Toggle + Search -->
		<div class="admin-controls">
			<div class="admin-controls-left">
				<div class="tabs">
					<button
						class="tab"
						class:active={viewMode === 'course'}
						onclick={() => { viewMode = 'course'; expandedId = null; }}
					>
						By Course
					</button>
					<button
						class="tab"
						class:active={viewMode === 'standard'}
						onclick={() => { viewMode = 'standard'; expandedId = null; }}
					>
						By Standard
					</button>
				</div>
			</div>
			<div class="admin-controls-right">
				<input
					type="text"
					class="search-input"
					placeholder="Search {viewMode === 'course' ? 'courses' : 'standards'}..."
					bind:value={searchQuery}
				/>
			</div>
		</div>

		<!-- By Course View -->
		{#if viewMode === 'course'}
			<div class="table-wrapper">
				<table class="admin-table">
					<thead>
						<tr>
							<th style="width: 140px;">Course Code</th>
							<th>Course Name</th>
							<th style="width: 100px;">Standards</th>
							<th style="width: 100px;">Coverage</th>
							<th style="width: 60px;"></th>
						</tr>
					</thead>
					<tbody>
						{#each filteredCourses as course}
							{@const code = course.CourseID ?? course.id}
							{@const stdSet = courseToStandards.get(code) ?? new Set()}
							{@const count = stdSet.size}
							{@const isExpanded = expandedId === code}
							<tr
								class="mapping-row"
								class:expanded={isExpanded}
								onclick={() => toggleExpand(code)}
							>
								<td class="code-cell">{code}</td>
								<td>{course.CourseName ?? '—'}</td>
								<td>
									<span class="metric-badge {getCoverageClass(count, 5)}">
										{count}
									</span>
								</td>
								<td>
									<div class="coverage-bar-container">
										<div
											class="coverage-bar {getCoverageClass(count, 5)}"
											style="width: {Math.min(count * 20, 100)}%"
										></div>
									</div>
								</td>
								<td>
									<span class="chevron" class:rotated={isExpanded}>&#9654;</span>
								</td>
							</tr>
							{#if isExpanded}
								<tr class="changes-row">
									<td colspan="5">
										<div class="expanded-content">
											{#if count === 0}
												<p class="empty-note">No CAPTE standards mapped to this course.</p>
											{:else}
												<div class="std-chips">
													{#each Array.from(stdSet).sort() as stdCode}
														{@const desc = getStandardDescription(stdCode)}
														<div class="std-chip">
															<span class="std-chip-code">{stdCode}</span>
															{#if desc}
																<span class="std-chip-desc">{desc.length > 120 ? desc.slice(0, 120) + '...' : desc}</span>
															{/if}
														</div>
													{/each}
												</div>
											{/if}
										</div>
									</td>
								</tr>
							{/if}
						{/each}
					</tbody>
				</table>
				{#if filteredCourses.length === 0}
					<div class="empty-state">No courses match your search.</div>
				{/if}
			</div>

		<!-- By Standard View -->
		{:else}
			<div class="table-wrapper">
				{#each Array.from(standardsByGroup.entries()).sort(([a], [b]) => a.localeCompare(b)) as [group, groupStandards]}
					<div class="group-section">
						<h3 class="group-header">Section {group}</h3>
						<table class="admin-table">
							<thead>
								<tr>
									<th style="width: 120px;">Code</th>
									<th>Description</th>
									<th style="width: 100px;">Courses</th>
									<th style="width: 60px;"></th>
								</tr>
							</thead>
							<tbody>
								{#each groupStandards as std}
									{@const code = std.id ?? std.objective_code ?? ''}
									{@const linkedCourses = standardToCourses.get(code) ?? new Set()}
									{@const isExpanded = expandedId === code}
									{@const text = std.objective_text ?? std.description ?? std.text ?? ''}
									<tr
										class="mapping-row"
										class:expanded={isExpanded}
										onclick={() => toggleExpand(code)}
									>
										<td class="code-cell">{code}</td>
										<td class="description-cell">
											{text.length > 150 ? text.slice(0, 150) + '...' : text}
										</td>
										<td>
											<span class="metric-badge {linkedCourses.size > 0 ? 'badge-primary' : 'badge-warning'}">
												{linkedCourses.size}
											</span>
										</td>
										<td>
											<span class="chevron" class:rotated={isExpanded}>&#9654;</span>
										</td>
									</tr>
									{#if isExpanded}
										<tr class="changes-row">
											<td colspan="4">
												<div class="expanded-content">
													{#if linkedCourses.size === 0}
														<p class="empty-note">No courses currently reference this standard.</p>
													{:else}
														<div class="course-chips">
															{#each Array.from(linkedCourses).sort() as courseCode}
																<span class="course-chip">
																	<strong>{courseCode}</strong> — {getCourseName(courseCode)}
																</span>
															{/each}
														</div>
													{/if}
												</div>
											</td>
										</tr>
									{/if}
								{/each}
							</tbody>
						</table>
					</div>
				{/each}
				{#if standardsByGroup.size === 0}
					<div class="empty-state">No standards match your search.</div>
				{/if}
			</div>
		{/if}

		<!-- Footer -->
		<div class="footer">
			<span>
				<strong>{summary.mappedCourses}</strong> of {summary.totalCourses} courses mapped
			</span>
			<span>
				<strong>{summary.mappedStandards}</strong> of {summary.totalStandards} standards referenced
			</span>
		</div>
	{/if}
</div>

<style>
	.standards-mapping {
		margin-bottom: 2rem;
	}

	/* Summary Bar */
	.summary-bar {
		display: flex;
		gap: 1px;
		background: var(--admin-gray-200);
		border-bottom: 1px solid var(--admin-gray-200);
	}

	.summary-stat {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		padding: 1rem;
		background: var(--admin-white);
	}

	.summary-stat.warning {
		background: #fffbeb;
	}

	.summary-value {
		font-size: 1.5rem;
		font-weight: 700;
		color: var(--admin-gray-900);
	}

	.summary-stat.warning .summary-value {
		color: var(--admin-warning-dark);
	}

	.summary-label {
		font-size: var(--admin-font-sm);
		color: var(--admin-gray-500);
		margin-top: 0.25rem;
	}

	/* Mapping Row */
	.mapping-row {
		cursor: pointer;
	}

	.mapping-row.expanded {
		background: var(--admin-primary-bg-soft) !important;
	}

	/* Coverage Bar */
	.coverage-bar-container {
		width: 100%;
		height: 6px;
		background: var(--admin-gray-200);
		border-radius: 3px;
		overflow: hidden;
	}

	.coverage-bar {
		height: 100%;
		border-radius: 3px;
		transition: width 0.3s ease;
	}

	.coverage-bar.coverage-good {
		background: var(--admin-success);
	}

	.coverage-bar.coverage-low {
		background: var(--admin-warning);
	}

	.coverage-bar.coverage-none {
		background: var(--admin-danger);
		width: 3% !important;
	}

	/* Coverage metric badge colors */
	.metric-badge.coverage-good {
		background: var(--admin-success-bg);
		color: var(--admin-success-dark);
		border-color: var(--admin-success);
	}

	.metric-badge.coverage-low {
		background: var(--admin-warning-bg);
		color: var(--admin-warning-dark);
		border-color: var(--admin-warning);
	}

	.metric-badge.coverage-none {
		background: var(--admin-danger-bg);
		color: var(--admin-danger-dark);
		border-color: var(--admin-danger);
	}

	/* Expanded Content */
	.expanded-content {
		padding: 1rem 1.5rem;
	}

	.empty-note {
		color: var(--admin-gray-500);
		font-style: italic;
		margin: 0;
	}

	/* Standard Chips */
	.std-chips {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}

	.std-chip {
		display: flex;
		align-items: baseline;
		gap: 0.75rem;
		padding: 0.5rem 0.75rem;
		background: var(--admin-gray-50);
		border: 1px solid var(--admin-gray-200);
		border-radius: var(--admin-radius-md);
	}

	.std-chip-code {
		font-family: monospace;
		font-weight: 600;
		color: var(--admin-primary);
		white-space: nowrap;
		font-size: var(--admin-font-sm);
	}

	.std-chip-desc {
		font-size: var(--admin-font-sm);
		color: var(--admin-gray-600);
		line-height: 1.4;
	}

	/* Course Chips */
	.course-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.course-chip {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		padding: 0.375rem 0.75rem;
		background: var(--admin-primary-bg);
		color: var(--admin-primary-darker);
		border-radius: var(--admin-radius-full);
		font-size: var(--admin-font-sm);
	}

	/* Group Section */
	.group-section {
		margin-bottom: 1.5rem;
	}

	.group-header {
		font-size: var(--admin-font-lg);
		font-weight: 700;
		color: var(--admin-gray-800);
		padding: 0.75rem 0;
		margin: 0;
		border-bottom: 2px solid var(--admin-primary);
	}

	/* Responsive */
	@media (max-width: 768px) {
		.summary-bar {
			flex-wrap: wrap;
		}

		.summary-stat {
			min-width: calc(50% - 1px);
		}

		.std-chip {
			flex-direction: column;
			gap: 0.25rem;
		}
	}
</style>

<!-- KeyAlerts Panel -->
<KeyAlertsPanel
	courses={courses}
	standards={standards}
	isOpen={showKeyAlerts}
	onClose={() => showKeyAlerts = false}
	position="popup"
/>
