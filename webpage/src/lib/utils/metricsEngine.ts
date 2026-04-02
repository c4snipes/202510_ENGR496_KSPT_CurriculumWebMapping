/**
 * Metrics Engine — CAPTE Accreditation Compliance Analytics
 *
 * Central computation module for analyzing course-to-standard mapping coverage.
 * Produces five key metrics that surface accreditation risk areas:
 *
 *   m1: Unlinked Courses     — courses with zero linked CAPTE standards
 *   m2: Over-linked Courses  — courses exceeding the high-link threshold
 *   m3: Under-linked Courses — courses below the low-link threshold (but > 0)
 *   m4: Over-used Standards  — standards referenced by too many courses
 *   m5: Unused Standards     — standards not referenced by any course
 *
 * Color System (AlertTone → hex):
 *   TONE_COLORS — full saturation, used for text/value emphasis
 *   TONE_MID    — Tailwind 400-level, used for chart bar fills
 *   TONE_SOFT   — pastel, used for borders and subtle card accents
 *   TONE_BG     — gradient backgrounds for metric cards
 *
 *
 * @module metricsEngine
 */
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

// ── Helper to safely convert Firestore map-objects to arrays ──────
/**
 * Normalizes Firestore data that may arrive as an array OR a map-object.
 * Firestore stores arrays as objects with numeric keys when read via REST,
 * so { "0": item, "1": item } must be converted to [item, item].
 */
export function toArray<T>(v: T[] | Record<string, T> | null | undefined): T[] {
	if (Array.isArray(v)) return v;
	if (v && typeof v === 'object') return Object.values(v);
	return [];
}

function isNonNullRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function toRecordArray<T = Record<string, unknown>>(value: unknown): T[] {
	return toArray(value as T[] | Record<string, T> | null | undefined).filter((item): item is T => isNonNullRecord(item)) as T[];
}

// ── Types ──────────────────────────────────────────────────
/** Severity indicator for a metric — drives color-coding across the UI */
export type AlertTone = 'good' | 'warn' | 'bad' | 'neutral';

/** Canonical tone → hex color mapping (single source of truth) */
export const TONE_COLORS: Record<AlertTone, string> = {
	bad: '#ef4444',
	warn: '#f59e0b',
	good: '#22c55e',
	neutral: '#9ca3af'
};

/** Soft tone colors for borders and chart fills (matches KeyMetrics card border style) */
export const TONE_SOFT: Record<AlertTone, string> = {
	bad: '#fca5a5',
	warn: '#fcd34d',
	good: '#86efac',
	neutral: '#d1d5db'
};

/** Mid-range tone colors for chart bar fills (Tailwind 400-level, between SOFT and COLORS) */
export const TONE_MID: Record<AlertTone, string> = {
	bad: '#f87171',
	warn: '#fbbf24',
	good: '#4ade80',
	neutral: '#9ca3af'
};

/** Canonical tone → background gradient (matches KeyMetrics card style) */
export const TONE_BG: Record<AlertTone, string> = {
	bad: 'linear-gradient(135deg, #fef2f2 0%, #ffffff 100%)',
	warn: 'linear-gradient(135deg, #fffbeb 0%, #ffffff 100%)',
	good: 'linear-gradient(135deg, #f0fdf4 0%, #ffffff 100%)',
	neutral: 'linear-gradient(135deg, #f9fafb 0%, #ffffff 100%)'
};

/** Canonical tone → CSS row class for table row coloring */
export function toneToRowClass(tone: AlertTone): string {
	if (tone === 'bad') return 'row-bad';
	if (tone === 'warn') return 'row-warn';
	if (tone === 'good') return 'row-good';
	return '';
}

/**
 * Configurable percentage thresholds for flagging courses and standards.
 * Admins can override these via the ThresholdSettings panel;
 * values persist in localStorage under `STORAGE_KEY`.
 */
export interface Thresholds {
	/** Max % of standards a single course should link to (e.g., 30 = 30%) */
	courseHighPercent: number;
	/** Min % of standards a course should link to (e.g., 5 = 5%) */
	courseLowPercent: number;
	/** Max % of courses that reference a single standard (e.g., 60 = 60%) */
	standardHighPercent: number;
	/** Min % of courses — typically 0 to flag completely unused standards */
	standardLowPercent: number;
}

/** A single computed metric (e.g., "Unlinked Courses: 3") with display metadata */
export interface MetricResult {
	/** Stable identifier (m1–m5) used as a key in card/column lookups */
	key: string;
	label: string;
	value: number;
	tone: AlertTone;
	/** Human-readable explanation shown below the value */
	subtitle: string;
}

/** Full output from `computeMetrics()` — feeds the Alerts grid and KeyAlertsPanel */
export interface MetricsOutput {
	metrics: MetricResult[];
	thresholds: Thresholds;
	totalCourses: number;
	totalValidStandards: number;
}

