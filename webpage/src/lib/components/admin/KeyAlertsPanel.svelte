<!--
 * KeyAlertsPanel.svelte
 * Compact sidebar/popup showing coverage alerts and metrics
 * Uses metricsEngine for consistent threshold logic with DataEditor row coloring
 -->
<script lang="ts">
	import './admin.css';
	import { untrack } from 'svelte';
	import MiniChart from '$lib/components/MiniChart.svelte';
	import {
		computeMetrics,
		loadCustomThresholds,
		saveCustomThresholds,
		resetCustomThresholds,
		DEFAULT_THRESHOLDS,
		type Thresholds,
		type AlertTone,
		type MetricResult
	} from '$lib/utils/metricsEngine';

	interface Props {
		courses?: any[];
		standards?: any[];
		clientMappings?: any[];
		isOpen?: boolean;
		onClose?: () => void;
		position?: 'sidebar' | 'popup';
		customThresholds?: Partial<Thresholds> | null;
	}

	let {
		courses = [],
		standards = [],
		clientMappings = [],
		isOpen = false,
		onClose = () => {},
		position = 'sidebar',
		customThresholds = null
	}: Props = $props();

	// Build lookup from Client_Mappings for richer mapping data
	let clientMappingByCourse = $derived.by(() => {
		const map = new Map<string, any>();
		for (const cm of clientMappings) {
			const code = cm.CourseID ?? cm.id;
			map.set(code, cm);
		}
		return map;
	});

	// Get linked standard count using Client_Mappings when available
	function getMappedLinkedCount(course: any): number {
		const code = course.CourseID ?? course.id;
		const cm = clientMappingByCourse.get(code);
		const objs = cm?.Objectives?.length ? cm.Objectives : (course.Objectives ?? []);
		const linkedStandards = new Set<string>();
		if (Array.isArray(objs)) {
			for (const obj of objs) {
				if (Array.isArray(obj.CAPTEStandards)) {
					for (const std of obj.CAPTEStandards) {
						if (std) linkedStandards.add(String(std));
					}
				}
			}
		}
		return linkedStandards.size;
	}

	// Use metricsEngine for consistent computation
	let metricsOutput = $derived.by(() => {
		const thresholds = customThresholds ?? loadCustomThresholds();
		return computeMetrics(courses, standards, thresholds);
	});

	// Build detail rows for each metric (for expandable cards)
	let detailedMetrics = $derived.by(() => {
		const t = metricsOutput.thresholds;
		const totalStandards = standards.length || 1;
		const totalCourses = courses.length || 1;
		const courseHighCount = Math.ceil((t.courseHighPercent / 100) * totalStandards);
		const courseLowCount = Math.ceil((t.courseLowPercent / 100) * totalStandards);
		const standardHighCount = Math.ceil((t.standardHighPercent / 100) * totalCourses);

		// Build usage map for standards using Client_Mappings when available
		const usageMap = new Map<string, number>();
		for (const c of courses) {
			const code = c.CourseID ?? c.id;
			const cm = clientMappingByCourse.get(code);
			const objs = cm?.Objectives?.length ? cm.Objectives : (Array.isArray(c?.Objectives) ? c.Objectives : []);
			const stdSet = new Set(objs.flatMap((o: any) => o.CAPTEStandards || []));
			for (const sid of stdSet) {
				usageMap.set(String(sid), (usageMap.get(String(sid)) ?? 0) + 1);
			}
		}

		return metricsOutput.metrics.map(metric => {
			let details: string[] = [];

			switch (metric.key) {
				case 'm1': { // Unlinked courses
					const items = courses.filter(c => getMappedLinkedCount(c) === 0);
					details = items.slice(0, 5).map(c =>
						`${c.CourseID ?? c.id}: ${c.CourseName ?? 'Unnamed'}`
					);
					if (items.length > 5) details.push(`...and ${items.length - 5} more`);
					break;
				}
				case 'm2': { // Over-linked courses
					const items = courses.filter(c => getMappedLinkedCount(c) > courseHighCount);
					details = items.slice(0, 5).map(c =>
						`${c.CourseID ?? c.id}: ${getMappedLinkedCount(c)} standards`
					);
					if (items.length > 5) details.push(`...and ${items.length - 5} more`);
					break;
				}
				case 'm3': { // Under-linked courses
					const items = courses.filter(c => {
						const count = getMappedLinkedCount(c);
						return count > 0 && count < courseLowCount;
					});
					details = items.slice(0, 5).map(c =>
						`${c.CourseID ?? c.id}: ${getMappedLinkedCount(c)} standards`
					);
					if (items.length > 5) details.push(`...and ${items.length - 5} more`);
					break;
				}
				case 'm4': { // Over-used standards
					const items = standards
						.filter(s => (usageMap.get(s.objective_code ?? '') ?? 0) > standardHighCount)
						.sort((a, b) =>
							(usageMap.get(b.objective_code ?? '') ?? 0) - (usageMap.get(a.objective_code ?? '') ?? 0)
						);
					details = items.slice(0, 5).map(s =>
						`${s.objective_code}: used ${usageMap.get(s.objective_code ?? '') ?? 0} times`
					);
					if (items.length > 5) details.push(`...and ${items.length - 5} more`);
					break;
				}
				case 'm5': { // Unused standards
					const items = standards.filter(s =>
						(usageMap.get(s.objective_code ?? '') ?? 0) === 0
					);
					details = items.slice(0, 5).map(s =>
						s.objective_code ?? s.id ?? 'Unknown'
					);
					if (items.length > 5) details.push(`...and ${items.length - 5} more`);
					break;
				}
			}

			return { ...metric, details };
		}).filter(m => m.value > 0);
	});

	let expandedMetric = $state<number | null>(null);
	let showThresholds = $state(false);
	let thresholdSaved = $state(false);

	// Editable threshold values
	// let courseHigh = $state(DEFAULT_THRESHOLDS.COURSE_HIGH_PERCENT);
	// let courseLow = $state(DEFAULT_THRESHOLDS.COURSE_LOW_PERCENT);
	// let standardHigh = $state(DEFAULT_THRESHOLDS.STANDARD_HIGH_PERCENT);
	// let standardLow = $state(DEFAULT_THRESHOLDS.STANDARD_LOW_PERCENT);
	let courseHigh = $state<number>(DEFAULT_THRESHOLDS.COURSE_HIGH_PERCENT);
	let courseLow = $state<number>(DEFAULT_THRESHOLDS.COURSE_LOW_PERCENT);
	let standardHigh = $state<number>(DEFAULT_THRESHOLDS.STANDARD_HIGH_PERCENT);
	let standardLow = $state<number>(DEFAULT_THRESHOLDS.STANDARD_LOW_PERCENT);

	// Load saved thresholds on mount (untrack prevents re-triggering from $state writes)
	$effect(() => {
		void untrack(() => {
			const custom = loadCustomThresholds();
			if (custom) {
				courseHigh = custom.courseHighPercent ?? DEFAULT_THRESHOLDS.COURSE_HIGH_PERCENT;
				courseLow = custom.courseLowPercent ?? DEFAULT_THRESHOLDS.COURSE_LOW_PERCENT;
				standardHigh = custom.standardHighPercent ?? DEFAULT_THRESHOLDS.STANDARD_HIGH_PERCENT;
				standardLow = custom.standardLowPercent ?? DEFAULT_THRESHOLDS.STANDARD_LOW_PERCENT;
			}
		});
	});

	function handleSaveThresholds() {
		saveCustomThresholds({
			courseHighPercent: courseHigh,
			courseLowPercent: courseLow,
			standardHighPercent: standardHigh,
			standardLowPercent: standardLow
		});
		thresholdSaved = true;
		setTimeout(() => thresholdSaved = false, 2000);
	}

	function handleResetThresholds() {
		resetCustomThresholds();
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
		switch (tone) {
			case 'bad': return '#ef4444';
			case 'warn': return '#f59e0b';
			case 'good': return '#22c55e';
			case 'neutral': return '#6b7280';
		}
	}

	function toneToLabel(tone: AlertTone): string {
		switch (tone) {
			case 'bad': return 'Critical';
			case 'warn': return 'Warning';
			case 'good': return 'Good';
			case 'neutral': return 'Info';
		}
	}
