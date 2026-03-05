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
  Integrates KeyAlertsPanel as a toggleable overlay.
-->
<script lang="ts">
	import './admin.css';
	import { fetchFromAPI, API_BASE } from '$lib/api';
	import { authStore } from '$lib/stores/auth';
	import { untrack } from 'svelte';
	import type { CAPTEStandard, Course, ClientMapping } from '$lib/types';
	import MiniChart from '$lib/components/MiniChart.svelte';
	import {
		computeMetrics,
		classifyCourse,
		classifyStandard,
		resolveThresholds,
		TONE_COLORS,
		TONE_SOFT,
		TONE_BG,
		type AlertTone,
		type MetricResult
	} from '$lib/utils/metricsEngine';
	import { getThresholds } from '$lib/stores/thresholds.svelte';
	import KeyAlertsPanel from '$lib/components/admin/KeyAlertsPanel.svelte';
	import { getAdminNav, setAdminNav } from '$lib/stores/adminNav.svelte';
	import { tick } from 'svelte';

	// --- State ---
	let courses = $state<Course[]>([]);
	let standards = $state<CAPTEStandard[]>([]);
	let clientMappings = $state<ClientMapping[]>([]);
	let loading = $state(true);
	let error = $state('');
	let viewMode = $state<'course' | 'standard'>('course');
	let expandedId = $state<string | null>(null);
	let searchQuery = $state('');
	let showAlertCards = $state(true);
	let showSidebar = $state(false);
	let sidebarWidth = $state(480);

	// --- Editor State (By Course) ---
	let editingCourseId = $state<string | null>(null);
	let editStandards = $state<Set<string>>(new Set());
	let editSearchQuery = $state('');
	let saving = $state(false);
	let saveError = $state('');
	let saveSuccess = $state('');
	let activeEditSection = $state<string | null>(null);

	// --- Editor State (By Standard) ---
	let editingStandardCode = $state<string | null>(null);
	let editCourses = $state<Set<string>>(new Set());
	let editCourseSearchQuery = $state('');
	let activeEditSemester = $state<string | null>(null);

	// --- Derived ---

	// Set of valid CAPTE standard codes for filtering out junk/legacy entries
	let validStandardCodes = $derived(
		new Set(standards.filter((s) => s.objective_code).map((s) => s.objective_code))
	);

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
							if (!validStandardCodes.has(std)) continue;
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
							if (!validStandardCodes.has(std)) continue;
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
		const totalStandards = standards.filter((s) => !!s.objective_code).length;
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

	// Compute alert metrics for the cards
	let metricsOutput = $derived.by(() => {
		const thresholds = getThresholds();
		return computeMetrics(courses, standards, thresholds, clientMappings);
	});

	// Build lookup map for row-level tone classification
	let clientMappingMap = $derived.by(() => {
		const map = new Map<string, any>();
		for (const cm of clientMappings) {
			const code = cm.CourseID ?? cm.id;
			if (code) map.set(code, cm);
		}
		return map;
	});

	let resolvedThresholds = $derived(resolveThresholds(courses, standards, getThresholds()));

	function toneToColor(tone: AlertTone): string {
		return TONE_SOFT[tone];
	}

	// Group standards by prefix (7A, 7B, 7C, 7D)
	let standardsByGroup = $derived.by(() => {
		const groups = new Map<string, CAPTEStandard[]>();
		const filtered = standards.filter((s) => {
			const code = (s.objective_code ?? s.id ?? '').toUpperCase();
			if (!s.objective_code) return false;
			if (!searchQuery) return true;
			const q = searchQuery.toLowerCase();
			return (
				code.toLowerCase().includes(q) ||
				(s.objective_text ?? '').toLowerCase().includes(q)
			);
		});
		for (const s of filtered) {
			const code = (s.objective_code ?? s.id ?? '').toUpperCase();
			// Extract group: "7A", "7B", "7C", "7D" from codes like "7A.01", "7B1", "7D1C4"
			const match = code.match(/^(7[A-D])/);
			const group = match ? match[1] : 'Other';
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
			const code = (s.objective_code ?? s.id ?? '').toUpperCase();
			return !!s.objective_code;
		});
		if (!editSearchQuery) return series7;
		const q = editSearchQuery.toLowerCase();
		return series7.filter((s) => {
			const code = (s.objective_code ?? s.id ?? '').toLowerCase();
			const text = (s.objective_text ?? '').toLowerCase();
			return code.includes(q) || text.includes(q);
		});
	});

	let editStandardsByGroup = $derived.by(() => {
		const groups = new Map<string, CAPTEStandard[]>();
		for (const s of filteredEditStandards) {
			const code = (s.objective_code ?? s.id ?? '').toUpperCase();
			const match = code.match(/^(7[A-D])/);
			const group = match ? match[1] : 'Other';
			if (!groups.has(group)) groups.set(group, []);
			groups.get(group)!.push(s);
		}
		return groups;
	});

	// Standards for the currently active tab (empty when no section selected)
	let activeEditSectionStandards = $derived(
		activeEditSection ? (editStandardsByGroup.get(activeEditSection) ?? []) : []
	);

	// Keep activeEditSection valid when groups change (e.g. after clearing search)
	$effect(() => {
		const groups = Array.from(editStandardsByGroup.keys()).sort();
		if (editingCourseId && !editSearchQuery) {
			if (activeEditSection === null || !editStandardsByGroup.has(activeEditSection)) {
				activeEditSection = groups.length > 0 ? groups[0] : null;
			}
		}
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
		// Default to first available group section
		const groups = Array.from(editStandardsByGroup.keys()).sort();
		activeEditSection = groups.length > 0 ? groups[0] : null;
	}

	function cancelEditing() {
		editingCourseId = null;
		editStandards = new Set();
		editSearchQuery = '';
		saveError = '';
		activeEditSection = null;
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
				const section = match ? match[1] : 'Other';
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

	// --- By Standard Editor ---

	function startEditingStandard(standardCode: string) {
		editingStandardCode = standardCode;
		editCourseSearchQuery = '';
		saveError = '';
		saveSuccess = '';
		// Load current courses for this standard
		const currentCourses = standardToCourses.get(standardCode) ?? new Set();
		editCourses = new Set(currentCourses);
		// Set default semester tab
		const semesters = Array.from(editCoursesBySemester.keys()).sort();
		activeEditSemester = semesters[0] ?? null;
	}

	function cancelEditingStandard() {
		editingStandardCode = null;
		editCourses = new Set();
		editCourseSearchQuery = '';
		saveError = '';
		activeEditSemester = null;
	}

	function toggleEditCourse(courseCode: string) {
		const next = new Set(editCourses);
		if (next.has(courseCode)) {
			next.delete(courseCode);
		} else {
			next.add(courseCode);
		}
		editCourses = next;
	}

	async function saveStandardMapping() {
		if (!editingStandardCode) return;

		const token = $authStore.token;
		if (!token) {
			saveError = 'Not authenticated. Please sign in again.';
			return;
		}

		saving = true;
		saveError = '';
		saveSuccess = '';

		try {
			const previousCourses = standardToCourses.get(editingStandardCode) ?? new Set();
			const addedCourses = Array.from(editCourses).filter(c => !previousCourses.has(c));
			const removedCourses = Array.from(previousCourses).filter(c => !editCourses.has(c));

			// Determine the CAPTE section prefix for grouping (e.g., "7A" from "7A.01")
			const sectionMatch = editingStandardCode.match(/^(\d+[A-Z]+)/);
			const section = sectionMatch ? sectionMatch[1] : editingStandardCode;

			for (const courseCode of addedCourses) {
				const existing = clientMappings.find(cm => (cm.CourseID ?? cm.id) === courseCode);
				const course = courses.find(c => (c.CourseID ?? c.id) === courseCode);

				if (existing) {
					// Add standard to existing mapping's objectives
					const objs = Array.isArray(existing.Objectives) ? [...existing.Objectives] : [];
					// Find or create the section objective
					let sectionObj = objs.find((o: any) =>
						o.CAPTEStandards?.some((s: string) => s.startsWith(section))
					);
					if (sectionObj) {
						if (!sectionObj.CAPTEStandards.includes(editingStandardCode)) {
							sectionObj.CAPTEStandards = [...sectionObj.CAPTEStandards, editingStandardCode];
						}
					} else {
						objs.push({
							Description: `Section ${section} Standards`,
							CAPTEStandards: [editingStandardCode]
						});
					}
					await fetch(`${API_BASE}/client_mappings/${existing.id}`, {
						method: 'PUT',
						headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
						body: JSON.stringify({ Objectives: objs })
					}).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); });
				} else {
					// Create new mapping for this course
					await fetch(`${API_BASE}/client_mappings`, {
						method: 'POST',
						headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
						body: JSON.stringify({
							CourseID: courseCode,
							CourseName: course?.CourseName ?? null,
							Objectives: [{ Description: `Section ${section} Standards`, CAPTEStandards: [editingStandardCode] }]
						})
					}).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); });
				}
			}

			for (const courseCode of removedCourses) {
				const existing = clientMappings.find(cm => (cm.CourseID ?? cm.id) === courseCode);
				if (!existing) continue;

				const objs = (Array.isArray(existing.Objectives) ? existing.Objectives : []).map((o: any) => ({
					...o,
					CAPTEStandards: (o.CAPTEStandards ?? []).filter((s: string) => s !== editingStandardCode)
				})).filter((o: any) => o.CAPTEStandards.length > 0);

				if (objs.length > 0) {
					await fetch(`${API_BASE}/client_mappings/${existing.id}`, {
						method: 'PUT',
						headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
						body: JSON.stringify({ Objectives: objs })
					}).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); });
				} else {
					await fetch(`${API_BASE}/client_mappings/${existing.id}`, {
						method: 'DELETE',
						headers: { Authorization: `Bearer ${token}` }
					}).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); });
				}
			}

			saveSuccess = 'Mapping saved successfully!';
			setTimeout(() => { saveSuccess = ''; }, 3000);
			await loadData();
			editingStandardCode = null;
			editCourses = new Set();
		} catch (e: unknown) {
			saveError = e instanceof Error ? e.message : 'Failed to save mapping';
		} finally {
			saving = false;
		}
	}

	// Filtered courses for By Standard editor
	let filteredEditCourses = $derived(
		editCourseSearchQuery.trim()
			? courses.filter(c => {
				const q = editCourseSearchQuery.toLowerCase();
				return (c.CourseID ?? '').toLowerCase().includes(q) ||
					(c.CourseName ?? '').toLowerCase().includes(q);
			})
			: courses
	);

	// Group courses by semester for the editor
	let editCoursesBySemester = $derived.by(() => {
		const map = new Map<string, typeof courses>();
		for (const c of filteredEditCourses) {
			const sem = c.Timeline || 'Other';
			if (!map.has(sem)) map.set(sem, []);
			map.get(sem)!.push(c);
		}
		return map;
	});

	// Courses for the currently active semester tab (By Standard editor)
	let activeEditSemesterCourses = $derived(
		activeEditSemester ? (editCoursesBySemester.get(activeEditSemester) ?? []) : []
	);

	// Keep activeEditSemester valid when semesters change
	$effect(() => {
		const semesters = Array.from(editCoursesBySemester.keys()).sort();
		if (editingStandardCode && !editCourseSearchQuery) {
			if (activeEditSemester === null || !editCoursesBySemester.has(activeEditSemester)) {
				activeEditSemester = semesters.length > 0 ? semesters[0] : null;
			}
		}
	});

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
				year: Number(c.year ?? (c as any).Year ?? 0),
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

	// --- Text Differentiation ---
	// For standards in the same section, find sub-groups by code prefix (e.g., 7D1, 7D2)
	// then within each sub-group find the shared word prefix and bold the unique tail.

	// Core prefix detection: finds longest common word prefix across a set of standards
	function computePrefixDiff(stds: CAPTEStandard[]): Map<string, { common: string; unique: string }> {
		const texts = stds.map(s => ({
			code: s.objective_code ?? s.id ?? '',
			text: s.objective_text ?? s.description ?? ''
		}));
		if (texts.length <= 1) {
			return new Map(texts.map(t => [t.code, { common: t.text, unique: '' }]));
		}
		const wordArrays = texts.map(t => t.text.split(/\s+/));
		const minLen = Math.min(...wordArrays.map(w => w.length), 20);
		let commonPrefixLen = 0;
		for (let i = 0; i < minLen; i++) {
			if (wordArrays.every(w => w[i] === wordArrays[0][i])) {
				commonPrefixLen = i + 1;
			} else break;
		}
		if (commonPrefixLen < 3) {
			return new Map(texts.map(t => [t.code, { common: t.text, unique: '' }]));
		}
		return new Map(texts.map(t => {
			const words = t.text.split(/\s+/);
			return [t.code, {
				common: words.slice(0, commonPrefixLen).join(' '),
				unique: words.slice(commonPrefixLen).join(' ')
			}];
		}));
	}

	// Wrapper: splits a section group into sub-groups by code prefix, then runs prefix diff per sub-group
	function computeDifferentiatedText(groupStandards: CAPTEStandard[]): Map<string, { common: string; unique: string }> {
		const result = new Map<string, { common: string; unique: string }>();

		// Extract sub-prefix from codes: "7A.01"→"7A", "7D1.03"→"7D1", "7B2.01"→"7B2"
		const subGroups = new Map<string, CAPTEStandard[]>();
		for (const s of groupStandards) {
			const code = (s.objective_code ?? s.id ?? '').toUpperCase();
			const subMatch = code.match(/^(7[A-D]\d*[A-Z]*)/);
			const subKey = subMatch ? subMatch[1] : code;
			if (!subGroups.has(subKey)) subGroups.set(subKey, []);
			subGroups.get(subKey)!.push(s);
		}

		// Sub-groups with 3+ members get their own fine-grained prefix detection
		const smallGroupStandards: CAPTEStandard[] = [];
		for (const [, subStds] of subGroups) {
			if (subStds.length >= 3) {
				const subMap = computePrefixDiff(subStds);
				for (const [code, parts] of subMap) result.set(code, parts);
			} else {
				smallGroupStandards.push(...subStds);
			}
		}

		// Remaining small sub-groups processed as one flat group
		if (smallGroupStandards.length > 1) {
			const flatMap = computePrefixDiff(smallGroupStandards);
			for (const [code, parts] of flatMap) result.set(code, parts);
		} else {
			for (const s of smallGroupStandards) {
				const code = s.objective_code ?? s.id ?? '';
				result.set(code, { common: s.objective_text ?? '', unique: '' });
			}
		}

		return result;
	}

	let differentiatedTexts = $derived.by(() => {
		const result = new Map<string, { common: string; unique: string }>();
		for (const [, stds] of standardsByGroup) {
			const groupMap = computeDifferentiatedText(stds);
			for (const [code, parts] of groupMap) {
				result.set(code, parts);
			}
		}
		return result;
	});

	// Load on mount (untrack prevents re-triggering if loadData reads reactive state)
	$effect(() => {
		void untrack(() => loadData());
	});

	// Watch for cross-component navigation from KeyAlertsPanel sidebar
	// Guard on !loading so that cross-tab navigation waits for data to finish loading
	// before attempting to scroll (DOM rows don't exist until loadData completes)
	$effect(() => {
		const nav = getAdminNav();
		if (nav && !loading) {
			viewMode = nav.type === 'course' ? 'course' : 'standard';
			expandedId = nav.code;
			setAdminNav(null);
			tick().then(() => {
				const el = document.querySelector(`[data-code="${nav.code}"]`);
				if (el) {
					el.scrollIntoView({ behavior: 'smooth', block: 'center' });
					el.classList.add('highlight-flash');
					setTimeout(() => el.classList.remove('highlight-flash'), 1500);
				}
			});
		}
	});
