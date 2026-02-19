<script lang="ts">
	import { onMount } from 'svelte';
	import KeyMetrics from '$lib/components/KeyMetrics.svelte';
	import MiniChart from '$lib/components/MiniChart.svelte';
	import {
		computeMetrics,
		loadCustomThresholds,
		type MetricResult
	} from '$lib/utils/metricsEngine';
	import type { Course, CAPTEStandard } from '$lib/types';

	const PREFIX = 'kspt_cache_v1:';

	function readCacheData<T>(key: string): T | null {
		if (typeof window === 'undefined') return null;
		const raw = localStorage.getItem(PREFIX + key);
		if (!raw) return null;
		try {
			return JSON.parse(raw)?.data ?? null;
		} catch {
			return null;
		}
	}

	let courses: Course[] = [];
	let standards: CAPTEStandard[] = [];
	let clientMappings: any[] = [];
	let metrics: MetricResult[] = [];

	// Build Client_Mappings lookup for authoritative mapping data
	let clientMappingByCourse: Map<string, any> = new Map();

	// Courses enriched with Client_Mappings objectives — single source of truth
	let coursesForMetrics: Course[] = [];

	function getCourseLabel(c: Course) {
		return c.CourseID ?? '—';
	}

	// Get objectives for a course, preferring Client_Mappings data
	function getMappedObjectives(course: Course): any[] {
		const code = course.CourseID;
		const cm = clientMappingByCourse.get(code);
		if (cm?.Objectives?.length) return cm.Objectives;
		return course.Objectives ?? [];
	}

	// Get linked standard count using enriched objectives
	function getMappedLinkedCount(course: Course): number {
		const objs = getMappedObjectives(course);
		const linked = new Set<string>();
		for (const obj of objs) {
			for (const std of obj.CAPTEStandards ?? []) {
				if (std) linked.add(String(std));
			}
		}
		return linked.size;
	}

	function buildRows(m: MetricResult, courses: Course[], standards: CAPTEStandard[]) {
		if (m.key === 'm1' || m.key === 'm2' || m.key === 'm3') {
			return courses
				.filter((c) => {
					const count = getMappedLinkedCount(c); // use mapped count
					if (m.key === 'm1') return count === 0;
					if (m.key === 'm2') {
						const threshold = Math.ceil(parseThreshold(m.subtitle, standards.length));
						return count > threshold;
					}
					if (m.key === 'm3') {
						const threshold = Math.ceil(parseThreshold(m.subtitle, standards.length));
						return count > 0 && count < threshold;
					}
					return false;
				})
				.map((c) => ({
					course: getCourseLabel(c),
					name: c.CourseName ?? '—',
					semester: c.Timeline ?? '—',
					linkedStandardsCount: getMappedLinkedCount(c) // use mapped count
				}));
		}
		if (m.key === 'm4') {
			const usageMap = buildUsageMap(courses);
			const threshold = Math.ceil(parseThreshold(m.subtitle, courses.length));
			return standards
				.filter((s) => (usageMap.get(s.objective_code) ?? 0) > threshold)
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
				.filter((s) => (usageMap.get(s.objective_code) ?? 0) === 0)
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
			const objs = getMappedObjectives(c); // use mapped objectives
			const linked = new Set(objs.flatMap((o: any) => o.CAPTEStandards ?? []));
			for (const sid of linked) {
				map.set(String(sid), (map.get(String(sid)) ?? 0) + 1);
			}
		}
		return map;
	}

	function parseThreshold(subtitle: string, total: number): number {
		const match = subtitle.match(/>(\d+)%|<(\d+)%/);
		if (match) {
			const pct = parseInt(match[1] ?? match[2]);
			return (pct / 100) * total;
		}
		return 0;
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
		courses = readCacheData<Course[]>('courses') ?? [];
		standards = readCacheData<CAPTEStandard[]>('standards') ?? [];
		const rawMappings = readCacheData<any[]>('client_mappings') ?? [];
		clientMappings = rawMappings.map((cm: any) => ({
			...cm,
			Objectives: cm.Objectives
				? (Array.isArray(cm.Objectives) ? cm.Objectives : Object.values(cm.Objectives))
				: []
		}));

		// Build lookup map
		clientMappingByCourse = new Map();
		for (const cm of clientMappings) {
			const code = cm.CourseID ?? cm.id;
			clientMappingByCourse.set(code, cm);
		}

		// Build enriched courses — merge Client_Mappings objectives over raw course objectives
		coursesForMetrics = courses.map((c) => {
			const cm = clientMappingByCourse.get(c.CourseID);
			const objs = cm?.Objectives?.length ? cm.Objectives : (c.Objectives ?? []);
			return { ...c, Objectives: objs };
		});

		// Use coursesForMetrics for consistent metric computation
		const result = computeMetrics(coursesForMetrics, standards, loadCustomThresholds());
		metrics = result.metrics;
	});
</script>

<section class="metricsGrid">
	{#each metrics as m (m.key)}
		{@const rows = buildRows(m, coursesForMetrics, standards)}
		{@const total = m.key.startsWith('m4') || m.key.startsWith('m5') ? standards.length : coursesForMetrics.length}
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
				<MiniChart value={m.value} {total} tone={m.tone} />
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