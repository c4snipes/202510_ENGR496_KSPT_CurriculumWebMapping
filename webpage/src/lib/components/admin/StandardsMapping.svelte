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
	import { fetchFromAPI, API_BASE } from '$lib/api';
	import { authStore } from '$lib/stores/auth';
	import KeyAlertsPanel from './KeyAlertsPanel.svelte';
	import { untrack } from 'svelte';
	import type { CAPTEStandard, Course, ClientMapping } from '$lib/types';

	// --- State ---
	let courses = $state<Course[]>([]);
	let standards = $state<CAPTEStandard[]>([]);
	let clientMappings = $state<ClientMapping[]>([]);
	let loading = $state(true);
	let error = $state('');
	let viewMode = $state<'course' | 'standard'>('course');
	let expandedId = $state<string | null>(null);
	let searchQuery = $state('');
	let showKeyAlerts = $state(false);

	// --- Editor State ---
	let editingCourseId = $state<string | null>(null);
	let editStandards = $state<Set<string>>(new Set());
	let editSearchQuery = $state('');
	let saving = $state(false);
	let saveError = $state('');
	let saveSuccess = $state('');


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
		const groups = new Map<string, CAPTEStandard[]>();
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

	// --- Editor Derived ---
	let filteredEditStandards = $derived.by(() => {
		const series7 = standards.filter((s) => {
			const code = (s.id ?? s.objective_code ?? '').toUpperCase();
			return code.startsWith('7');
		});
		if (!editSearchQuery) return series7;
		const q = editSearchQuery.toLowerCase();
		return series7.filter((s) => {
			const code = (s.id ?? s.objective_code ?? '').toLowerCase();
			const text = (s.objective_text ?? '').toLowerCase();
			return code.includes(q) || text.includes(q);
		});
	});

	let editStandardsByGroup = $derived.by(() => {
		const groups = new Map<string, CAPTEStandard[]>();
		for (const s of filteredEditStandards) {
			const code = (s.id ?? s.objective_code ?? '').toUpperCase();
			const match = code.match(/^(7[A-D])/);
			const group = match ? match[1] : '7-Other';
			if (!groups.has(group)) groups.set(group, []);
			groups.get(group)!.push(s);
		}
		return groups;
	});

	// --- Editor Actions ---

	function startEditing(courseCode: string) {
		editingCourseId = courseCode;
		editSearchQuery = '';
		saveError = '';
		saveSuccess = '';
		// Load current standards into editable set
		const currentStds = courseToStandards.get(courseCode) ?? new Set();
		editStandards = new Set(currentStds);
	}

	function cancelEditing() {
		editingCourseId = null;
		editStandards = new Set();
		editSearchQuery = '';
		saveError = '';
	}

	function toggleEditStandard(stdCode: string) {
		const next = new Set(editStandards);
		if (next.has(stdCode)) {
			next.delete(stdCode);
		} else {
			next.add(stdCode);
		}
		editStandards = next;
	}

	async function saveMapping() {
		if (!editingCourseId) return;

		const token = $authStore.token;
		if (!token) {
			saveError = 'Not authenticated. Please sign in again.';
			return;
		}

		saving = true;
		saveError = '';
		saveSuccess = '';

		try {
			// Group selected standards by CAPTE section (7A, 7B, 7C, 7D)
			// so each objective contains related standards rather than one per standard
			const grouped = new Map<string, string[]>();
			for (const stdCode of Array.from(editStandards).sort()) {
				const match = stdCode.toUpperCase().match(/^(7[A-D])/);
				const section = match ? match[1] : '7-Other';
				if (!grouped.has(section)) grouped.set(section, []);
				grouped.get(section)!.push(stdCode);
			}
			const objectives = Array.from(grouped.entries())
				.sort(([a], [b]) => a.localeCompare(b))
				.map(([section, codes]) => ({
					Description: `Section ${section} Standards`,
					CAPTEStandards: codes
				}));

			// Find existing client mapping for this course
			const existing = clientMappings.find(
				(cm) => (cm.CourseID ?? cm.id) === editingCourseId
			);

			const course = courses.find(
				(c) => (c.CourseID ?? c.id) === editingCourseId
			);

			if (existing) {
				// UPDATE existing mapping
				await fetch(`${API_BASE}/client_mappings/${existing.id}`, {
					method: 'PUT',
					headers: {
						'Content-Type': 'application/json',
						Authorization: `Bearer ${token}`
					},
					body: JSON.stringify({ Objectives: objectives })
				}).then((r) => {
					if (!r.ok) throw new Error(`HTTP ${r.status}`);
					return r.json();
				});
			} else {
				// CREATE new mapping
				await fetch(`${API_BASE}/client_mappings`, {
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						Authorization: `Bearer ${token}`
					},
					body: JSON.stringify({
						CourseID: editingCourseId,
						CourseName: course?.CourseName ?? null,
						Objectives: objectives
					})
				}).then((r) => {
					if (!r.ok) throw new Error(`HTTP ${r.status}`);
					return r.json();
				});
			}

			saveSuccess = 'Mapping saved successfully!';
			setTimeout(() => { saveSuccess = ''; }, 3000);

			// Reload data to reflect changes
			await loadData();
			editingCourseId = null;
			editStandards = new Set();
		} catch (e: unknown) {
			saveError = e instanceof Error ? e.message : 'Failed to save mapping';
		} finally {
			saving = false;
		}
	}

	async function deleteMapping(courseCode: string) {
		const token = $authStore.token;
		if (!token) return;

		const existing = clientMappings.find(
			(cm) => (cm.CourseID ?? cm.id) === courseCode
		);
		if (!existing) return;

		if (!confirm(`Remove all standard mappings for ${courseCode}?`)) return;

		saving = true;
		try {
			const resp = await fetch(`${API_BASE}/client_mappings/${existing.id}`, {
				method: 'DELETE',
				headers: { Authorization: `Bearer ${token}` }
			});
			if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
			await loadData();
		} catch (e: unknown) {
			saveError = e instanceof Error ? e.message : 'Failed to delete';
		} finally {
			saving = false;
		}
	}

	// --- Actions ---

	async function loadData() {
		loading = true;
		error = '';
		try {
			const [coursesData, standardsData, mappingsData] = await Promise.all([
				fetchFromAPI<Record<string, unknown>[]>('/courses'),
				fetchFromAPI<CAPTEStandard[]>('/capte_standards_v2'),
				fetchFromAPI<Record<string, unknown>[]>('/client_mappings')
			]);
			courses = Array.isArray(coursesData) ? coursesData.map((c) => ({
				id: String(c.id ?? ''),
				CourseID: String(c.CourseID ?? c.code ?? c.course_code ?? ''),
				CourseName: String(c.CourseName ?? c.name ?? c.course_name ?? ''),
				Timeline: String(c.Timeline ?? c.semester ?? ''),
				year: Number(c.year ?? 0),
				Objectives: Array.isArray(c.Objectives) ? c.Objectives
					: (c.Objectives ? Object.values(c.Objectives as object) : (c.objectives as Course['Objectives'] ?? []))
			})) : [];
			standards = Array.isArray(standardsData) ? standardsData : [];
			clientMappings = Array.isArray(mappingsData) ? mappingsData.map((cm) => ({
				id: String(cm.id ?? ''),
				CourseID: cm.CourseID != null ? String(cm.CourseID) : undefined,
				CourseName: cm.CourseName != null ? String(cm.CourseName) : undefined,
				Objectives: Array.isArray(cm.Objectives) ? cm.Objectives
					: (cm.Objectives ? Object.values(cm.Objectives as object) : [])
			})) : [];
		} catch (e: unknown) {
			error = e instanceof Error ? e.message : 'Failed to load mapping data';
		} finally {
			loading = false;
		}
	}

	function toggleMappingRow(id: string) {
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

	// Load on mount (untrack prevents re-triggering if loadData reads reactive state)
	$effect(() => {
		void untrack(() => loadData());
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

	{#if saveSuccess}
		<div class="success-message">{saveSuccess}</div>
	{/if}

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
								onclick={() => toggleMappingRow(code)}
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
											{#if editingCourseId === code}
												<!-- Mapping Editor -->
												<div class="editor-section">
													<div class="editor-header">
														<h4>Edit Standards for {code}</h4>
														<span class="edit-count">{editStandards.size} selected</span>
													</div>

													{#if saveError}
														<div class="alert-error">{saveError}</div>
													{/if}

													<input
														type="text"
														class="search-input editor-search"
														placeholder="Filter standards..."
														bind:value={editSearchQuery}
														onclick={(e) => e.stopPropagation()}
													/>

													<div class="editor-groups">
														{#each Array.from(editStandardsByGroup.entries()).sort(([a], [b]) => a.localeCompare(b)) as [group, groupStds]}
															<div class="editor-group">
																<span class="editor-group-label">{group}</span>
																<div class="editor-chips">
																	{#each groupStds as std}
																		{@const stdCode = std.id ?? std.objective_code ?? ''}
																		{@const selected = editStandards.has(stdCode)}
																		<button
																			type="button"
																			class="editor-chip"
																			class:selected
																			onclick={(e) => { e.stopPropagation(); toggleEditStandard(stdCode); }}
																			title={std.objective_text ?? ''}
																		>
																			{stdCode}
																		</button>
																	{/each}
																</div>
															</div>
														{/each}
													</div>

													<div class="editor-actions">
														<button class="btn btn-primary btn-sm" onclick={(e) => { e.stopPropagation(); saveMapping(); }} disabled={saving}>
															{saving ? 'Saving...' : 'Save Mapping'}
														</button>
														<button class="btn btn-secondary btn-sm" onclick={(e) => { e.stopPropagation(); cancelEditing(); }} disabled={saving}>
															Cancel
														</button>
													</div>
												</div>
											{:else}
												<!-- Read-only view with edit button -->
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

												{#if $authStore.role === 'admin'}
													<div class="expanded-actions">
														<button class="btn btn-primary btn-sm" onclick={(e) => { e.stopPropagation(); startEditing(code); }}>
															Edit Mappings
														</button>
														{#if count > 0}
															<button class="btn btn-danger btn-sm" onclick={(e) => { e.stopPropagation(); deleteMapping(code); }} disabled={saving}>
																Remove All
															</button>
														{/if}
													</div>
												{/if}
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
									{@const text = std.objective_text ?? std.description ?? ''}
									<tr
										class="mapping-row"
										class:expanded={isExpanded}
										onclick={() => toggleMappingRow(code)}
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

	/* Editor Section */
	.editor-section {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.editor-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.editor-header h4 {
		margin: 0;
		font-size: var(--admin-font-base);
		font-weight: 600;
		color: var(--admin-gray-900);
	}

	.edit-count {
		font-size: var(--admin-font-sm);
		color: var(--admin-primary);
		font-weight: 600;
		background: var(--admin-primary-bg);
		padding: 0.2rem 0.6rem;
		border-radius: var(--admin-radius-full);
	}

	.editor-search {
		max-width: 300px;
	}

	.editor-groups {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		max-height: 320px;
		overflow-y: auto;
		padding-right: 0.25rem;
	}

	.editor-group {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}

	.editor-group-label {
		font-size: var(--admin-font-sm);
		font-weight: 700;
		color: var(--admin-gray-700);
		text-transform: uppercase;
		letter-spacing: 0.03em;
	}

	.editor-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
	}

	.editor-chip {
		display: inline-flex;
		align-items: center;
		padding: 0.3rem 0.6rem;
		border: 1px solid var(--admin-gray-300);
		border-radius: var(--admin-radius-full);
		font-size: var(--admin-font-sm);
		font-family: monospace;
		font-weight: 500;
		color: var(--admin-gray-600);
		background: var(--admin-white);
		cursor: pointer;
		transition: all 0.15s ease;
	}

	.editor-chip:hover {
		border-color: var(--admin-primary);
		color: var(--admin-primary);
		background: var(--admin-primary-bg-soft);
	}

	.editor-chip.selected {
		background: var(--admin-primary);
		color: var(--admin-white);
		border-color: var(--admin-primary);
	}

	.editor-chip.selected:hover {
		background: var(--admin-primary-dark);
		border-color: var(--admin-primary-dark);
		color: var(--admin-white);
	}

	.editor-actions {
		display: flex;
		gap: 0.5rem;
		padding-top: 0.5rem;
		border-top: 1px solid var(--admin-gray-200);
	}

	.expanded-actions {
		display: flex;
		gap: 0.5rem;
		margin-top: 0.75rem;
		padding-top: 0.75rem;
		border-top: 1px solid var(--admin-gray-200);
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

		.editor-groups {
			max-height: 240px;
		}

		.editor-search {
			max-width: 100%;
		}
	}
</style>

<!-- KeyAlerts Panel -->
<KeyAlertsPanel
	courses={courses}
	standards={standards}
	clientMappings={clientMappings}
	isOpen={showKeyAlerts}
	onClose={() => showKeyAlerts = false}
	position="popup"
/>