// ── Helpers ────────────────────────────────────────────────

/**
 * Get linked standards count for a course
 * Checks Client_Mappings first (if provided), then falls back to course.Objectives
 * @param course The course to check
 * @param validCodes Optional set of valid CAPTE standard codes to filter by
 * @param clientMappings Optional client mappings lookup map
 */
export function courseLinkedCount(
	course: Course,
	validCodes?: Set<string>,
	clientMappings?: Map<string, any>
): number {
	// Extract CAPTE standards from objectives, flatten and dedupe
	const linkedStandards = new Set<string>();

	// Prefer Client_Mappings data if available (more authoritative)
	const code = course.CourseID ?? course.id;
	let objectives: any[] = [];

	if (clientMappings && code) {
		const cm = clientMappings.get(code);
		if (cm) {
			objectives = toArray(cm.Objectives).filter((objective) => objective != null);
		}
	}

	// Fall back to course objectives if no client mapping found
	if (objectives.length === 0) {
		objectives = toArray(course.Objectives).filter((objective) => objective != null);
	}

	for (const obj of objectives) {
		const standards = toArray((obj as { CAPTEStandards?: string[] | Record<string, string> | null })?.CAPTEStandards);
		for (const std of standards) {
			if (std && (!validCodes || validCodes.has(String(std)))) {
				linkedStandards.add(String(std));
			}
		}
	}

	return linkedStandards.size;
}

// ── Thresholds ─────────────────────────────────────────────

/** Returns the built-in threshold defaults (used when no custom thresholds are stored) */
export function getDefaultThresholds(): Thresholds {
	return {
		courseHighPercent: DEFAULT_THRESHOLDS.COURSE_HIGH_PERCENT,
		courseLowPercent: DEFAULT_THRESHOLDS.COURSE_LOW_PERCENT,
		standardHighPercent: DEFAULT_THRESHOLDS.STANDARD_HIGH_PERCENT,
		standardLowPercent: DEFAULT_THRESHOLDS.STANDARD_LOW_PERCENT
	};
}

/** Merges user-customized thresholds with defaults, falling back per-field */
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

/**
 * Produces the five accreditation health metrics from raw data.
 *
 * @param courses       All DPT courses from Firestore
 * @param standards     CAPTE standard definitions (filtered by year)
 * @param customThresholds  Admin-configured threshold overrides (nullable)
 * @param clientMappings    Admin-curated course→standard mappings (takes priority over course.Objectives)
 * @returns MetricsOutput with metric values, resolved thresholds, and totals
 */
export function computeMetrics(
	courses: Course[],
	standards: CAPTEStandard[],
	customThresholds?: Partial<Thresholds> | null,
	clientMappings?: any[]
): MetricsOutput {
	const safeCourses = toRecordArray<Course>(courses);
	const safeStandards = toRecordArray<CAPTEStandard>(standards);
	const t = resolveThresholds(safeCourses, safeStandards, customThresholds);

	// Build set of valid standard codes to filter out junk/legacy entries
	const validCodes = new Set(
		safeStandards
			.filter((s) => s.objective_code)
			.map((s) => s.objective_code)
	);

	const totalStandards = validCodes.size || MIN_DIVISOR;
	const totalCourses = safeCourses.length || MIN_DIVISOR;

	// Calculate percentage thresholds as absolute numbers
	const courseHighCount = Math.ceil((t.courseHighPercent / 100) * totalStandards);
	const courseLowCount = Math.ceil((t.courseLowPercent / 100) * totalStandards);
	const standardHighCount = Math.ceil((t.standardHighPercent / 100) * totalCourses);

	// Build Client_Mappings lookup for mapping data
	const clientMappingMap = new Map<string, any>();
	if (clientMappings && Array.isArray(clientMappings)) {
		for (const cm of toRecordArray(clientMappings)) {
			const code = String((cm as any).CourseID ?? (cm as any).id ?? '').trim();
			if (code) {
				clientMappingMap.set(code, {
					...cm,
					Objectives: toArray((cm as any).Objectives).filter((objective) => objective != null)
				});
			}
		}
	}

	const unlinked = safeCourses.filter((c) => courseLinkedCount(c, validCodes, clientMappingMap) === 0);
	const overLinked = safeCourses.filter(
		(c) => courseLinkedCount(c, validCodes, clientMappingMap) > courseHighCount
	);
	const underLinked = safeCourses.filter((c) => {
		const count = courseLinkedCount(c, validCodes, clientMappingMap);
		return count > 0 && count < courseLowCount;
	});

	// Standard usage: count how many courses reference each standard
	const usageMap = new Map<string, number>();
	for (const c of safeCourses) {
		// Get objectives from Client_Mappings or course
		const code = c.CourseID ?? c.id;
		let objectives: any[] = [];

		if (code) {
			const cm = clientMappingMap.get(code);
			if (cm) {
				objectives = toArray(cm.Objectives).filter((objective) => objective != null);
			}
		}

		if (objectives.length === 0) {
			objectives = toArray(c.Objectives).filter((objective) => objective != null);
		}

		// Extract unique CAPTE standards
		const linkedStandards = new Set<string>();
		for (const obj of objectives) {
			const standards = toArray((obj as { CAPTEStandards?: string[] | Record<string, string> | null })?.CAPTEStandards);
			for (const std of standards) {
				if (std && validCodes.has(String(std))) {
					linkedStandards.add(String(std));
				}
			}
		}

		for (const sid of linkedStandards) {
			usageMap.set(sid, (usageMap.get(sid) ?? 0) + 1);
		}
	}

	const overUsed = safeStandards.filter(
		(s) => (usageMap.get(s.objective_code ?? '') ?? 0) > standardHighCount
	);
	const unused = safeStandards.filter((s) => (usageMap.get(s.objective_code ?? '') ?? 0) === 0);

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
			subtitle: `courses linked to more than ${courseHighCount} standards (>${t.courseHighPercent}% of ${totalStandards})`
		},
		{
			key: 'm3',
			label: 'Under-linked Courses',
			value: underLinked.length,
			tone: tone(underLinked.length, 3),
			subtitle: `courses linked to fewer than ${courseLowCount} standards (<${t.courseLowPercent}% of ${totalStandards})`
		},
		{
			key: 'm4',
			label: 'Over-used Standards',
			value: overUsed.length,
			tone: tone(overUsed.length, 2),
			subtitle: `standards used by more than ${standardHighCount} courses (>${t.standardHighPercent}% of ${totalCourses})`
		},
		{
			key: 'm5',
			label: 'Unused Standards',
			value: unused.length,
			tone: tone(unused.length, 3),
			subtitle: 'standards in 0 courses'
		}
	];

	return {
		metrics,
		thresholds: t,
		totalCourses: safeCourses.length,
		totalValidStandards: validCodes.size
	};
}

