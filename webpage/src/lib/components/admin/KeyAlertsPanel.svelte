<!--
 * KeyAlertsPanel.svelte
 * Sidebar showing coverage alerts and metrics
 * Uses metricsEngine for consistent threshold logic with DataEditor row coloring
 -->
<script lang="ts">
	import './admin.css';
	import { untrack } from 'svelte';
	import { onMount } from 'svelte';
	import { fetchFromAPI } from '$lib/api';
	import MiniChart from '$lib/components/MiniChart.svelte';
	import {
		computeMetrics,
		DEFAULT_THRESHOLDS,
		TONE_COLORS,
		TONE_SOFT,
		TONE_BG,
		toArray,
		type Thresholds,
		type AlertTone
	} from '$lib/utils/metricsEngine';
	import { getThresholds, updateThresholds, resetThresholds } from '$lib/stores/thresholds.svelte';

	interface Props {
		courses?: any[];
		standards?: any[];
		clientMappings?: any[];
		isOpen?: boolean;
		onClose?: () => void;
		customThresholds?: Partial<Thresholds> | null;
		sidebarWidth?: number;
		onNavigateToItem?: (type: 'course' | 'standard', code: string) => void;
	}

	let {
		courses = [],
		standards = [],
		clientMappings = [],
		isOpen = false,
		onClose = () => {},
		customThresholds = null,
		sidebarWidth = $bindable(480),
		onNavigateToItem
	}: Props = $props();

	// Extract the course/standard code from a detail string like "PT 601: 4 standards" or "7A.01: used 5 times"
	function extractCode(detail: string): string {
		// All detail strings use "CODE: description" format — extract the code before the colon
		const colonIdx = detail.indexOf(':');
		return colonIdx >= 0 ? detail.slice(0, colonIdx).trim() : detail.trim();
	}

	// Internal state for self-fetched data (when used standalone with no props)
	let selfCourses = $state<any[]>([]);
	let selfStandards = $state<any[]>([]);
	let selfClientMappings = $state<any[]>([]);
	let selfLoading = $state(false);
	let selfError = $state('');

	// Use props if provided, otherwise use self-fetched data
	let activeCourses = $derived(courses.length ? courses : selfCourses);
	let activeStandards = $derived(standards.length ? standards : selfStandards);
	let activeClientMappings = $derived(clientMappings.length ? clientMappings : selfClientMappings);

	// Self-fetch data when no props are provided (e.g. standalone in admin alerts tab)
	onMount(async () => {
		if (courses.length === 0 && standards.length === 0) {
			selfLoading = true;
			try {
				const [coursesRes, standardsRes, mappingsRes] = await Promise.all([
					fetchFromAPI<any[]>('/courses'),
					fetchFromAPI<any[]>('/capte_standards_v2'),
					fetchFromAPI<any[]>('/client_mappings')
				]);
				selfCourses = Array.isArray(coursesRes) ? coursesRes.map((c: any) => ({
					...c,
					CourseID: c.CourseID ?? c.code ?? c.course_code,
					CourseName: c.CourseName ?? c.name ?? c.course_name,
					Objectives: c.Objectives
						? (Array.isArray(c.Objectives) ? c.Objectives : Object.values(c.Objectives))
						: []
				})) : [];
				selfStandards = Array.isArray(standardsRes) ? standardsRes : [];
				selfClientMappings = Array.isArray(mappingsRes) ? mappingsRes.map((cm: any) => ({
					...cm,
					Objectives: cm.Objectives
						? (Array.isArray(cm.Objectives) ? cm.Objectives : Object.values(cm.Objectives))
						: []
				})) : [];
			} catch (e: any) {
				selfError = e.message ?? 'Failed to load data';
			} finally {
				selfLoading = false;
			}
		}
	});

	// Build lookup from Client_Mappings for richer mapping data
	let clientMappingByCourse = $derived.by(() => {
		const map = new Map<string, any>();
		for (const cm of activeClientMappings) {
			const code = cm.CourseID ?? cm.id;
			map.set(code, cm);
		}
		return map;
	});


	// Set of valid CAPTE standard codes for filtering out junk/legacy entries
	let validStandardCodes = $derived(
		new Set(activeStandards.filter((s: any) => s.objective_code).map((s: any) => s.objective_code))
	);

	// Get linked standard count using Client_Mappings when available
	function getMappedLinkedCount(c: any): number {
		const code = c.CourseID ?? c.id;
		const cm = clientMappingByCourse.get(code);
		const objs: any[] = toArray(cm?.Objectives).length ? toArray(cm?.Objectives) : toArray(c.Objectives);
		const linkedStandards = new Set<string>();
		for (const obj of objs) {
			for (const std of toArray(obj?.CAPTEStandards)) {
				if (std && validStandardCodes.has(String(std))) linkedStandards.add(String(std));
			}
		}
		return linkedStandards.size;
	}

	// Use metricsEngine for consistent computation
	let metricsOutput = $derived.by(() => {
		const thresholds = customThresholds ?? getThresholds();
		return computeMetrics(activeCourses, activeStandards, thresholds, activeClientMappings);
	});

	// Build detail rows for each metric (for expandable cards)
	let detailedMetrics = $derived.by(() => {
		const t = metricsOutput.thresholds;
		const courseHighCount = Math.ceil((t.courseHighPercent / 100) * (metricsOutput.totalValidStandards || 1));
		const courseLowCount = Math.ceil((t.courseLowPercent / 100) * (metricsOutput.totalValidStandards || 1));
		const standardHighCount = Math.ceil((t.standardHighPercent / 100) * (metricsOutput.totalCourses || 1));

		// Build usage map for standards using Client_Mappings when available
		const usageMap = new Map<string, number>();
		for (const c of activeCourses) {
			const code = c.CourseID ?? c.id;
			const cm = clientMappingByCourse.get(code);
			const objs = toArray(cm?.Objectives).length ? toArray(cm?.Objectives) : toArray(c?.Objectives);
			const stdSet = new Set(objs.flatMap((o: any) => (o.CAPTEStandards || []).filter((s: string) => validStandardCodes.has(s))));
			for (const sid of stdSet) {
				usageMap.set(String(sid), (usageMap.get(String(sid)) ?? 0) + 1);
			}
		}

		return metricsOutput.metrics.map(metric => {
			let details: string[] = [];

			switch (metric.key) {
				case 'm1': { // Unlinked courses
					const items = activeCourses.filter(c => getMappedLinkedCount(c) === 0);
					details = items.map(c =>
						`${c.CourseID ?? c.id}: ${c.CourseName ?? 'Unnamed'}`
					);
					break;
				}
				case 'm2': { // Over-linked courses
					const items = activeCourses.filter(c => getMappedLinkedCount(c) > courseHighCount);
					details = items.map(c =>
						`${c.CourseID ?? c.id}: ${getMappedLinkedCount(c)} standards`
					);
					break;
				}
				case 'm3': { // Under-linked courses
					const items = activeCourses.filter(c => {
						const count = getMappedLinkedCount(c);
						return count > 0 && count < courseLowCount;
					});
					details = items.map(c =>
						`${c.CourseID ?? c.id}: ${getMappedLinkedCount(c)} standards`
					);
					break;
				}
				case 'm4': { // Over-used standards
					const items = activeStandards
						.filter(s => (usageMap.get(s.objective_code ?? '') ?? 0) > standardHighCount)
						.sort((a, b) =>
							(usageMap.get(b.objective_code ?? '') ?? 0) - (usageMap.get(a.objective_code ?? '') ?? 0)
						);
					details = items.map(s =>
						`${s.objective_code}: used ${usageMap.get(s.objective_code ?? '') ?? 0} times`
					);
					break;
				}
				case 'm5': { // Unused standards
					const items = activeStandards.filter(s =>
						(usageMap.get(s.objective_code ?? '') ?? 0) === 0
					);
					details = items.map(s =>
						s.objective_code ?? s.id ?? 'Unknown'
					);
					break;
				}
			}

			return { ...metric, details };
		});
	});

	let expandedMetric = $state<number | null>(null);
	let showThresholds = $state(false);
	let thresholdSaved = $state(false);

	let isResizing = $state(false);
	let resizeStartX = $state(0);
	let resizeStartWidth = $state(0);

	// Editable threshold values
	let courseHigh: number = $state(DEFAULT_THRESHOLDS.COURSE_HIGH_PERCENT);
	let courseLow: number = $state(DEFAULT_THRESHOLDS.COURSE_LOW_PERCENT);
	let standardHigh: number = $state(DEFAULT_THRESHOLDS.STANDARD_HIGH_PERCENT);
	let standardLow: number = $state(DEFAULT_THRESHOLDS.STANDARD_LOW_PERCENT);

	// Resolved threshold counts for display
	let courseHighCount = $derived(Math.ceil((courseHigh / 100) * (activeStandards.length || 1)));
	let courseLowCount = $derived(Math.ceil((courseLow / 100) * (activeStandards.length || 1)));
	let standardHighCount = $derived(Math.ceil((standardHigh / 100) * (activeCourses.length || 1)));

	// Load saved thresholds on mount
	$effect(() => {
		void untrack(() => {
			const custom = getThresholds();
			courseHigh = custom.courseHighPercent ?? DEFAULT_THRESHOLDS.COURSE_HIGH_PERCENT;
			courseLow = custom.courseLowPercent ?? DEFAULT_THRESHOLDS.COURSE_LOW_PERCENT;
			standardHigh = custom.standardHighPercent ?? DEFAULT_THRESHOLDS.STANDARD_HIGH_PERCENT;
			standardLow = custom.standardLowPercent ?? DEFAULT_THRESHOLDS.STANDARD_LOW_PERCENT;
		});
	});

	function handleSaveThresholds() {
		updateThresholds({
			courseHighPercent: courseHigh,
			courseLowPercent: courseLow,
			standardHighPercent: standardHigh,
			standardLowPercent: standardLow
		});
		thresholdSaved = true;
		setTimeout(() => thresholdSaved = false, 2000);
	}

	function handleResetThresholds() {
		resetThresholds();
		courseHigh = DEFAULT_THRESHOLDS.COURSE_HIGH_PERCENT;
		courseLow = DEFAULT_THRESHOLDS.COURSE_LOW_PERCENT;
		standardHigh = DEFAULT_THRESHOLDS.STANDARD_HIGH_PERCENT;
		standardLow = DEFAULT_THRESHOLDS.STANDARD_LOW_PERCENT;
		thresholdSaved = true;
		setTimeout(() => thresholdSaved = false, 2000);
	}

	function toggleMetric(index: number) {
		expandedMetric = expandedMetric === index ? null : index;
	}

	function toneToColor(tone: AlertTone): string {
		return TONE_COLORS[tone];
	}

	function handleResizeStart(e: MouseEvent) {
		isResizing = true;
		resizeStartX = e.clientX;
		resizeStartWidth = sidebarWidth;
		e.preventDefault();
	}

	$effect(() => {
		if (!isResizing) return;

		function onMouseMove(e: MouseEvent) {
			const delta = resizeStartX - e.clientX;
			const newWidth = Math.max(280, Math.min(window.innerWidth * 0.9, resizeStartWidth + delta));
			sidebarWidth = newWidth;
		}

		function onMouseUp() {
			isResizing = false;
		}

		window.addEventListener('mousemove', onMouseMove);
		window.addEventListener('mouseup', onMouseUp);

		return () => {
			window.removeEventListener('mousemove', onMouseMove);
			window.removeEventListener('mouseup', onMouseUp);
		};
	});
