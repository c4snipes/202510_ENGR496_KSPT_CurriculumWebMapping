import type { Course, CAPTEStandard } from '$lib/types';

// ── Constants ──────────────────────────────────────────────

/**
 * Default threshold percentages for CAPTE accreditation compliance
 * These values can be overridden by admins through the UI
 */
export const DEFAULT_THRESHOLDS = {
	/** Courses linked to more than this % of standards are flagged as "over-linked" */
	COURSE_HIGH_PERCENT: 30,
	/** Courses linked to less than this % of standards are flagged as "under-linked" */
	COURSE_LOW_PERCENT: 5,
	/** Standards used by more than this % of courses are flagged as "over-used" */
	STANDARD_HIGH_PERCENT: 60,
	/** Standards used by this % of courses are flagged as "unused" (typically 0) */
	STANDARD_LOW_PERCENT: 0
} as const;

/** Minimum safe divisor to avoid division by zero */
const MIN_DIVISOR = 1;

/** Default CAPTE standards year when not specified */
export const DEFAULT_CAPTE_YEAR = '2024';

/** localStorage key for custom threshold persistence */
export const STORAGE_KEY = 'kspt_alert_thresholds';

// ── Types ──────────────────────────────────────────────────
//Alert Tone is used to indicate the severity of a metric
export type AlertTone = 'good' | 'warn' | 'bad' | 'neutral';

export interface Thresholds {
	courseHighPercent: number; // % of standards a course should link to (e.g., 30 = 30%)
	courseLowPercent: number; // Minimum % of standards (e.g., 5 = 5%)
	standardHighPercent: number; // % of courses that use a standard (e.g., 60 = 60%)
	standardLowPercent: number; // Minimum % (typically 0)
}

export interface MetricResult {
	key: string;
	label: string;
	value: number;
	tone: AlertTone;
	subtitle: string;
}

export interface MetricsOutput {
	metrics: MetricResult[];
	thresholds: Thresholds;
}

// ── Helpers ────────────────────────────────────────────────

export function courseLinkedCount(course: Course): number {
	// Extract CAPTE standards from course.Objectives[].CAPTEStandards, flatten and dedupe
	const linkedStandards = new Set<string>();
	if (Array.isArray(course.Objectives)) {
		for (const obj of course.Objectives) {
			if (Array.isArray(obj.CAPTEStandards)) {
				for (const std of obj.CAPTEStandards) {
					if (std) linkedStandards.add(String(std));
				}
			}
		}
	}
	return linkedStandards.size;
}

// ── Thresholds ─────────────────────────────────────────────

export function getDefaultThresholds(): Thresholds {
	return {
		courseHighPercent: DEFAULT_THRESHOLDS.COURSE_HIGH_PERCENT,
		courseLowPercent: DEFAULT_THRESHOLDS.COURSE_LOW_PERCENT,
		standardHighPercent: DEFAULT_THRESHOLDS.STANDARD_HIGH_PERCENT,
		standardLowPercent: DEFAULT_THRESHOLDS.STANDARD_LOW_PERCENT
	};
}

export function resolveThresholds(
	courses: Course[],
	standards: CAPTEStandard[],
	custom?: Partial<Thresholds> | null
): Thresholds {
	const defaults = getDefaultThresholds();
	if (!custom) return defaults;
	return {
		courseHighPercent: custom.courseHighPercent ?? defaults.courseHighPercent,
		courseLowPercent: custom.courseLowPercent ?? defaults.courseLowPercent,
		standardHighPercent: custom.standardHighPercent ?? defaults.standardHighPercent,
		standardLowPercent: custom.standardLowPercent ?? defaults.standardLowPercent
	};
}

// ── Core computation ───────────────────────────────────────

