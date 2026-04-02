<!--
  @component Alerts — Accreditation health dashboard grid

  Renders a responsive 5-column grid of KeyMetrics cards (m1–m5) with
  MiniChart progress bars underneath. Data is computed via metricsEngine.computeMetrics().

  Each card opens a Drawer with a filterable detail table showing the
  specific courses or standards that triggered the alert.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import KeyMetrics from '$lib/components/KeyMetrics.svelte';
	import MiniChart from '$lib/components/MiniChart.svelte';
	import {
		computeMetrics,
		courseLinkedCount,
		type MetricResult,
		type Thresholds
	} from '$lib/utils/metricsEngine';
	import { getThresholds } from '$lib/stores/thresholds.svelte';
	import { readCache } from '$lib/Cache';
	import type { Course, CAPTEStandard } from '$lib/types';

function isNonNullRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function toRecordArray<T = Record<string, unknown>>(value: unknown): T[] {
	return (Array.isArray(value) ? value : []).filter(isNonNullRecord) as T[];
}

	let courses: Course[] = [];
	let standards: CAPTEStandard[] = [];
	let clientMappings: any[] = [];
	let metrics: MetricResult[] = [];
	let resolvedThresholds: Thresholds | null = null;
	let totalCourses = 0;
	let totalValidStandards = 0;

	// Shared filtering state — computed once, used by buildRows and buildUsageMap
	let validCodes: Set<string> = new Set();
	let clientMappingByCourse: Map<string, any> = new Map();

	function getCourseLabel(c: Course) {
		return c.CourseID ?? '—';
	}

	// Get objectives for a course, preferring Client_Mappings data
	function getMappedObjectives(course: Course): any[] {
		const code = course.CourseID;
		const cm = clientMappingByCourse.get(code);
		if (cm?.Objectives?.length) return cm.Objectives.filter((objective: any) => objective != null);
		return (Array.isArray(course.Objectives) ? course.Objectives : Object.values(course.Objectives ?? {}))
			.filter((objective: any) => objective != null);
	}

	function buildRows(m: MetricResult, courses: Course[], standards: CAPTEStandard[]) {
		if (!resolvedThresholds) return [];
		const ts = totalValidStandards || 1;

		if (m.key === 'm1' || m.key === 'm2' || m.key === 'm3') {
			const courseHighCount = Math.ceil((resolvedThresholds.courseHighPercent / 100) * ts);
			const courseLowCount = Math.ceil((resolvedThresholds.courseLowPercent / 100) * ts);

			return courses
				.filter((c) => {
					const count = courseLinkedCount(c, validCodes, clientMappingByCourse);
					if (m.key === 'm1') return count === 0;
					if (m.key === 'm2') return count > courseHighCount;
					if (m.key === 'm3') return count > 0 && count < courseLowCount;
					return false;
				})
				.map((c) => ({
					course: getCourseLabel(c),
					name: c.CourseName ?? '—',
					semester: c.Timeline ?? '—',
					linkedStandardsCount: courseLinkedCount(c, validCodes, clientMappingByCourse)
				}));
		}
		if (m.key === 'm4') {
			const usageMap = buildUsageMap(courses);
			const standardHighCount = Math.ceil((resolvedThresholds.standardHighPercent / 100) * totalCourses);
			return standards
				.filter((s) => s?.objective_code && (usageMap.get(s.objective_code) ?? 0) > standardHighCount)
				.map((s) => ({
					standard: s.objective_code,
					count: usageMap.get(s.objective_code) ?? 0,
					description: s.objective_text ?? '—'
				}))
				.sort((a, b) => b.count - a.count);
		}
		if (m.key === 'm5') {
			const usageMap = buildUsageMap(courses);
			return standards
				.filter((s) => s?.objective_code && (usageMap.get(s.objective_code) ?? 0) === 0)
				.map((s) => ({
					standard: s.objective_code,
					description: s.objective_text ?? '—'
				}));
		}
		return [];
	}

	function buildUsageMap(courses: Course[]) {
		const map = new Map<string, number>();
		for (const c of courses) {
			const objs = getMappedObjectives(c);
			const linked = new Set(
				objs.flatMap((o: any) =>
					(Array.isArray(o?.CAPTEStandards) ? o.CAPTEStandards : []).filter((s: string) => validCodes.has(s))
				)
			);
			for (const sid of linked) {
				map.set(String(sid), (map.get(String(sid)) ?? 0) + 1);
			}
		}
		return map;
	}

	const cardColumns: Record<string, { key: string; label: string }[]> = {
		m1: [
			{ key: 'course', label: 'Course' },
			{ key: 'name', label: 'Name' },
			{ key: 'semester', label: 'Semester' }
		],
		m2: [
			{ key: 'course', label: 'Course' },
			{ key: 'name', label: 'Name' },
			{ key: 'semester', label: 'Semester' },
			{ key: 'linkedStandardsCount', label: '# Linked' }
		],
		m3: [
			{ key: 'course', label: 'Course' },
			{ key: 'name', label: 'Name' },
			{ key: 'semester', label: 'Semester' },
			{ key: 'linkedStandardsCount', label: '# Linked' }
		],
		m4: [
			{ key: 'standard', label: 'Standard' },
			{ key: 'count', label: 'Times Used' },
			{ key: 'description', label: 'Description' }
		],
		m5: [
			{ key: 'standard', label: 'Standard' },
			{ key: 'description', label: 'Description' }
		]
	};

	onMount(() => {
		courses = toRecordArray<Course>(readCache<Course[]>('courses')?.data ?? []);
		standards = toRecordArray<CAPTEStandard>(readCache<CAPTEStandard[]>('standards')?.data ?? []);
		const rawMappings = toRecordArray(readCache<any[]>('client_mappings')?.data ?? []);
		clientMappings = rawMappings.map((cm: any) => ({
			...cm,
			Objectives: cm.Objectives
				? (Array.isArray(cm.Objectives) ? cm.Objectives : Object.values(cm.Objectives))
				: []
		}));

		// Build shared lookup map used by buildRows and buildUsageMap
		clientMappingByCourse = new Map();
		for (const cm of clientMappings) {
			const code = cm.CourseID ?? cm.id;
			if (code) clientMappingByCourse.set(code, cm);
		}
		validCodes = new Set(standards.filter((s) => s?.objective_code).map((s) => s.objective_code));

		const result = computeMetrics(courses, standards, getThresholds(), clientMappings);
		metrics = result.metrics;
		resolvedThresholds = result.thresholds;
		totalCourses = result.totalCourses;
		totalValidStandards = result.totalValidStandards;
	});