</script>

{#if isOpen}
	<div
		class="key-alerts-panel sidebar"
		class:open={isOpen}
		style="width: {sidebarWidth}px"
	>
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="resize-handle" onmousedown={handleResizeStart}>
			<svg class="grip-icon" viewBox="0 0 24 24" fill="currentColor">
				<circle cx="9" cy="8" r="1.5" />
				<circle cx="15" cy="8" r="1.5" />
				<circle cx="9" cy="12" r="1.5" />
				<circle cx="15" cy="12" r="1.5" />
				<circle cx="9" cy="16" r="1.5" />
				<circle cx="15" cy="16" r="1.5" />
			</svg>
		</div>
		<div class="panel-header">
			<div class="panel-title-section">
				<div class="panel-title">
					<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
						<path stroke-linecap="round" stroke-linejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
					</svg>
					<span>Coverage Alerts</span>
				</div>
				<p class="panel-description">Monitor course-standard mapping quality and identify coverage issues</p>
			</div>
			<button class="close-btn" onclick={onClose} aria-label="Close">
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
				</svg>
			</button>
		</div>

		{#if selfLoading}
			<div class="panel-content" style="display:flex;align-items:center;justify-content:center;padding:3rem;">
				<p style="color:#6b7280;font-size:0.875rem;">Loading data...</p>
			</div>
		{:else if selfError}
			<div class="panel-content" style="padding:1rem;">
				<p style="color:#ef4444;font-size:0.875rem;">{selfError}</p>
			</div>
		{:else}
		<div class="panel-content">
		{#if detailedMetrics.every(m => m.value === 0)}
			<div class="empty-state-small">
				<svg class="icon-lg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<path stroke-linecap="round" stroke-linejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
				</svg>
				<p>All courses properly mapped!</p>
			</div>
		{:else}
			<div class="metrics-list">
				{#each detailedMetrics as metric, i}
					{@const sidebarTotal = metric.key.startsWith('m4') || metric.key.startsWith('m5') ? metricsOutput.totalValidStandards : metricsOutput.totalCourses}
					<div class="metric-card" style="border-left-color: {TONE_SOFT[metric.tone]}; background: {TONE_BG[metric.tone]}">
						<button
							class="metric-header"
							onclick={() => toggleMetric(i)}
						>
							<div class="metric-info">
								<span
									class="metric-value"
									style="color: {toneToColor(metric.tone)}"
								>
									{metric.value}
								</span>
								<span class="metric-label">{metric.label}</span>
							</div>
							{#if metric.tone !== 'neutral'}
								<span class="tone-pill tone-{metric.tone}">{metric.tone}</span>
							{/if}
							{#if metric.details.length > 0}
								<svg
									class="chevron"
									class:rotated={expandedMetric === i}
									viewBox="0 0 24 24"
									fill="none"
									stroke="currentColor"
									stroke-width="2"
								>
									<path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
								</svg>
							{/if}
						</button>

						<div class="mini-chart-row">
							<MiniChart
								value={sidebarTotal - metric.value}
								total={sidebarTotal}
								tone={metric.tone}
							/>
						</div>

						{#if expandedMetric === i && metric.details.length > 0}
							<div class="metric-details">
								<p class="metric-subtitle">{metric.subtitle}</p>
								<ul>
									{#each metric.details as detail}
										<!-- svelte-ignore a11y_no_noninteractive_element_interactions a11y_click_events_have_key_events -->
										<li
											class:clickable={!!onNavigateToItem}
											onclick={() => {
												if (onNavigateToItem) {
													const type = (metric.key.startsWith('m4') || metric.key.startsWith('m5')) ? 'standard' : 'course';
													onNavigateToItem(type, extractCode(detail));
												}
											}}
										>{detail}</li>
									{/each}
								</ul>
							</div>
						{/if}
					</div>
				{/each}
			</div>
		{/if}

	<div class="threshold-section">
		<button class="threshold-toggle" onclick={() => showThresholds = !showThresholds}>
			<div class="threshold-toggle-content">
				<div class="threshold-toggle-title">
					<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
						<path stroke-linecap="round" stroke-linejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
						<path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
					</svg>
					<span>Alert Thresholds</span>
				</div>
				<p class="threshold-toggle-description">Customize what counts as over/under-linked</p>
			</div>
			<svg
				class="chevron-sm"
				class:rotated={showThresholds}
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="2"
			>
				<path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" />
			</svg>
		</button>

		{#if showThresholds}
			<div class="threshold-form">
				<div class="threshold-help">
					<svg class="help-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
						<circle cx="12" cy="12" r="10"/>
						<path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/>
						<line x1="12" y1="17" x2="12.01" y2="17"/>
					</svg>
					<p>Thresholds define what percentage of standards/courses trigger warnings. Lower values = stricter quality checks.</p>
				</div>

				<div class="threshold-group">
					<div class="threshold-group-header">
						<span class="threshold-group-label">Course Coverage</span>
						<span class="threshold-group-subtitle">How many standards should each course link to?</span>
					</div>
					<label class="threshold-row">
						<div class="threshold-label-group">
							<span class="threshold-label">Over-linked threshold</span>
							<span class="threshold-hint">Flag courses linked to more than this % of all standards</span>
						</div>
						<div class="threshold-input">
							<input type="number" bind:value={courseHigh} min={0} max={100} step={1} />
							<span class="threshold-unit">%</span>
						</div>
					</label>
					<p class="calculation">= courses linked to &gt;{courseHigh}% of standards ({courseHighCount}+ out of {activeStandards.length})</p>
					<label class="threshold-row">
						<div class="threshold-label-group">
							<span class="threshold-label">Under-linked threshold</span>
							<span class="threshold-hint">Flag courses linked to fewer than this % of all standards</span>
						</div>
						<div class="threshold-input">
							<input type="number" bind:value={courseLow} min={0} max={100} step={1} />
							<span class="threshold-unit">%</span>
						</div>
					</label>
					<p class="calculation">= courses linked to &lt;{courseLow}% of standards (fewer than {courseLowCount})</p>
				</div>

				<div class="threshold-group">
					<div class="threshold-group-header">
						<span class="threshold-group-label">Standard Usage</span>
						<span class="threshold-group-subtitle">How many courses should use each standard?</span>
					</div>
					<label class="threshold-row">
						<div class="threshold-label-group">
							<span class="threshold-label">Over-used threshold</span>
							<span class="threshold-hint">Flag standards used by more than this % of all courses</span>
						</div>
						<div class="threshold-input">
							<input type="number" bind:value={standardHigh} min={0} max={100} step={1} />
							<span class="threshold-unit">%</span>
						</div>
					</label>
					<p class="calculation">= standards used by &gt;{standardHigh}% of courses ({standardHighCount}+ out of {activeCourses.length})</p>
					<label class="threshold-row">
						<div class="threshold-label-group">
							<span class="threshold-label">Unused threshold</span>
							<span class="threshold-hint">Flag standards used by fewer than this % of all courses (typically 0)</span>
						</div>
						<div class="threshold-input">
							<input type="number" bind:value={standardLow} min={0} max={100} step={1} />
							<span class="threshold-unit">%</span>
						</div>
					</label>
				</div>

				<div class="threshold-actions">
					<button class="btn-save-threshold" onclick={handleSaveThresholds}>
						{#if thresholdSaved}
							<svg class="btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
								<polyline points="20 6 9 17 4 12"/>
							</svg>
							Saved!
						{:else}
							<svg class="btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
								<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/>
								<polyline points="17 21 17 13 7 13 7 21"/>
								<polyline points="7 3 7 8 15 8"/>
							</svg>
							Save Changes
						{/if}
					</button>
					<button class="btn-reset-threshold" onclick={handleResetThresholds}>
						<svg class="btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
							<polyline points="1 4 1 10 7 10"/>
							<path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>
						</svg>
						Reset to Defaults
					</button>
				</div>
			</div>
		{/if}
	</div>

	<div class="panel-footer">
		<div class="legend">
			<div class="legend-item">
				<span class="legend-dot" style="background: #ef4444"></span>
				<span>Critical</span>
			</div>
			<div class="legend-item">
				<span class="legend-dot" style="background: #f59e0b"></span>
				<span>Warning</span>
			</div>
			<div class="legend-item">
				<span class="legend-dot" style="background: #22c55e"></span>
				<span>Good</span>
			</div>
		</div>
		<p class="thresholds-note">Color cutoffs are fixed. Admin % thresholds control what gets counted, not when it turns red.</p>
		<table class="tone-thresholds">
			<thead>
				<tr>
					<th>Metric</th>
					<th style="color:#f59e0b">Yellow</th>
					<th style="color:#ef4444">Red</th>
				</tr>
			</thead>
			<tbody>
				<tr><td>Unlinked Courses</td><td>≥ 1</td><td>≥ 3</td></tr>
				<tr><td>Over-linked Courses</td><td>≥ 1</td><td>≥ 2</td></tr>
				<tr><td>Under-linked Courses</td><td>≥ 1</td><td>≥ 3</td></tr>
				<tr><td>Over-used Standards</td><td>≥ 1</td><td>≥ 2</td></tr>
				<tr><td>Unused Standards</td><td>≥ 1</td><td>≥ 3</td></tr>
			</tbody>
		</table>
	</div>
	</div>
	{/if}
</div>
{/if}

<style>
	.key-alerts-panel {
		position: fixed;
		background: white;
		box-shadow: -4px 0 24px rgba(0, 0, 0, 0.15);
		display: flex;
		flex-direction: column;
		z-index: 1000;
		transition: transform 0.3s cubic-bezier(0.4, 0, 0.2, 1);
	}

	.key-alerts-panel.sidebar {
		top: 0;
		right: 0;
		min-width: 280px;
		max-width: 90vw;
		height: 100vh;
		transform: translateX(100%);
	}

	.resize-handle {
		position: absolute;
		left: 0;
		top: 0;
		width: 12px;
		height: 100%;
		cursor: col-resize;
		background: transparent;
		z-index: 10;
		transition: background 0.15s;
		display: flex;
		align-items: center;
		justify-content: center;
	}

	.resize-handle:hover,
	.resize-handle:active {
		background: rgba(165, 0, 52, 0.08);
	}

	.grip-icon {
		width: 10px;
		height: 24px;
		color: #d1d5db;
		transition: color 0.15s;
		pointer-events: none;
	}

	.resize-handle:hover .grip-icon {
		color: var(--admin-primary, #A50034);
	}

	.key-alerts-panel.sidebar.open {
		transform: translateX(0);
	}

	.panel-header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		padding: 1.25rem 1rem 1rem;
		border-bottom: 1px solid #e5e7eb;
		background: linear-gradient(135deg, #f9fafb 0%, #ffffff 100%);
	}

	.panel-title-section {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}

	.panel-title {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-weight: 600;
		font-size: 0.95rem;
		color: #1f2937;
	}

	.panel-title .icon {
		width: 20px;
		height: 20px;
		color: #6b7280;
	}

	.panel-description {
		font-size: 0.75rem;
		color: #6b7280;
		margin: 0;
		line-height: 1.4;
		max-width: 90%;
	}

	.close-btn {
		width: 28px;
		height: 28px;
		display: flex;
		align-items: center;
		justify-content: center;
		border: none;
		background: transparent;
		cursor: pointer;
		border-radius: 6px;
		transition: all 0.2s;
		color: #6b7280;
	}

	.close-btn:hover {
		background: #f3f4f6;
		color: #1f2937;
	}

	.close-btn svg {
		width: 18px;
		height: 18px;
	}

	.panel-content {
		flex: 1;
		overflow-y: auto;
		padding: 0.75rem;
	}

	.empty-state-small {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		padding: 2rem 1rem;
		color: #6b7280;
	}

	.icon-lg {
		width: 48px;
		height: 48px;
		color: #10b981;
		margin-bottom: 0.5rem;
	}

	.empty-state-small p {
		font-size: 0.875rem;
		text-align: center;
	}

	.metrics-list {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}

	.metric-card {
		background: white;
		border: 1px solid #e5e7eb;
		border-left: 3px solid;
		border-radius: 8px;
		overflow: hidden;
		transition: all 0.2s;
	}

	.metric-card:hover {
		box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
	}

	.metric-header {
		width: 100%;
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0.75rem;
		background: transparent;
		border: none;
		cursor: pointer;
		text-align: left;
	}

	.metric-info {
		display: flex;
		align-items: baseline;
		gap: 0.5rem;
	}

	.mini-chart-row {
		padding: 0.25rem 0.75rem 0.375rem;
	}

	.metric-value {
		font-size: 1.5rem;
		font-weight: 700;
	}

	.metric-label {
		font-size: 0.8rem;
		color: #6b7280;
		font-weight: 500;
	}

	.tone-pill {
		font-size: 0.65rem;
		padding: 2px 8px;
		border-radius: 999px;
		font-weight: 600;
		text-transform: capitalize;
		white-space: nowrap;
		flex-shrink: 0;
	}
	.tone-good { background: #dcfce7; color: #166534; border: 1px solid #86efac; }
	.tone-warn { background: #fef3c7; color: #92400e; border: 1px solid #fcd34d; }
	.tone-bad { background: #fee2e2; color: #991b1b; border: 1px solid #fca5a5; }
	.tone-neutral { background: #f3f4f6; color: #4b5563; border: 1px solid #d1d5db; }

	.chevron {
		width: 16px;
		height: 16px;
		color: #9ca3af;
		transition: transform 0.2s;
		flex-shrink: 0;
	}

	.chevron.rotated {
		transform: rotate(90deg);
	}

	.metric-details {
		padding: 0 0.75rem 0.75rem 0.75rem;
		border-top: 1px solid #f3f4f6;
		background: #f9fafb;
	}

	.metric-subtitle {
		font-size: 0.7rem;
		color: #9ca3af;
		margin: 0.5rem 0 0.25rem 0;
		font-style: italic;
	}

	.metric-details ul {
		list-style: none;
		padding: 0;
		margin: 0.5rem 0 0 0;
		max-height: 260px;
		overflow-y: auto;
		scrollbar-width: thin;
	}

	.metric-details li {
		padding: 0.35rem 0.5rem;
		font-size: 0.75rem;
		color: #4b5563;
		border-left: 2px solid #e5e7eb;
		margin-bottom: 0.25rem;
		background: white;
		border-radius: 4px;
		transition: background 0.15s, color 0.15s;
	}

	.metric-details li.clickable {
		cursor: pointer;
	}

	.metric-details li.clickable:hover {
		background: var(--admin-primary-bg-soft, #FFF5F7);
		color: var(--admin-primary-dark, #8B002C);
		border-left-color: var(--admin-primary, #A50034);
	}

	.panel-footer {
		padding: 0.75rem 1rem;
		border-top: 1px solid #e5e7eb;
		background: #f9fafb;
	}

	.thresholds-note {
		margin: 0.5rem 0 0.3rem;
		font-size: 0.68rem;
		color: #6b7280;
		line-height: 1.35;
	}

	.tone-thresholds {
		width: 100%;
		margin-top: 0.6rem;
		border-collapse: collapse;
		font-size: 0.72rem;
		color: #374151;
	}
	.tone-thresholds th {
		padding: 0.2rem 0.4rem;
		text-align: left;
		font-weight: 600;
		border-bottom: 1px solid #e5e7eb;
	}
	.tone-thresholds td {
		padding: 0.18rem 0.4rem;
	}
	.tone-thresholds td:nth-child(2),
	.tone-thresholds td:nth-child(3) {
		text-align: center;
		font-variant-numeric: tabular-nums;
	}

	.legend {
		display: flex;
		gap: 1rem;
		justify-content: center;
	}

	.legend-item {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		font-size: 0.7rem;
		color: #6b7280;
	}

	.legend-dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
	}

	.panel-content::-webkit-scrollbar {
		width: 6px;
	}

	.panel-content::-webkit-scrollbar-track {
		background: #f3f4f6;
	}

	.panel-content::-webkit-scrollbar-thumb {
		background: #d1d5db;
		border-radius: 3px;
	}

	.panel-content::-webkit-scrollbar-thumb:hover {
		background: #9ca3af;
	}

	/* Threshold Settings */
	.threshold-section {
		border-top: 1px solid #e5e7eb;
	}

	.threshold-toggle {
		width: 100%;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.875rem 1rem;
		background: #f9fafb;
		border: none;
		cursor: pointer;
		transition: all 0.15s;
		text-align: left;
	}

	.threshold-toggle:hover {
		background: #f3f4f6;
	}

	.threshold-toggle-content {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}

	.threshold-toggle-title {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-size: 0.8rem;
		font-weight: 500;
		color: #374151;
	}

	.threshold-toggle-description {
		font-size: 0.7rem;
		color: #9ca3af;
		margin: 0;
		line-height: 1.3;
	}

	.icon-sm {
		width: 16px;
		height: 16px;
		flex-shrink: 0;
	}

	.chevron-sm {
		width: 14px;
		height: 14px;
		margin-left: auto;
		transition: transform 0.2s;
		flex-shrink: 0;
	}

	.chevron-sm.rotated {
		transform: rotate(90deg);
	}

	.threshold-form {
		padding: 1rem;
		background: white;
		display: flex;
		flex-direction: column;
		gap: 1rem;
		border-top: 1px solid #e5e7eb;
	}

	.threshold-help {
		display: flex;
		gap: 0.625rem;
		padding: 0.75rem;
		background: var(--admin-primary-bg-soft, #FFF5F7);
		border: 1px solid var(--admin-primary-bg, #FDEDF0);
		border-radius: 6px;
		align-items: flex-start;
	}

	.help-icon {
		width: 18px;
		height: 18px;
		color: var(--admin-primary, #A50034);
		flex-shrink: 0;
		margin-top: 1px;
	}

	.threshold-help p {
		font-size: 0.75rem;
		color: var(--admin-primary-darker, #700023);
		margin: 0;
		line-height: 1.4;
	}

	.threshold-group {
		display: flex;
		flex-direction: column;
		gap: 0.625rem;
		padding: 0.75rem;
		background: #f9fafb;
		border-radius: 6px;
		border: 1px solid #f3f4f6;
	}

	.threshold-group-header {
		display: flex;
		flex-direction: column;
		gap: 0.125rem;
		margin-bottom: 0.25rem;
	}

	.threshold-group-label {
		font-size: 0.8rem;
		font-weight: 600;
		color: #111827;
	}

	.threshold-group-subtitle {
		font-size: 0.7rem;
		color: #6b7280;
		font-weight: 400;
	}

	.threshold-row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 0.5rem 0.625rem;
		cursor: pointer;
		background: white;
		border-radius: 4px;
		border: 1px solid #e5e7eb;
		gap: 1rem;
	}

	.threshold-row:hover {
		border-color: #d1d5db;
		background: #fafafa;
	}

	.threshold-label-group {
		display: flex;
		flex-direction: column;
		gap: 0.125rem;
		flex: 1;
	}

	.threshold-label {
		font-size: 0.8rem;
		color: #374151;
		font-weight: 500;
	}

	.threshold-hint {
		font-size: 0.7rem;
		color: #9ca3af;
		line-height: 1.3;
	}

	.threshold-input {
		display: flex;
		align-items: center;
		gap: 0.2rem;
	}

	.threshold-input input {
		width: 56px;
		padding: 0.25rem 0.4rem;
		border: 1px solid #d1d5db;
		border-radius: 4px;
		font-size: 0.8rem;
		text-align: right;
		color: #1e293b;
	}

	.threshold-input input:focus {
		outline: none;
		border-color: var(--admin-primary, #A50034);
		box-shadow: 0 0 0 2px rgba(165, 0, 52, 0.15);
	}

	.threshold-unit {
		font-size: 0.75rem;
		color: #9ca3af;
	}

	.calculation {
		font-size: 0.7rem;
		color: #6b7280;
		margin: -0.25rem 0 0.25rem 0.625rem;
		font-style: italic;
	}

	.threshold-actions {
		display: flex;
		gap: 0.625rem;
		padding-top: 0.5rem;
	}

	.btn-save-threshold {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.5rem;
		padding: 0.625rem 1rem;
		background: linear-gradient(135deg, var(--admin-primary) 0%, var(--admin-primary-dark) 100%);
		color: white;
		border: none;
		border-radius: 6px;
		font-size: 0.8rem;
		font-weight: 600;
		cursor: pointer;
		transition: all 0.2s;
		box-shadow: 0 1px 3px rgba(165, 0, 52, 0.3);
	}

	.btn-save-threshold:hover {
		background: linear-gradient(135deg, var(--admin-primary-dark) 0%, var(--admin-primary-darker) 100%);
		box-shadow: 0 2px 6px rgba(165, 0, 52, 0.4);
		transform: translateY(-1px);
	}

	.btn-save-threshold:active {
		transform: translateY(0);
	}

	.btn-reset-threshold {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.5rem;
		padding: 0.625rem 1rem;
		background: white;
		color: #6b7280;
		border: 1px solid #d1d5db;
		border-radius: 6px;
		font-size: 0.8rem;
		font-weight: 500;
		cursor: pointer;
		transition: all 0.2s;
	}

	.btn-reset-threshold:hover {
		background: #f9fafb;
		color: #374151;
		border-color: #9ca3af;
	}

	.btn-icon {
		width: 14px;
		height: 14px;
		flex-shrink: 0;
	}
</style>