</script>

<div class="admin-card standards-mapping" style="transition: margin-right 0.3s; margin-right: {showSidebar ? sidebarWidth + 'px' : '0'}">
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
				onclick={() => showSidebar = !showSidebar}
				class:active={showSidebar}
			>
				<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<path stroke-linecap="round" stroke-linejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
				</svg>
				{showSidebar ? "Hide Details" : "Show Details"}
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

		<!-- Alert Cards -->
		{#if courses.length > 0 && standards.length > 0}
			<div class="alert-cards">
				{#each metricsOutput.metrics as metric}
					{@const metricTotal = metric.key.startsWith('m4') || metric.key.startsWith('m5') ? metricsOutput.totalValidStandards : metricsOutput.totalCourses}
					<!-- svelte-ignore a11y_click_events_have_key_events -->
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<div
						class="alert-card"
						style="cursor: pointer; border-left: 3px solid {toneToColor(metric.tone)}; background: {TONE_BG[metric.tone]}"
						onclick={() => showSidebar = !showSidebar}
						title={metric.subtitle}
					>
						<div class="alert-card-header">
							<span class="alert-card-title">{metric.label}</span>
							<span class="alert-tone-badge" style="background: {TONE_BG[metric.tone]}; color: {TONE_COLORS[metric.tone]}; border: 1px solid {TONE_SOFT[metric.tone]}">{metric.tone}</span>
						</div>
						<span class="alert-card-value" style="color: {TONE_COLORS[metric.tone]}">{metric.value}</span>
						<p class="alert-card-subtitle">{metric.subtitle}</p>
						<div class="alert-card-chart">
							<MiniChart
								value={metricTotal - metric.value}
								total={metricTotal}
								tone={metric.tone}
							/>
						</div>
					</div>
				{/each}
			</div>
		{/if}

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
							{@const courseTone = classifyCourse(course, resolvedThresholds, standards.length, validStandardCodes, clientMappingMap)}
							<tr
								class="mapping-row"
								class:expanded={isExpanded}
								data-code={code}
								onclick={() => toggleMappingRow(code)}
								style="border-left: 3px solid {toneToColor(courseTone)}"
							>
								<td class="code-cell">
									{code}
								</td>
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

													<div class="editor-two-panel">
														<!-- Left Rail: Group Tabs -->
														<div class="editor-rail">
															{#each Array.from(editStandardsByGroup.entries()).sort(([a], [b]) => a.localeCompare(b)) as [group, groupStds]}
																{@const groupSelectedCount = groupStds.filter(s => editStandards.has(s.objective_code ?? s.id ?? '')).length}
																<!-- svelte-ignore a11y_click_events_have_key_events -->
																<!-- svelte-ignore a11y_no_static_element_interactions -->
																<div
																	class="editor-rail-tab"
																	class:active={activeEditSection === group}
																	onclick={(e) => { e.stopPropagation(); activeEditSection = group; }}
																>
																	<span class="editor-rail-label">{group}</span>
																	<span class="editor-rail-count">{groupSelectedCount}/{groupStds.length}</span>
																	{#if groupSelectedCount > 0}
																		<span class="editor-rail-dot"></span>
																	{/if}
																</div>
															{/each}
														</div>

														<!-- Right Panel: Standards Checklist -->
														<div class="editor-panel">
															{#if editSearchQuery}
																<!-- Flat list: all matching standards across all groups -->
																{#each filteredEditStandards as std}
																	{@const stdCode = std.objective_code ?? std.id ?? ''}
																	{@const selected = editStandards.has(stdCode)}
																	{@const desc = std.objective_text ?? ''}
																	<label
																		class="editor-check-item"
																		class:selected
																		onclick={(e) => e.stopPropagation()}
																	>
																		<input
																			type="checkbox"
																			checked={selected}
																			onchange={() => toggleEditStandard(stdCode)}
																			onclick={(e) => e.stopPropagation()}
																		/>
																		<span class="editor-check-code">{stdCode}</span>
																		{#if desc}
																			{@const edDiff = differentiatedTexts.get(stdCode)}
																			<span class="editor-check-desc" title={desc}>
																				{#if edDiff && edDiff.unique}
																					{edDiff.common} <strong>{edDiff.unique}</strong>
																				{:else}
																					{desc}
																				{/if}
																			</span>
																		{/if}
																	</label>
																{/each}
																{#if filteredEditStandards.length === 0}
																	<div class="editor-panel-empty">No standards match your search.</div>
																{/if}
															{:else}
																<!-- Tab-filtered: only active section -->
																{#each activeEditSectionStandards as std}
																	{@const stdCode = std.objective_code ?? std.id ?? ''}
																	{@const selected = editStandards.has(stdCode)}
																	{@const desc = std.objective_text ?? ''}
																	<label
																		class="editor-check-item"
																		class:selected
																		onclick={(e) => e.stopPropagation()}
																	>
																		<input
																			type="checkbox"
																			checked={selected}
																			onchange={() => toggleEditStandard(stdCode)}
																			onclick={(e) => e.stopPropagation()}
																		/>
																		<span class="editor-check-code">{stdCode}</span>
																		{#if desc}
																			{@const edDiff = differentiatedTexts.get(stdCode)}
																			<span class="editor-check-desc" title={desc}>
																				{#if edDiff && edDiff.unique}
																					{edDiff.common} <strong>{edDiff.unique}</strong>
																				{:else}
																					{desc}
																				{/if}
																			</span>
																		{/if}
																	</label>
																{/each}
																{#if activeEditSectionStandards.length === 0 && activeEditSection}
																	<div class="editor-panel-empty">No standards in section {activeEditSection}.</div>
																{/if}
															{/if}
														</div>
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
																	{@const chipDiff = differentiatedTexts.get(stdCode)}
																	<span class="std-chip-desc">
																		{#if chipDiff && chipDiff.unique}
																			{chipDiff.common} <strong><em>{chipDiff.unique}</em></strong>
																		{:else}
																			{desc}
																		{/if}
																	</span>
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
									{@const code = std.objective_code ?? std.id ?? ''}
									{@const linkedCourses = standardToCourses.get(code) ?? new Set()}
									{@const isExpanded = expandedId === code}
									{@const text = std.objective_text ?? std.description ?? ''}
									{@const stdTone = classifyStandard(std, courses, resolvedThresholds, clientMappingMap)}
									{@const diff = differentiatedTexts.get(code)}
									<tr
										class="mapping-row"
										class:expanded={isExpanded}
										data-code={code}
										onclick={() => toggleMappingRow(code)}
										style="border-left: 3px solid {toneToColor(stdTone)}"
									>
										<td class="code-cell">
											{code}
										</td>
										<td class="description-cell">
											{#if diff && diff.unique}
												{diff.common} <strong>{diff.unique}</strong>
											{:else}
												{text}
											{/if}
										</td>
										<td>
											<span class="metric-badge" style="background: {TONE_BG[stdTone]}; color: {TONE_COLORS[stdTone]}; border: 1px solid {TONE_SOFT[stdTone]}">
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
													<p class="standard-full-description">{text}</p>
													{#if editingStandardCode === code}
														<!-- Course Editor for this standard -->
														<div class="editor-section">
															<div class="editor-header">
																<h4>Edit Courses for {code}</h4>
																<span class="edit-count">{editCourses.size} selected</span>
															</div>

															{#if saveError}
																<div class="alert-error">{saveError}</div>
															{/if}

															<input
																type="text"
																class="search-input editor-search"
																placeholder="Filter courses..."
																bind:value={editCourseSearchQuery}
																onclick={(e) => e.stopPropagation()}
															/>

															<div class="editor-two-panel">
																<!-- Left Rail: Semester Tabs -->
																<div class="editor-rail">
																	{#each Array.from(editCoursesBySemester.entries()).sort(([a], [b]) => a.localeCompare(b)) as [semester, semCourses]}
																		{@const semSelectedCount = semCourses.filter(c => editCourses.has(c.CourseID ?? c.id ?? '')).length}
																		<!-- svelte-ignore a11y_click_events_have_key_events -->
																		<!-- svelte-ignore a11y_no_static_element_interactions -->
																		<div
																			class="editor-rail-tab"
																			class:active={activeEditSemester === semester}
																			onclick={(e) => { e.stopPropagation(); activeEditSemester = semester; }}
																		>
																			<span class="editor-rail-label">{semester}</span>
																			<span class="editor-rail-count">{semSelectedCount}/{semCourses.length}</span>
																			{#if semSelectedCount > 0}
																				<span class="editor-rail-dot"></span>
																			{/if}
																		</div>
																	{/each}
																</div>

																<!-- Right Panel: Course Checklist -->
																<div class="editor-panel">
																	{#if editCourseSearchQuery}
																		<!-- Flat list: all matching courses across all semesters -->
																		{#each filteredEditCourses as course}
																			{@const cCode = course.CourseID ?? course.id ?? ''}
																			{@const isSelected = editCourses.has(cCode)}
																			<label
																				class="editor-check-item"
																				class:selected={isSelected}
																				onclick={(e) => e.stopPropagation()}
																			>
																				<input
																					type="checkbox"
																					checked={isSelected}
																					onchange={() => toggleEditCourse(cCode)}
																					onclick={(e) => e.stopPropagation()}
																				/>
																				<span class="editor-check-code">{cCode}</span>
																				<span class="editor-check-desc">{course.CourseName ?? ''}</span>
																			</label>
																		{/each}
																		{#if filteredEditCourses.length === 0}
																			<div class="editor-panel-empty">No courses match your search.</div>
																		{/if}
																	{:else}
																		<!-- Tab-filtered: only active semester -->
																		{#each activeEditSemesterCourses as course}
																			{@const cCode = course.CourseID ?? course.id ?? ''}
																			{@const isSelected = editCourses.has(cCode)}
																			<label
																				class="editor-check-item"
																				class:selected={isSelected}
																				onclick={(e) => e.stopPropagation()}
																			>
																				<input
																					type="checkbox"
																					checked={isSelected}
																					onchange={() => toggleEditCourse(cCode)}
																					onclick={(e) => e.stopPropagation()}
																				/>
																				<span class="editor-check-code">{cCode}</span>
																				<span class="editor-check-desc">{course.CourseName ?? ''}</span>
																			</label>
																		{/each}
																		{#if activeEditSemesterCourses.length === 0 && activeEditSemester}
																			<div class="editor-panel-empty">No courses in {activeEditSemester}.</div>
																		{/if}
																	{/if}
																</div>
															</div>

															<div class="editor-actions">
																<button class="btn btn-primary btn-sm" onclick={(e) => { e.stopPropagation(); saveStandardMapping(); }} disabled={saving}>
																	{saving ? 'Saving...' : 'Save Mapping'}
																</button>
																<button class="btn btn-secondary btn-sm" onclick={(e) => { e.stopPropagation(); cancelEditingStandard(); }} disabled={saving}>
																	Cancel
																</button>
															</div>
														</div>
													{:else if linkedCourses.size === 0}
														<p class="empty-note">No courses currently reference this standard.</p>
														{#if $authStore.role === 'admin'}
															<div class="expanded-actions">
																<button class="btn btn-primary btn-sm" onclick={(e) => { e.stopPropagation(); startEditingStandard(code); }}>
																	Edit Courses
																</button>
															</div>
														{/if}
													{:else}
														<div class="course-chips">
															{#each Array.from(linkedCourses).sort() as courseCode}
																<span class="course-chip">
																	<strong>{courseCode}</strong> — {getCourseName(courseCode)}
																</span>
															{/each}
														</div>
														{#if $authStore.role === 'admin'}
															<div class="expanded-actions">
																<button class="btn btn-primary btn-sm" onclick={(e) => { e.stopPropagation(); startEditingStandard(code); }}>
																	Edit Courses
																</button>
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

	<KeyAlertsPanel
		bind:sidebarWidth={sidebarWidth}
		{courses}
		{standards}
		clientMappings={clientMappings}
		isOpen={showSidebar}
		onClose={() => showSidebar = false}
		onNavigateToItem={(type, code) => {
			viewMode = type === 'course' ? 'course' : 'standard';
			expandedId = code;
			tick().then(() => {
				const el = document.querySelector(`[data-code="${code}"]`);
				if (el) {
					el.scrollIntoView({ behavior: 'smooth', block: 'center' });
					el.classList.add('highlight-flash');
					setTimeout(() => el.classList.remove('highlight-flash'), 1500);
				}
			});
		}}
	/>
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

	.mapping-row .description-cell {
		line-height: 1.5;
	}

	.mapping-row.expanded {
		background: var(--admin-primary-bg-soft) !important;
	}

	:global(.mapping-row.highlight-flash) {
		animation: highlightFlash 1.5s ease-out;
	}

	@keyframes highlightFlash {
		0% { background: #bfdbfe; }
		100% { background: transparent; }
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

	.standard-full-description {
		font-size: 0.85rem;
		color: #4b5563;
		line-height: 1.5;
		margin: 0 0 0.75rem 0;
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
		flex-wrap: wrap;
		gap: 0.5rem 0.75rem;
		padding: 0.5rem 0.75rem;
		background: var(--admin-gray-50);
		border: 1px solid var(--admin-gray-200);
		border-radius: var(--admin-radius-md);
	}

	.std-chip-code {
		font-family: monospace;
		font-weight: 600;
		color: var(--admin-success-dark);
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
		background: var(--admin-success-bg);
		color: var(--admin-success-dark);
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
		width: 100%;
	}

	.editor-groups {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		max-height: 480px;
		overflow-y: auto;
		padding-right: 0.25rem;
		border: 1px solid var(--admin-gray-200);
		border-radius: var(--admin-radius-md);
	}

	.editor-group {
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}

	.editor-group + .editor-group {
		border-top: 1px solid var(--admin-gray-200);
	}

	.editor-group-header {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.5rem 0.75rem;
		background: var(--admin-gray-50);
		cursor: pointer;
		user-select: none;
		border-bottom: 1px solid var(--admin-gray-200);
		position: sticky;
		top: 0;
		z-index: 1;
	}

	.editor-group-header:hover {
		background: var(--admin-gray-100);
	}

	.editor-group-chevron {
		font-size: 0.7rem;
		color: var(--admin-gray-500);
	}

	.editor-group-label {
		font-size: var(--admin-font-sm);
		font-weight: 700;
		color: var(--admin-gray-700);
		text-transform: uppercase;
		letter-spacing: 0.03em;
	}

	.editor-group-count {
		margin-left: auto;
		font-size: var(--admin-font-xs);
		color: var(--admin-primary);
		font-weight: 600;
		background: var(--admin-primary-bg);
		padding: 0.15rem 0.5rem;
		border-radius: var(--admin-radius-full);
	}

	/* Two-Panel Editor Layout (By Course) */
	.editor-two-panel {
		display: flex;
		border: 1px solid var(--admin-gray-200);
		border-radius: var(--admin-radius-md);
		max-height: 480px;
		overflow: hidden;
	}

	.editor-rail {
		display: flex;
		flex-direction: column;
		min-width: 110px;
		max-width: 110px;
		border-right: 1px solid var(--admin-gray-200);
		background: var(--admin-gray-50);
		overflow-y: auto;
	}

	.editor-rail-tab {
		display: flex;
		align-items: center;
		gap: 0.375rem;
		padding: 0.625rem 0.75rem;
		cursor: pointer;
		user-select: none;
		border-bottom: 1px solid var(--admin-gray-100);
		font-size: var(--admin-font-sm);
		color: var(--admin-gray-600);
		transition: background 0.15s, color 0.15s;
	}

	.editor-rail-tab:hover {
		background: var(--admin-gray-100);
		color: var(--admin-gray-800);
	}

	.editor-rail-tab.active {
		background: white;
		color: var(--admin-primary);
		font-weight: 700;
		border-right: 2px solid var(--admin-primary);
		margin-right: -1px;
	}

	.editor-rail-label {
		font-weight: inherit;
		font-size: var(--admin-font-sm);
	}

	.editor-rail-count {
		font-size: var(--admin-font-xs);
		color: var(--admin-gray-500);
		margin-left: auto;
	}

	.editor-rail-tab.active .editor-rail-count {
		color: var(--admin-primary);
	}

	.editor-rail-dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--admin-primary);
		flex-shrink: 0;
	}

	.editor-panel {
		flex: 1;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
	}

	.editor-panel-empty {
		padding: 2rem;
		text-align: center;
		color: var(--admin-gray-400);
		font-size: var(--admin-font-sm);
	}

	.editor-checklist {
		display: flex;
		flex-direction: column;
	}

	.editor-check-item {
		display: flex;
		align-items: flex-start;
		gap: 0.625rem;
		padding: 0.5rem 0.75rem;
		cursor: pointer;
		border-bottom: 1px solid var(--admin-gray-100);
		transition: background 0.1s;
	}

	.editor-check-item:last-child {
		border-bottom: none;
	}

	.editor-check-item:hover {
		background: var(--admin-primary-bg-soft);
	}

	.editor-check-item.selected {
		background: #eff6ff;
		border-left: 3px solid var(--admin-primary);
		padding-left: calc(0.75rem - 3px);
	}

	.editor-check-item input[type="checkbox"] {
		margin-top: 0.2rem;
		flex-shrink: 0;
		accent-color: var(--admin-primary);
		width: 1rem;
		height: 1rem;
	}

	.editor-check-code {
		font-family: monospace;
		font-weight: 600;
		font-size: var(--admin-font-sm);
		color: var(--admin-primary);
		white-space: nowrap;
		min-width: 64px;
		flex-shrink: 0;
	}

	.editor-check-desc {
		font-size: var(--admin-font-xs);
		color: var(--admin-gray-600);
		line-height: 1.4;
	}

	.editor-actions {
		display: flex;
		gap: 0.5rem;
		padding: 0.75rem 0 0;
		border-top: 1px solid var(--admin-gray-200);
		position: sticky;
		bottom: 0;
		background: white;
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

		.editor-two-panel {
			flex-direction: column;
			max-height: 560px;
		}

		.editor-rail {
			flex-direction: row;
			max-width: 100%;
			min-width: unset;
			border-right: none;
			border-bottom: 1px solid var(--admin-gray-200);
			overflow-x: auto;
			overflow-y: hidden;
		}

		.editor-rail-tab {
			border-bottom: none;
			border-right: 1px solid var(--admin-gray-100);
			white-space: nowrap;
			padding: 0.5rem 0.625rem;
		}

		.editor-rail-tab.active {
			border-right: 1px solid var(--admin-gray-100);
			border-bottom: 2px solid var(--admin-primary);
			margin-right: 0;
			margin-bottom: -1px;
		}
	}

	.alert-cards {
		display: flex;
		flex-wrap: nowrap;
		gap: 0.5rem;
		padding: 0.5rem 1rem;
		background: #fafafa;
		border-bottom: 1px solid var(--admin-gray-200);
		overflow-x: auto;
	}

	.alert-card {
		padding: 0.5rem 0.65rem;
		border-radius: 6px;
		border: 1px solid #e5e7eb;
		background: white;
		flex: 1 1 0;
		min-width: 160px;
	}

	.alert-card-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		margin-bottom: 0.25rem;
	}

	.alert-card-title {
		font-size: 0.75rem;
		font-weight: 600;
		color: #374151;
	}

	.alert-tone-badge {
		font-size: 0.6rem;
		font-weight: 600;
		padding: 0.1rem 0.35rem;
		border-radius: 9999px;
		text-transform: capitalize;
	}

	.alert-card-value {
		font-size: 1.1rem;
		font-weight: 700;
		display: block;
		margin-bottom: 0.1rem;
	}

	.alert-card-subtitle {
		font-size: 0.65rem;
		color: #6b7280;
		margin: 0 0 0.2rem 0;
		line-height: 1.3;
		overflow: hidden;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		-webkit-box-orient: vertical;
	}

	.alert-card-chart {
		margin-top: 0.125rem;
	}

</style>