</script>

<section class="metricsGrid">
	{#each metrics as m (m.key)}
		{@const rows = buildRows(m, courses, standards)}
		{@const total = m.key.startsWith('m4') || m.key.startsWith('m5') ? totalValidStandards : totalCourses}
		<div class="metric-cell">
			<KeyMetrics
				title={m.label}
				value={m.value}
				subtitle={m.subtitle}
				tone={m.tone}
				{rows}
				columns={cardColumns[m.key] ?? []}
				emptyStateText="No items match this metric."
				filters={{ search: true, status: false }}
			/>
			<div class="chart-row">
				<MiniChart value={total - m.value} {total} tone={m.tone} />
			</div>
		</div>
	{/each}
</section>

<style>
	.metricsGrid {
		display: grid;
		grid-template-columns: repeat(5, minmax(180px, 1fr));
		gap: 1rem;
		padding: 1rem 1.5rem 1.5rem;
		align-items: stretch;
	}

	.metric-cell {
		display: flex;
		flex-direction: column;
		gap: 0.375rem;
	}

	.metric-cell :global(.card) {
		flex: 1;
	}

	.chart-row {
		padding: 0 0.25rem;
	}

	@media (max-width: 1200px) {
		.metricsGrid {
			grid-template-columns: repeat(3, minmax(180px, 1fr));
		}
	}

	@media (max-width: 768px) {
		.metricsGrid {
			grid-template-columns: repeat(1, minmax(180px, 1fr));
		}
	}
</style>