</script>

{#if isOpen}
	<div class="key-alerts-panel {position}" class:open={isOpen}>
		<div class="panel-header">
			<div class="panel-title">
				<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<path stroke-linecap="round" stroke-linejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
				</svg>
				<span>Coverage Alerts</span>
			</div>
			<button class="close-btn" onclick={onClose} aria-label="Close">
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
				</svg>
			</button>
		</div>

		<div class="panel-content">
			{#if detailedMetrics.length === 0}
				<div class="empty-state-small">
					<svg class="icon-lg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
						<path stroke-linecap="round" stroke-linejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
					</svg>
					<p>All courses properly mapped!</p>
				</div>
			{:else}
				<div class="metrics-list">
					{#each detailedMetrics as metric, i}
						<div class="metric-card" style="border-left-color: {toneToColor(metric.tone)}">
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
									value={metric.value}
									total={metric.key.startsWith('m4') || metric.key.startsWith('m5') ? standards.length : courses.length}
									tone={metric.tone}
								/>
							</div>

							{#if expandedMetric === i && metric.details.length > 0}
								<div class="metric-details">
									<p class="metric-subtitle">{metric.subtitle}</p>
									<ul>
										{#each metric.details as detail}
											<li>{detail}</li>
										{/each}
									</ul>
								</div>
							{/if}
						</div>
					{/each}
				</div>
			{/if}
		</div>

		<div class="threshold-section">
			<button class="threshold-toggle" onclick={() => showThresholds = !showThresholds}>
				<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<path stroke-linecap="round" stroke-linejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
					<path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
				</svg>
				<span>Adjust Thresholds</span>
				<svg
					class="chevron-sm"
					class:rotated={showThresholds}
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
				>
					<path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
				</svg>
			</button>

			{#if showThresholds}
				<div class="threshold-form">
					<div class="threshold-group">
						<span class="threshold-group-label">Course Thresholds</span>
						<label class="threshold-row">
							<span class="threshold-label">Over-linked (high)</span>
							<div class="threshold-input">
								<input type="number" bind:value={courseHigh} min={0} max={100} step={1} />
								<span class="threshold-unit">%</span>
							</div>
						</label>
						<label class="threshold-row">
							<span class="threshold-label">Under-linked (low)</span>
							<div class="threshold-input">
								<input type="number" bind:value={courseLow} min={0} max={100} step={1} />
								<span class="threshold-unit">%</span>
							</div>
						</label>
					</div>
					<div class="threshold-group">
						<span class="threshold-group-label">Standard Thresholds</span>
						<label class="threshold-row">
							<span class="threshold-label">Over-used (high)</span>
							<div class="threshold-input">
								<input type="number" bind:value={standardHigh} min={0} max={100} step={1} />
								<span class="threshold-unit">%</span>
							</div>
						</label>
						<label class="threshold-row">
							<span class="threshold-label">Unused (low)</span>
							<div class="threshold-input">
								<input type="number" bind:value={standardLow} min={0} max={100} step={1} />
								<span class="threshold-unit">%</span>
							</div>
						</label>
					</div>
					<div class="threshold-actions">
						<button class="btn-save-threshold" onclick={handleSaveThresholds}>
							{thresholdSaved ? 'Saved!' : 'Save'}
						</button>
						<button class="btn-reset-threshold" onclick={handleResetThresholds}>
							Reset Defaults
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
		</div>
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
		width: 320px;
		height: 100vh;
		transform: translateX(100%);
	}

	.key-alerts-panel.sidebar.open {
		transform: translateX(0);
	}

	.key-alerts-panel.popup {
		top: 50%;
		right: 20px;
		width: 300px;
		max-height: 600px;
		transform: translateY(-50%) translateX(120%);
		border-radius: 12px;
	}

	.key-alerts-panel.popup.open {
		transform: translateY(-50%) translateX(0);
	}

	.panel-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 1rem;
		border-bottom: 1px solid #e5e7eb;
		background: linear-gradient(135deg, #f9fafb 0%, #ffffff 100%);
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
	}

	.metric-details li {
		padding: 0.35rem 0.5rem;
		font-size: 0.75rem;
		color: #4b5563;
		border-left: 2px solid #e5e7eb;
		margin-bottom: 0.25rem;
		background: white;
		border-radius: 4px;
	}

	.panel-footer {
		padding: 0.75rem 1rem;
		border-top: 1px solid #e5e7eb;
		background: #f9fafb;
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
		gap: 0.5rem;
		padding: 0.75rem 1rem;
		background: #f9fafb;
		border: none;
		cursor: pointer;
		font-size: 0.8rem;
		font-weight: 500;
		color: #6b7280;
		transition: background 0.15s;
	}

	.threshold-toggle:hover {
		background: #f3f4f6;
		color: #374151;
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
		padding: 0.75rem 1rem;
		background: #f9fafb;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.threshold-group {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}

	.threshold-group-label {
		font-size: 0.7rem;
		font-weight: 600;
		color: #374151;
		text-transform: uppercase;
		letter-spacing: 0.05em;
	}

	.threshold-row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 0.35rem 0;
		cursor: pointer;
	}

	.threshold-label {
		font-size: 0.8rem;
		color: #4b5563;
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
		border-color: #3b82f6;
		box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.15);
	}

	.threshold-unit {
		font-size: 0.75rem;
		color: #9ca3af;
	}

	.threshold-actions {
		display: flex;
		gap: 0.5rem;
		padding-top: 0.25rem;
	}

	.btn-save-threshold {
		flex: 1;
		padding: 0.4rem 0.75rem;
		background: #3b82f6;
		color: white;
		border: none;
		border-radius: 5px;
		font-size: 0.8rem;
		font-weight: 500;
		cursor: pointer;
		transition: background 0.15s;
	}

	.btn-save-threshold:hover {
		background: #2563eb;
	}

	.btn-reset-threshold {
		padding: 0.4rem 0.75rem;
		background: transparent;
		color: #6b7280;
		border: 1px solid #d1d5db;
		border-radius: 5px;
		font-size: 0.8rem;
		cursor: pointer;
		transition: all 0.15s;
	}

	.btn-reset-threshold:hover {
		background: #f3f4f6;
		color: #374151;
	}
</style>