export function computeMetrics(
	courses: Course[],
	standards: CAPTEStandard[],
	customThresholds?: Partial<Thresholds> | null
): MetricsOutput {
	const t = resolveThresholds(courses, standards, customThresholds);

	const totalStandards = standards.length || MIN_DIVISOR;
	const totalCourses = courses.length || MIN_DIVISOR;

	// Calculate percentage thresholds as absolute numbers
	const courseHighCount = Math.ceil((t.courseHighPercent / 100) * totalStandards);
	const courseLowCount = Math.ceil((t.courseLowPercent / 100) * totalStandards);
	const standardHighCount = Math.ceil((t.standardHighPercent / 100) * totalCourses);

	const unlinked = courses.filter((c) => courseLinkedCount(c) === 0);
	const overLinked = courses.filter((c) => courseLinkedCount(c) > courseHighCount);
	const underLinked = courses.filter(
		(c) => courseLinkedCount(c) > 0 && courseLinkedCount(c) < courseLowCount
	);

	// Standard usage: count how many courses reference each standard
	const usageMap = new Map<string, number>();
	for (const c of courses) {
		// Extract CAPTE standards from course.Objectives[].CAPTEStandards, flatten and dedupe
		const linkedStandards = new Set<string>();
		if (Array.isArray(c.Objectives)) {
			for (const obj of c.Objectives) {
				if (Array.isArray(obj.CAPTEStandards)) {
					for (const std of obj.CAPTEStandards) {
						if (std) linkedStandards.add(String(std));
					}
				}
			}
		}
		for (const sid of linkedStandards) {
			usageMap.set(sid, (usageMap.get(sid) ?? 0) + 1);
		}
	}

	const overUsed = standards.filter(
		(s) => (usageMap.get(s.objective_code ?? '') ?? 0) > standardHighCount
	);
	const unused = standards.filter((s) => (usageMap.get(s.objective_code ?? '') ?? 0) === 0);

	const tone = (val: number, warnAt: number): AlertTone =>
		val === 0 ? 'good' : val >= warnAt ? 'bad' : 'warn';
	//Metrics from localStorage: Derived from Alerts.svelte
	//const customThresholds = loadCustomThresholds();
	const metrics: MetricResult[] = [
		{
			key: 'm1',
			label: 'Unlinked Courses',
			value: unlinked.length,
			tone: tone(unlinked.length, 3),
			subtitle: 'courses with 0 linked standards'
		},
		{
			key: 'm2',
			label: 'Over-linked Courses',
			value: overLinked.length,
			tone: tone(overLinked.length, 2),
			subtitle: `courses linked to >${t.courseHighPercent}% of standards`
		},
		{
			key: 'm3',
			label: 'Under-linked Courses',
			value: underLinked.length,
			tone: tone(underLinked.length, 3),
			subtitle: `courses linked to <${t.courseLowPercent}% of standards`
		},
		{
			key: 'm4',
			label: 'Over-used Standards',
			value: overUsed.length,
			tone: tone(overUsed.length, 2),
			subtitle: `standards used by >${t.standardHighPercent}% of courses`
		},
		{
			key: 'm5',
			label: 'Unused Standards',
			value: unused.length,
			tone: tone(unused.length, 3),
			subtitle: 'standards in 0 courses'
		}
	];

	return { metrics, thresholds: t };
}

// ── Classification (for row coloring) ─────────────────────

export function classifyCourse(
	course: Course,
	thresholds: Thresholds,
	totalStandards: number
): AlertTone {
	const count = courseLinkedCount(course);
	if (count === 0) return 'bad';

	const courseHighCount = Math.ceil(
		(thresholds.courseHighPercent / 100) * (totalStandards || MIN_DIVISOR)
	);
	const courseLowCount = Math.ceil(
		(thresholds.courseLowPercent / 100) * (totalStandards || MIN_DIVISOR)
	);

	if (count > courseHighCount) return 'warn';
	if (count < courseLowCount) return 'warn';
	return 'good';
}

// classifyStandard is a function that classifies a standard based on its usage and thresholds. Helper function
export function classifyStandard(
	standard: CAPTEStandard,
	courses: Course[],
	thresholds: Thresholds
): AlertTone {
	const sid = standard.objective_code ?? '';

	// Scan courses to count how many link to this standard
	let usage = 0;
	for (const c of courses) {
		// Extract CAPTE standards from course.Objectives[].CAPTEStandards
		if (Array.isArray(c.Objectives)) {
			for (const obj of c.Objectives) {
				if (Array.isArray(obj.CAPTEStandards)) {
					for (const std of obj.CAPTEStandards) {
						if (String(std) === String(sid)) usage++;
					}
				}
			}
		}
	}

	if (usage === 0) return 'bad';

	const standardHighCount = Math.ceil(
		(thresholds.standardHighPercent / 100) * (courses.length || MIN_DIVISOR)
	);
	if (usage > standardHighCount) return 'warn';
	return 'good';
}

// ── localStorage persistence ──────────────────────────────

export function loadCustomThresholds(): Partial<Thresholds> | null {
	if (typeof window === 'undefined') return null;
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return null;
		const d = JSON.parse(raw);
		if (!d || d.resetToAuto) return null;
		const t: Partial<Thresholds> = {
			courseHighPercent: d.courseHighPercent ?? 0,
			courseLowPercent: d.courseLowPercent ?? 0,
			standardHighPercent: d.standardHighPercent ?? 0,
			standardLowPercent: d.standardLowPercent ?? 0
		};
		if (
			!t.courseHighPercent &&
			!t.courseLowPercent &&
			!t.standardHighPercent &&
			!t.standardLowPercent
		)
			return null;
		return t;
	} catch {
		return null;
	}
}

// saveCustomThresholds is a function that saves custom thresholds to localStorage. Helper function
export function saveCustomThresholds(thresholds: Partial<Thresholds>): void {
	if (typeof window === 'undefined') return;
	localStorage.setItem(
		STORAGE_KEY,
		JSON.stringify({ ...thresholds, resetToAuto: false, updatedAt: Date.now() })
	);
}

// resetCustomThresholds is a function that resets custom thresholds to default values. Helper function
export function resetCustomThresholds(): void {
	if (typeof window === 'undefined') return;
	localStorage.removeItem(STORAGE_KEY);
}