// ── Classification (for row coloring) ─────────────────────

/**
 * Determines the AlertTone for a course based on its linked-standard count.
 * Used to color-code rows in the Overview and StandardsMapping tables.
 */
export function classifyCourse(
	course: Course,
	thresholds: Thresholds,
	totalStandards: number,
	validCodes?: Set<string>,
	clientMappings?: Map<string, any>
): AlertTone {
	const count = courseLinkedCount(course, validCodes, clientMappings);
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

/**
 * Determines the AlertTone for a CAPTE standard based on how many courses reference it.
 * bad = unused (0 courses), warn = over-used, good = healthy usage range.
 */
export function classifyStandard(
	standard: CAPTEStandard,
	courses: Course[],
	thresholds: Thresholds,
	clientMappings?: Map<string, any>
): AlertTone {
	const sid = standard.objective_code ?? '';
	const safeCourses = toRecordArray<Course>(courses);

	// Count how many courses link to this standard (using Client_Mappings when available)
	let usage = 0;
	for (const c of safeCourses) {
		const code = c.CourseID ?? (c as any).id;
		let objectives: any[] = [];

		if (clientMappings && code) {
			const cm = clientMappings.get(code);
			if (cm) {
				objectives = toArray(cm.Objectives).filter((objective) => objective != null);
			}
		}

		if (objectives.length === 0) {
			objectives = toArray(c.Objectives).filter((objective) => objective != null);
		}

		for (const obj of objectives) {
			const stds = toArray((obj as { CAPTEStandards?: string[] | Record<string, string> | null })?.CAPTEStandards);
			for (const std of stds) {
				if (String(std) === String(sid)) {
					usage++;
					break; // count each course only once per standard
				}
			}
		}
  }

	if (usage === 0) return 'bad';

	const standardHighCount = Math.ceil(
		(thresholds.standardHighPercent / 100) * (safeCourses.length || MIN_DIVISOR)
	);
	if (usage > standardHighCount) return 'warn';
	return 'good';
}

// ── localStorage persistence ──────────────────────────────

/** Reads admin-set thresholds from localStorage (returns null if none or reset) */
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

/** Persists custom thresholds to localStorage with a timestamp */
export function saveCustomThresholds(thresholds: Partial<Thresholds>): void {
	if (typeof window === 'undefined') return;
	localStorage.setItem(
		STORAGE_KEY,
		JSON.stringify({ ...thresholds, resetToAuto: false, updatedAt: Date.now() })
	);
}

/** Removes custom thresholds from localStorage, reverting to defaults */
export function resetCustomThresholds(): void {
	if (typeof window === 'undefined') return;
	localStorage.removeItem(STORAGE_KEY);
}
