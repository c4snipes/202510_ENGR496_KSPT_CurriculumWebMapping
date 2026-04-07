<!--
  DataEditor.svelte — Admin CRUD Interface for Curriculum & Standards Data

  Provides a tabbed interface for managing two data collections:
  - Curriculum: courses with nested objectives (CAPTE standard links)
  - Standards: CAPTE accreditation standards (7A–7D series)

  Key features:
  - Inline editing with save/cancel per course or standard
  - Expandable course rows showing nested objectives
  - Row color-coding via metricsEngine thresholds (good/warn/bad)
  - Search filtering across both tabs
  - Paginated display with configurable page size
  - Stale data detection (warns after 5 min since last fetch)
  - KeyAlertsPanel integration for coverage metrics sidebar

  Data flow: fetchFromAPI → local $state arrays → filtered/paginated $derived → table rows
  Auth: Reads $authStore for user context (future: gated write operations)
  Cache: Manual fetch with timestamp tracking (no SWR — admin needs fresh data)
-->

<script lang="ts">
import { onMount } from "svelte";
import "./admin.css";
import "./DataEditor.css";
import { authStore } from "$lib/stores/auth";
import {
  API_BASE,
  buildAuthenticatedApiHeaders,
  clearStoredGeminiApiKey,
  fetchFromAPI,
  fetchResponseFromAPI,
  getStoredGeminiApiKey,
  getStoredGeminiApiKeyMode,
  type GeminiApiKeyMode,
  setStoredGeminiApiKey,
  setStoredGeminiApiKeyMode,
} from "$lib/api";
import { logger } from "$lib/utils/logger";
import Pagination from "$lib/components/ui/Pagination.svelte";
import KeyAlertsPanel from "./KeyAlertsPanel.svelte";
import AiMapping from "./AiMapping.svelte";
import UserManualUpload from "./UserManualUpload.svelte";
import { setAdminNav } from '$lib/stores/adminNav.svelte';

import {
  classifyCourse,
  classifyStandard,
  computeMetrics,
  resolveThresholds,
  DEFAULT_THRESHOLDS,
  TONE_COLORS,
  TONE_BG,
  TONE_SOFT,
  type Thresholds,
  type AlertTone,
} from "$lib/utils/metricsEngine";
import { getThresholds } from '$lib/stores/thresholds.svelte';
import MiniChart from '$lib/components/MiniChart.svelte';

type DataType =
  | "curriculum"
  | "courseReview"
  | "standards"
  | "uploads"
  | "aiMappings";

type UploadImportType = "csvUpload" | "capteUpload" | "syllabusUpload" | "userManualUpload";
type CurriculumReviewMode = "view" | "edit";
type CourseReviewMode = "view" | "edit";
type CourseObjectiveRerunScope = "visible" | "selected" | "all";
type ProgramYear = 1 | 2 | 3;
type CapteStandardsSet = {
  id: string;
  set_name?: string | null;
  set_year?: string | null;
  source_type?: string | null;
  source_file_name?: string | null;
  standard_count?: number | null;
  is_active?: boolean;
};

const ALLOWED_SYLLABUS_EXTENSIONS = new Set(["pdf", "doc", "docx"]);
const MAX_SYLLABUS_UPLOAD_SIZE_BYTES = 10 * 1024 * 1024;
const COURSE_RERUN_RATE_LIMIT_COOLDOWN_MS = [15000, 30000, 60000];
const PROGRAM_YEAR_OPTIONS: ProgramYear[] = [1, 2, 3];

let activeDataType: DataType = $state("curriculum");
let activeUploadType: UploadImportType = $state("csvUpload");
let curriculumReviewMode = $state<CurriculumReviewMode>("edit");
let courseReviewMode = $state<CourseReviewMode>("edit");
let courses: any[] = $state([]);
let objectives: any[] = $state([]);
let standards: any[] = $state([]);
let clientMappings: any[] = $state([]);
let clientSyllabusMappings: any[] = $state([]);
let aiMappings: any[] = $state([]);
let loading = $state(false);
let error = $state<string | null>(null);
let successMessage = $state<string | null>(null);
let lastLoadTimestamp = $state<number>(0);
let dataStaleWarning = $state(false);

// Track expanded courses
let expandedCourses = $state<Set<string>>(new Set());
let expandedCourseDirectory = $state<Set<string>>(new Set());
let expandedCourseReviewSyllabi = $state<Set<string>>(new Set());
let courseReviewChunkDetailsByUploadId = $state<Record<string, Record<string, any>>>({});
let courseReviewChunkMessageByUploadId = $state<Record<string, string | null>>({});
let loadingCourseReviewChunkUploadId = $state<string | null>(null);
let openingCourseReviewSourceUploadId = $state<string | null>(null);
let courseReviewFocusedUploadId = $state<string | null>(null);

// Pagination state
let coursesPage = $state(1);
let coursesPerPage = $state(10);
let standardsPage = $state(1);
let standardsPerPage = $state(25);
let aiMappingsPage = $state(1);
let aiMappingsPerPage = $state(25);
const COURSE_OBJECTIVE_TEST_LIMIT = 10;

// Search/filter
let searchQuery = $state("");
let courseReviewSearchQuery = $state("");
let csvFileName = $state("");
let csvPreviewCourses: any[] = $state([]);
let csvParseIssues: string[] = $state([]);
let csvUploading = $state(false);
let csvRowsParsed = $state(0);
let capteImportFile: File | null = $state(null);
let capteImportFileName = $state("");
let capteUploading = $state(false);
let capteSetName = $state("");
let capteSetYear = $state("");
let capteActivateOnImport = $state(true);
let capteStandardsSets = $state<CapteStandardsSet[]>([]);
let activatingCapteSetId = $state<string | null>(null);

// Syllabus upload state
let syllabusUploadInputEl = $state<HTMLInputElement | null>(null);
let syllabusFiles: File[] = $state([]);
let syllabusUploading = $state(false);
let syllabusUploadStatusMessage = $state<string | null>(null);
let syllabusUploadErrorMessage = $state<string | null>(null);
let syllabusGeminiApiKeyInput = $state("");
let syllabusGeminiApiKeyStatusMessage = $state<string | null>(null);
let syllabusGeminiApiKeyErrorMessage = $state<string | null>(null);
let syllabusHasSavedGeminiApiKey = $state(false);
let showSyllabusGeminiApiKey = $state(false);
let showAdvancedAiOverride = $state(false);
let syllabusGeminiApiKeyMode = $state<GeminiApiKeyMode>("project");
let rerunningCourseObjectiveAnalysis = $state(false);
let rerunningCourseIds = $state<string[]>([]);
let courseObjectiveRerunScope = $state<CourseObjectiveRerunScope>("visible");
let selectedCourseIds = $state<Set<string>>(new Set());

function clearSelectedCourses() {
  selectedCourseIds = new Set();
}

const filteredCourses = $derived(
  searchQuery.trim()
    ? courses.filter((c) => {
        const q = searchQuery.toLowerCase();
        return (
          (c.CourseID || "").toLowerCase().includes(q) ||
          (c.CourseName || "").toLowerCase().includes(q)
        );
      })
    : courses,
);

const selectedCourses = $derived(
  filteredCourses.filter((course) => {
    const courseId = getCourseRuntimeId(course);
    return courseId ? selectedCourseIds.has(courseId) : false;
  }),
);

const filteredStandards = $derived(
  searchQuery.trim()
    ? standards.filter((s) => {
        const q = searchQuery.toLowerCase();
        return (
          (s.objective_code || "").toLowerCase().includes(q) ||
          (s.objective_text || "").toLowerCase().includes(q)
        );
      })
    : standards,
);

const filteredAiMappings = $derived(
  searchQuery.trim()
    ? aiMappings.filter((m) => {
        const q = searchQuery.toLowerCase();
        return (
          (m.course_id || "").toLowerCase().includes(q) ||
          (m.course_name || "").toLowerCase().includes(q) ||
          (m.objective_text || "").toLowerCase().includes(q) ||
          (m.standard_code || "").toLowerCase().includes(q) ||
          (m.standard_text || "").toLowerCase().includes(q)
        );
      })
    : aiMappings,
);

function toNormalizedArray<T = any>(value: any): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === "object") return Object.values(value) as T[];
  return [];
}

function getObjectiveDescription(objective: any): string {
  return String(
    objective?.Description ??
      objective?.description ??
      objective?.objective_text ??
      objective?.rationale ??
      "",
  ).trim();
}

function uniqueSortedCodes(codes: Array<string | null | undefined>): string[] {
  return Array.from(
    new Set(
      codes
        .map((code) => String(code ?? "").trim())
        .filter(Boolean),
    ),
  ).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }),
  );
}

function getObjectiveStandardCodes(objective: any): string[] {
  return uniqueSortedCodes(
    toNormalizedArray(objective?.CAPTEStandards).map((code) => String(code)),
  );
}

function getSyllabusStandardCodes(mapping: any): string[] {
  const objectiveCodes = toNormalizedArray(mapping?.Objectives).flatMap((objective: any) => [
    ...toNormalizedArray(objective?.CAPTEStandards),
    objective?.matched_standard?.code,
  ]);

  const matchedCodes = toNormalizedArray(mapping?.matched_standards).map(
    (standard: any) => standard?.code,
  );

  return uniqueSortedCodes([...objectiveCodes, ...matchedCodes]);
}

function getSyllabusMatchedStandards(mapping: any): any[] {
  const directMatches = toNormalizedArray(mapping?.matched_standards)
    .map((standard: any) => ({
      code: String(standard?.code ?? "").trim(),
      description: String(standard?.description ?? "").trim(),
      confidence: String(standard?.confidence ?? "").trim() || "unknown",
      rationale: String(standard?.rationale ?? "").trim(),
      evidence: toNormalizedArray(standard?.evidence).map((evidence: any) => ({
        chunk_id: String(evidence?.chunk_id ?? "").trim(),
        quote: String(evidence?.quote ?? "").trim(),
      })),
    }))
    .filter(
      (standard: any) =>
        standard.code ||
        standard.description ||
        standard.rationale ||
        standard.evidence.length > 0,
    );

  if (directMatches.length > 0) {
    return directMatches;
  }

  return toNormalizedArray(mapping?.Objectives)
    .map((objective: any) => {
      const matchedStandard = objective?.matched_standard ?? {};
      return {
        code: String(matchedStandard?.code ?? "").trim(),
        description: String(matchedStandard?.description ?? "").trim(),
        confidence: String(matchedStandard?.confidence ?? "").trim() || "unknown",
        rationale: String(
          matchedStandard?.rationale ?? objective?.Description ?? "",
        ).trim(),
        evidence: toNormalizedArray(matchedStandard?.evidence).map((evidence: any) => ({
          chunk_id: String(evidence?.chunk_id ?? "").trim(),
          quote: String(evidence?.quote ?? "").trim(),
        })),
      };
    })
    .filter(
      (standard: any) =>
        standard.code ||
        standard.description ||
        standard.rationale ||
        standard.evidence.length > 0,
    );
}

function collectSyllabusEvidenceChunkIds(matchedStandards: any[]): string[] {
  return Array.from(
    new Set(
      matchedStandards.flatMap((standard: any) =>
        toNormalizedArray(standard?.evidence)
          .map((evidence: any) => String(evidence?.chunk_id ?? "").trim())
          .filter(Boolean),
      ),
    ),
  );
}

function getSyllabusDisplayName(mapping: any): string {
  return (
    String(mapping?.source_course ?? "").trim() ||
    String(mapping?.CourseName ?? "").trim() ||
    String(mapping?.SectionID ?? "").trim() ||
    String(mapping?.id ?? "").trim() ||
    "Approved syllabus"
  );
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function formatDuration(ms: number): string {
  if (ms >= 60000) {
    const minutes = Math.round(ms / 60000);
    return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  }

  const seconds = Math.max(1, Math.round(ms / 1000));
  return `${seconds} second${seconds === 1 ? "" : "s"}`;
}

function normalizeProgramYear(value: unknown): ProgramYear | null {
  const parsed = Number.parseInt(String(value ?? "").trim(), 10);
  if (parsed === 1 || parsed === 2 || parsed === 3) {
    return parsed;
  }
  return null;
}

function formatProgramYear(value: unknown): string {
  const normalized = normalizeProgramYear(value);
  return normalized ? `Year ${normalized}` : "—";
}

function getCurriculumVisibleColumnCount(): number {
  return 5 + (showKeyAlerts ? 0 : 1) + (curriculumReviewMode === "edit" ? 2 : 0);
}

function getCourseRuntimeId(course: any): string {
  return String(course?.id || course?.CourseID || "").trim();
}

function isCourseSelected(course: any): boolean {
  const courseId = getCourseRuntimeId(course);
  return courseId ? selectedCourseIds.has(courseId) : false;
}

function toggleCourseSelection(course: any) {
  const courseId = getCourseRuntimeId(course);
  if (!courseId) return;

  const next = new Set(selectedCourseIds);
  if (next.has(courseId)) {
    next.delete(courseId);
  } else {
    next.add(courseId);
  }
  selectedCourseIds = next;
}

function toggleVisibleCourseSelection() {
  const visibleIds = paginatedCourses
    .map((course) => getCourseRuntimeId(course))
    .filter(Boolean);

  if (visibleIds.length === 0) return;

  const allVisibleSelected = visibleIds.every((courseId) => selectedCourseIds.has(courseId));
  const next = new Set(selectedCourseIds);

  if (allVisibleSelected) {
    visibleIds.forEach((courseId) => next.delete(courseId));
  } else {
    visibleIds.forEach((courseId) => next.add(courseId));
  }

  selectedCourseIds = next;
}

const selectedCourseCount = $derived(selectedCourses.length);

const courseObjectiveRerunButtonLabel = $derived.by(() => {
  const visibleCourses = filteredCourses.slice(
    (coursesPage - 1) * coursesPerPage,
    coursesPage * coursesPerPage,
  );

  if (courseObjectiveRerunScope === "selected") {
    return `Rerun Selected Course Analysis (${selectedCourseCount})`;
  }

  if (courseObjectiveRerunScope === "all") {
    return searchQuery.trim()
      ? `Rerun All Filtered Course Analysis (${filteredCourses.length})`
      : `Rerun All Course Analysis (${filteredCourses.length})`;
  }

  return `Rerun Visible Course Analysis (up to ${Math.min(COURSE_OBJECTIVE_TEST_LIMIT, visibleCourses.length)})`;
});

const courseObjectiveRerunTooltip = $derived.by(() => {
  if (courseObjectiveRerunScope === "selected") {
    return "Rerun Selected Course Analysis — Rechecks only the checked courses in Editor Mode so you can target a smaller group without touching everything else.";
  }

  if (courseObjectiveRerunScope === "all") {
    return searchQuery.trim()
      ? "Rerun All Filtered Course Analysis — Rechecks every course that matches the current search filter. This is broader and may cost more."
      : "Rerun All Course Analysis — Rechecks every registered course in Course Objectives Review. This is the broadest and most expensive option.";
  }

  return `Rerun Visible Course Analysis — Rechecks only the visible courses on this page, up to ${COURSE_OBJECTIVE_TEST_LIMIT} at a time, using the selected project or personal Gemini key for this browser.`;
});

const allVisibleCoursesSelected = $derived.by(() => {
  const visibleIds = paginatedCourses
    .map((course) => getCourseRuntimeId(course))
    .filter(Boolean);
  return visibleIds.length > 0 && visibleIds.every((courseId) => selectedCourseIds.has(courseId));
});

const courseDirectoryEntries = $derived.by(() => {
  const entryMap = new Map<string, any>();
    if (courseObjectiveRerunScope === "all") {
      return searchQuery.trim()
        ? "Rerun All Filtered Course Analysis — Rechecks every course that matches the current search filter. This is broader and may cost more."
        : "Rerun All Course Analysis — Rechecks every registered course in Courses. This is the broadest and most expensive option.";
    }

  function ensureEntry(key: string) {
    if (!entryMap.has(key)) {
      entryMap.set(key, {
        key,
        CourseID: key,
        CourseName: "",
        Timeline: "",
        Year: null,
        courseObjectives: [],
        objectiveStandards: [],
        approvedSyllabi: [],
        syllabusStandards: [],
        combinedStandards: [],
        hasApprovedObjectiveMapping: false,
      });
    }
    return entryMap.get(key);
  }

  for (const course of courses) {
    const courseCode = String(course?.CourseID ?? course?.id ?? "").trim();
    if (!courseCode) continue;

    const entry = ensureEntry(courseCode);
    entry.CourseID = entry.CourseID || courseCode;
    entry.CourseName =
      entry.CourseName || String(course?.CourseName ?? "").trim();
    entry.Timeline = entry.Timeline || String(course?.Timeline ?? "").trim();
    entry.Year = entry.Year ?? normalizeProgramYear(course?.Year ?? course?.year);

    if (entry.courseObjectives.length === 0) {
      entry.courseObjectives = toNormalizedArray(course?.Objectives).filter(
        (objective) => getObjectiveDescription(objective).length > 0,
      );
    }
  }

  for (const mapping of clientMappings) {
    const courseCode = String(mapping?.CourseID ?? mapping?.id ?? "").trim();
    if (!courseCode) continue;

    const entry = ensureEntry(courseCode);
    const mappedObjectives = toNormalizedArray(mapping?.Objectives).filter(
      (objective) => getObjectiveDescription(objective).length > 0,
    );

    entry.CourseID = entry.CourseID || courseCode;
    entry.CourseName =
      entry.CourseName || String(mapping?.CourseName ?? "").trim();
    entry.Year = entry.Year ?? normalizeProgramYear(mapping?.Year ?? mapping?.year);
    entry.hasApprovedObjectiveMapping =
      entry.hasApprovedObjectiveMapping || mappedObjectives.length > 0;

    if (mappedObjectives.length > 0) {
      entry.courseObjectives = mappedObjectives;
    }
  }

  for (const mapping of clientSyllabusMappings) {
    const reviewStatus = String(mapping?.review_status ?? "approved")
      .trim()
      .toLowerCase();
    if (reviewStatus && reviewStatus !== "approved") continue;

    const courseCode = String(
      mapping?.CourseID ??
        mapping?.SectionID ??
        mapping?.CourseName ??
        mapping?.id ??
        "",
    ).trim();

    if (!courseCode) continue;

    const entry = ensureEntry(courseCode);
    const syllabusStandards = getSyllabusStandardCodes(mapping);
    const matchedStandards = getSyllabusMatchedStandards(mapping);
    const semester = String(mapping?.Timeline ?? mapping?.semester ?? "").trim();

    entry.CourseID = entry.CourseID || courseCode;
    entry.CourseName =
      entry.CourseName || String(mapping?.CourseName ?? "").trim();
    entry.Timeline = entry.Timeline || semester;
    entry.Year = entry.Year ?? normalizeProgramYear(mapping?.Year ?? mapping?.year);
    entry.approvedSyllabi.push({
      id: String(mapping?.id ?? ""),
      title: getSyllabusDisplayName(mapping),
      semester,
      standards: syllabusStandards,
      objectiveCount: toNormalizedArray(mapping?.Objectives).length,
      sourceUploadId: String(mapping?.source_upload_id ?? "").trim(),
      sourceApprovalId: String(mapping?.source_approval_id ?? "").trim(),
      sourceOutputPath: String(mapping?.source_output_path ?? "").trim(),
      sourceStoragePath: String(mapping?.upload_storage_path ?? "").trim(),
      fileName: String(mapping?.file_name ?? "").trim(),
      matchedStandards,
    });
  }

  const entries = Array.from(entryMap.values()).map((entry) => {
    const objectiveStandards = uniqueSortedCodes(
      entry.courseObjectives.flatMap((objective: any) =>
        getObjectiveStandardCodes(objective),
      ),
    );
    const syllabusStandards = uniqueSortedCodes(
      entry.approvedSyllabi.flatMap((syllabus: any) => syllabus.standards ?? []),
    );

    return {
      ...entry,
      objectiveStandards,
      syllabusStandards,
      combinedStandards: uniqueSortedCodes([
        ...objectiveStandards,
        ...syllabusStandards,
      ]),
    };
  });

  return entries.sort((a, b) =>
    String(a.CourseID || a.CourseName).localeCompare(
      String(b.CourseID || b.CourseName),
      undefined,
      { numeric: true, sensitivity: "base" },
    ),
  );
});

const filteredCourseDirectoryEntries = $derived(
  courseReviewSearchQuery.trim()
    ? courseDirectoryEntries.filter((entry) => {
        const q = courseReviewSearchQuery.toLowerCase();
        const haystack = [
          entry.CourseID,
          entry.CourseName,
          entry.Timeline,
          formatProgramYear(entry.Year),
          ...entry.combinedStandards,
          ...entry.approvedSyllabi.map((syllabus: any) => syllabus.title),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();

        return haystack.includes(q);
      })
    : courseDirectoryEntries,
);

const courseDirectorySummary = $derived.by(() => {
  const entries = courseDirectoryEntries;
  return {
    totalCourses: entries.length,
    withObjectiveMappings: entries.filter(
      (entry) => entry.courseObjectives.length > 0,
    ).length,
    withApprovedSyllabi: entries.filter(
      (entry) => entry.approvedSyllabi.length > 0,
    ).length,
    readyInBoth: entries.filter(
      (entry) =>
        entry.courseObjectives.length > 0 && entry.approvedSyllabi.length > 0,
    ).length,
  };
});

// Reset to page 1 when search changes
$effect(() => {
  searchQuery;
  coursesPage = 1;
  standardsPage = 1;
  aiMappingsPage = 1;
});

$effect(() => {
  const availableCourseIds = new Set(
    courses
      .map((course) => getCourseRuntimeId(course))
      .filter(Boolean),
  );

  const next = new Set(
    Array.from(selectedCourseIds).filter((courseId) => availableCourseIds.has(courseId)),
  );

  if (next.size !== selectedCourseIds.size) {
    selectedCourseIds = next;
  }
});

// Paginated data (from filtered results)
const paginatedCourses = $derived(
  filteredCourses.slice(
    (coursesPage - 1) * coursesPerPage,
    coursesPage * coursesPerPage,
  ),
);
const paginatedStandards = $derived(
  filteredStandards.slice(
    (standardsPage - 1) * standardsPerPage,
    standardsPage * standardsPerPage,
  ),
);
const paginatedAiMappings = $derived(
  filteredAiMappings.slice(
    (aiMappingsPage - 1) * aiMappingsPerPage,
    aiMappingsPage * aiMappingsPerPage,
  ),
);
// Alert coloring state
let showRowColoring = $state(true);
let customThresholds = $state<Thresholds | null>(null);

// Modal state
let showModal = $state(false);
let modalMode: "create" | "edit" = $state("create");
let modalType: "course" | "objective" | "standard" | "aiMapping" =
  $state("course");
let editingItem: any = $state(null);
let saving = $state(false);
let showKeyAlerts = $state(false);
let keyAlertWidth = $state(480);


// Form fields
let formData = $state<Record<string, any>>({});

// Delete confirmation
let showDeleteConfirm = $state(false);
let itemToDelete: any = $state(null);
let deleteType: "course" | "objective" | "standard" | "aiMapping" =
  $state("course");
let deleting = $state(false);

const resolvedThresholds = $derived(
  resolveThresholds(courses, standards, customThresholds),
);

// Sync thresholds from store
$effect(() => {
  const loaded = getThresholds();
  customThresholds = {
    courseHighPercent: loaded.courseHighPercent ?? DEFAULT_THRESHOLDS.COURSE_HIGH_PERCENT,
    courseLowPercent: loaded.courseLowPercent ?? DEFAULT_THRESHOLDS.COURSE_LOW_PERCENT,
    standardHighPercent: loaded.standardHighPercent ?? DEFAULT_THRESHOLDS.STANDARD_HIGH_PERCENT,
    standardLowPercent: loaded.standardLowPercent ?? DEFAULT_THRESHOLDS.STANDARD_LOW_PERCENT,
  };
});

// Build a Map from CourseID → client mapping for classification helpers
let clientMappingMap = $derived.by(() => {
  const map = new Map<string, any>();
  for (const cm of clientMappings) {
    const code = cm.CourseID ?? cm.id;
    if (code) map.set(code, cm);
  }
  return map;
});

// Set of valid CAPTE standard codes for filtering out junk/legacy entries
const validStandardCodes = $derived(
  new Set(standards.filter((s: any) => s.objective_code).map((s: any) => s.objective_code))
);

// Computed metrics for inline alert cards
let metricsOutput = $derived(
  computeMetrics(courses, standards, customThresholds, clientMappings)
);

// Row classification helpers (reactive via $derived inputs)
function getCourseAlertTone(course: any): AlertTone {
  return classifyCourse(course, resolvedThresholds, standards.length, validStandardCodes, clientMappingMap);
}

function getStandardAlertTone(standard: any): AlertTone {
  return classifyStandard(standard, courses, resolvedThresholds, clientMappingMap);
}

function handleThresholdsUpdated() {
  const loaded = getThresholds();
  customThresholds = {
    courseHighPercent: loaded.courseHighPercent ?? DEFAULT_THRESHOLDS.COURSE_HIGH_PERCENT,
    courseLowPercent: loaded.courseLowPercent ?? DEFAULT_THRESHOLDS.COURSE_LOW_PERCENT,
    standardHighPercent: loaded.standardHighPercent ?? DEFAULT_THRESHOLDS.STANDARD_HIGH_PERCENT,
    standardLowPercent: loaded.standardLowPercent ?? DEFAULT_THRESHOLDS.STANDARD_LOW_PERCENT,
  };
}

// Check if data is stale (loaded more than 5 minutes ago)
$effect(() => {
  if (lastLoadTimestamp === 0) return;

  const checkInterval = setInterval(() => {
    const ageMinutes = (Date.now() - lastLoadTimestamp) / 1000 / 60;
    dataStaleWarning = ageMinutes > 5;
  }, 30000);

  return () => clearInterval(checkInterval);
});

// Monitor auth changes
$effect(() => {
  if ($authStore.role !== "admin" && $authStore.user) {
    error =
      "⚠️ Your admin permissions were revoked. You can no longer edit data.";
    logger.warn("User lost admin role during active session");
  }
});

// Load data when component mounts or data type changes
$effect(() => {
  if (
    activeDataType === "uploads" ||
    activeDataType === "aiMappings"
  ) return;
  loadData(activeDataType);
});

$effect(() => {
  if (activeDataType !== "uploads" && activeDataType !== "standards") return;
  loadCapteStandardsSets();
});

onMount(() => {
  syncStoredSyllabusGeminiApiKey();
  loadCapteStandardsSets();
});

function getFileExtension(fileName: string): string {
  const lastDot = fileName.lastIndexOf(".");
  if (lastDot === -1) return "";
  return fileName.slice(lastDot + 1).toLowerCase();
}

function formatUploadSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
  }
  return `${Math.ceil(bytes / 1024)}KB`;
}

function openSyllabusPicker() {
  syllabusUploadInputEl?.click();
}

function syncStoredSyllabusGeminiApiKey() {
  const storedKey = getStoredGeminiApiKey();
  syllabusGeminiApiKeyInput = storedKey;
  syllabusHasSavedGeminiApiKey = storedKey.length > 0;
  syllabusGeminiApiKeyMode =
    storedKey.length > 0 ? getStoredGeminiApiKeyMode() : "project";
  showAdvancedAiOverride = syllabusGeminiApiKeyMode === "custom";
}

async function loadCapteStandardsSets() {
  try {
    const result = await fetchFromAPI("/capte/sets");
    capteStandardsSets = Array.isArray(result) ? result : [];
  } catch (err) {
    logger.warn("Unable to load CAPTE standards sets.", err);
  }
}

function saveSyllabusGeminiApiKey() {
  const trimmedKey = syllabusGeminiApiKeyInput.trim();
  if (!trimmedKey) {
    syllabusGeminiApiKeyErrorMessage = "Paste a Gemini API key before saving it.";
    syllabusGeminiApiKeyStatusMessage = null;
    return;
  }

  setStoredGeminiApiKey(trimmedKey);
  setStoredGeminiApiKeyMode("custom");
  syllabusGeminiApiKeyInput = trimmedKey;
  syllabusHasSavedGeminiApiKey = true;
  syllabusGeminiApiKeyMode = "custom";
  showAdvancedAiOverride = true;
  syllabusGeminiApiKeyStatusMessage =
    "Personal development key saved in this browser. New analysis from this browser will use it until you switch back to the school backend.";
  syllabusGeminiApiKeyErrorMessage = null;
  showSyllabusGeminiApiKey = false;
}

function updateSyllabusGeminiApiKeyMode(mode: GeminiApiKeyMode) {
  if (mode === "custom" && !syllabusHasSavedGeminiApiKey) {
    syllabusGeminiApiKeyErrorMessage =
      "Save a personal Gemini key first before switching to it.";
    syllabusGeminiApiKeyStatusMessage = null;
    syllabusGeminiApiKeyMode = "project";
    return;
  }

  syllabusGeminiApiKeyMode = mode;
  if (mode === "custom") {
    showAdvancedAiOverride = true;
  }
  setStoredGeminiApiKeyMode(mode);
  syllabusGeminiApiKeyErrorMessage = null;
  syllabusGeminiApiKeyStatusMessage =
    mode === "custom"
      ? "New analysis from this browser will use your saved personal development key."
      : "New analysis from this browser will use the school backend again.";
}

function clearSyllabusGeminiApiKeySetting() {
  clearStoredGeminiApiKey();
  syllabusGeminiApiKeyInput = "";
  syllabusHasSavedGeminiApiKey = false;
  syllabusGeminiApiKeyMode = "project";
  syllabusGeminiApiKeyStatusMessage =
    "Saved personal key removed. New analysis from this browser will use the school backend.";
  syllabusGeminiApiKeyErrorMessage = null;
  showSyllabusGeminiApiKey = false;
  showAdvancedAiOverride = false;
}

function clearSyllabusSelection() {
  syllabusFiles = [];
  syllabusUploadStatusMessage = null;
  syllabusUploadErrorMessage = null;
  if (syllabusUploadInputEl) syllabusUploadInputEl.value = "";
}

function removeSyllabusFile(index: number) {
  syllabusFiles = syllabusFiles.filter((_, fileIndex) => fileIndex !== index);
  if (syllabusFiles.length === 0) {
    syllabusUploadStatusMessage = null;
  }
}

function handleSyllabusFileSelected(event: Event) {
  const input = event.currentTarget as HTMLInputElement | null;
  const files = Array.from(input?.files ?? []);

  syllabusUploadStatusMessage = null;
  syllabusUploadErrorMessage = null;

  if (files.length === 0) return;

  const invalidByType = files.filter(
    (file) => !ALLOWED_SYLLABUS_EXTENSIONS.has(getFileExtension(file.name)),
  );
  if (invalidByType.length > 0) {
    const invalidNames = invalidByType.map((file) => file.name).join(", ");
    syllabusUploadErrorMessage =
      `Unsupported file type: ${invalidNames}. Allowed: PDF, DOC, DOCX.`;
    if (input) input.value = "";
    return;
  }

  const invalidBySize = files.filter(
    (file) => file.size > MAX_SYLLABUS_UPLOAD_SIZE_BYTES,
  );
  if (invalidBySize.length > 0) {
    const oversizedFiles = invalidBySize
      .map((file) => `${file.name} (${formatUploadSize(file.size)})`)
      .join(", ");
    syllabusUploadErrorMessage =
      `File too large: ${oversizedFiles}. Max size is 10MB per file.`;
    if (input) input.value = "";
    return;
  }

  syllabusFiles = [...syllabusFiles, ...files];
  if (input) input.value = "";
}
  async function submitSyllabusFiles() {
    if (syllabusFiles.length === 0 || syllabusUploading) return;

    const uploadHeaders = await buildAuthenticatedApiHeaders("/admin/uploads", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
    });

    if (!uploadHeaders.has("Authorization")) {
      syllabusUploadErrorMessage =
        "Authentication token expired. Refresh the page and try again.";
      return;
    }

    syllabusUploading = true;
    syllabusUploadStatusMessage = null;
    syllabusUploadErrorMessage = null;

    try {
      for (let i = 0; i < syllabusFiles.length; i += 1) {
        const file = syllabusFiles[i];
        syllabusUploadStatusMessage =
          `Uploading ${i + 1}/${syllabusFiles.length}: ${file.name}`;

        const fileContentBase64 = await fileToBase64(file);
        const response = await fetch(`${API_BASE}/admin/uploads`, {
          method: "POST",
          headers: uploadHeaders,
          body: JSON.stringify({
            fileName: file.name,
            mimeType: file.type,
            fileContentBase64,
          }),
        });

        if (!response.ok) {
          throw new Error(await getUploadErrorMessage(response));
        }
      }

      syllabusUploadStatusMessage =
        `Uploaded ${syllabusFiles.length} file${syllabusFiles.length === 1 ? "" : "s"} successfully. Open AI Mapping Review once processing finishes to review the queue.`;
      syllabusFiles = [];
      if (syllabusUploadInputEl) syllabusUploadInputEl.value = "";
    } catch (err: any) {
      syllabusUploadErrorMessage = err?.message || "Upload failed.";
      logger.error("Syllabus upload failed:", err);
    } finally {
      syllabusUploading = false;
    }
  }

  // Fetches courses + standards from API, normalizes Objectives arrays
  // (handles both array and object shapes from Firestore), and timestamps the load
  async function loadData(type: DataType, retryCount = 0) {
    loading = true;
    error = null;
    successMessage = null;
    dataStaleWarning = false;

    if ($authStore.role !== "admin") {
      error = "Access denied: Admin role required.";
      loading = false;
      return;
    }

    if (!$authStore.token) {
      error = "Authentication token expired. Please refresh the page.";
      loading = false;
      return;
    }

    try {
      if (type === "curriculum") {
        const [coursesResult, objectivesResult, mappingsResult, standardsResult] = await Promise.all([
          fetchFromAPI("/courses"),
          fetchFromAPI("/objectives"),
          fetchFromAPI("/client_mappings"),
          fetchFromAPI("/capte_standards_v2"),
        ]);
        const rawCourses = Array.isArray(coursesResult) ? coursesResult : [];
        courses = rawCourses.map((c: any) => ({
          id: c.id ?? '',
          CourseID: c.CourseID ?? c.code ?? c.course_code ?? '',
          CourseName: c.CourseName ?? c.name ?? c.course_name ?? '',
          Timeline: c.Timeline ?? c.semester ?? '',
          Year: normalizeProgramYear(c.Year ?? c.year),
          Objectives: c.Objectives
            ? (Array.isArray(c.Objectives) ? c.Objectives : Object.values(c.Objectives))
            : []
        }));
        const rawObjs = Array.isArray(objectivesResult) ? objectivesResult : [];
        objectives = rawObjs.flatMap((c: any) => {
          const objs = c.Objectives
            ? (Array.isArray(c.Objectives) ? c.Objectives : Object.values(c.Objectives))
            : [];
          return objs.map((o: any) => ({ ...o, courseId: c.CourseID ?? c.id }));
        });
        const rawMappings = Array.isArray(mappingsResult) ? mappingsResult : [];
        clientMappings = rawMappings.map((cm: any) => ({
          ...cm,
          Objectives: cm.Objectives
            ? (Array.isArray(cm.Objectives) ? cm.Objectives : Object.values(cm.Objectives))
            : []
        }));
        standards = Array.isArray(standardsResult) ? standardsResult : [];
        lastLoadTimestamp = Date.now();
        logger.info(
          `Loaded ${courses.length} courses, ${objectives.length} objectives, ${clientMappings.length} client mappings, ${standards.length} standards`,
        );
      } else if (type === "courseReview") {
        const [coursesResult, mappingsResult, syllabusResult] = await Promise.all([
          fetchFromAPI("/courses"),
          fetchFromAPI("/client_mappings"),
          fetchFromAPI("/client_mappings_syllabus"),
        ]);

        const rawCourses = Array.isArray(coursesResult) ? coursesResult : [];
        courses = rawCourses.map((c: any) => ({
          id: c.id ?? "",
          CourseID: c.CourseID ?? c.code ?? c.course_code ?? "",
          CourseName: c.CourseName ?? c.name ?? c.course_name ?? "",
          Timeline: c.Timeline ?? c.semester ?? "",
          Year: normalizeProgramYear(c.Year ?? c.year),
          Objectives: c.Objectives
            ? (Array.isArray(c.Objectives) ? c.Objectives : Object.values(c.Objectives))
            : [],
        }));

        const rawMappings = Array.isArray(mappingsResult) ? mappingsResult : [];
        clientMappings = rawMappings.map((cm: any) => ({
          ...cm,
          Objectives: cm.Objectives
            ? (Array.isArray(cm.Objectives) ? cm.Objectives : Object.values(cm.Objectives))
            : [],
        }));

        const rawSyllabus = Array.isArray(syllabusResult) ? syllabusResult : [];
        clientSyllabusMappings = rawSyllabus.map((mapping: any) => ({
          ...mapping,
          Objectives: mapping.Objectives
            ? (Array.isArray(mapping.Objectives)
              ? mapping.Objectives
              : Object.values(mapping.Objectives))
            : [],
          matched_standards: mapping.matched_standards
            ? (Array.isArray(mapping.matched_standards)
              ? mapping.matched_standards
              : Object.values(mapping.matched_standards))
            : [],
        }));

        lastLoadTimestamp = Date.now();
        logger.info(
          `Loaded course directory with ${courses.length} courses, ${clientMappings.length} objective mappings, and ${clientSyllabusMappings.length} approved syllabi`,
        );
      } else if (type === "standards") {
        const [result, setsResult] = await Promise.all([
          fetchFromAPI("/capte_standards_v2"),
          fetchFromAPI("/capte/sets"),
        ]);
        standards = Array.isArray(result) ? result : [];
        capteStandardsSets = Array.isArray(setsResult) ? setsResult : [];
        lastLoadTimestamp = Date.now();
        logger.info(`Loaded ${standards.length} standards`);
      } else if (type === "aiMappings") {
        const [mappingsResult, standardsResult] = await Promise.all([
          fetchFromAPI("/ai_mappings"),
          fetchFromAPI("/capte_standards_v2"),
        ]);
        aiMappings = Array.isArray(mappingsResult) ? mappingsResult : [];
        standards = Array.isArray(standardsResult) ? standardsResult : [];
        lastLoadTimestamp = Date.now();
        logger.info(`Loaded ${aiMappings.length} AI mappings`);
      }
    } catch (err: any) {
      const message = String(err?.message || "");
      const isRateLimited = message.includes("HTTP 429");
      const isNetworkLike =
        message.toLowerCase().includes("network") ||
        message.toLowerCase().includes("fetch");

      if (isRateLimited) {
        error = `Rate limited while loading ${type}. ${message}`;
      } else if (isNetworkLike) {
        if (retryCount < 2) {
          logger.warn(
            `Network error, retrying... (attempt ${retryCount + 1}/2)`,
          );
          await new Promise((resolve) =>
            setTimeout(resolve, 1000 * (retryCount + 1)),
          );
          return loadData(type, retryCount + 1);
        }
        error = `Network error after ${retryCount + 1} attempts. Please check your connection.`;
      } else {
        error = `Failed to load ${type}: ${message}`;
      }
      logger.error(`Error loading ${type}:`, err);
    } finally {
      loading = false;
    }
  }

  // Toggle course expansion
  function toggleCourse(courseId: string) {
    const newSet = new Set(expandedCourses);
    if (newSet.has(courseId)) {
      newSet.delete(courseId);
    } else {
      newSet.add(courseId);
    }
    expandedCourses = newSet;
  }

  function toggleCourseDirectory(courseKey: string) {
    const newSet = new Set(expandedCourseDirectory);
    if (newSet.has(courseKey)) {
      newSet.delete(courseKey);
    } else {
      newSet.add(courseKey);
    }
    expandedCourseDirectory = newSet;
  }

  function buildCourseReviewSyllabusKey(courseKey: string, syllabus: any): string {
    return `${courseKey}::${String(syllabus?.id ?? syllabus?.sourceApprovalId ?? syllabus?.title ?? "syllabus")}`;
  }

  function isCourseReviewSyllabusExpanded(courseKey: string, syllabus: any): boolean {
    return expandedCourseReviewSyllabi.has(
      buildCourseReviewSyllabusKey(courseKey, syllabus),
    );
  }

  function formatCourseReviewConfidence(value: string | null | undefined): string {
    const normalized = String(value || "").trim().toLowerCase();
    if (!normalized) return "Unknown confidence";
    return `${normalized.charAt(0).toUpperCase()}${normalized.slice(1)} confidence`;
  }

  async function loadCourseReviewChunkDetails(uploadId: string, matchedStandards: any[]) {
    const normalizedUploadId = String(uploadId || "").trim();
    if (!normalizedUploadId) return;

    const chunkIds = collectSyllabusEvidenceChunkIds(matchedStandards);
    if (chunkIds.length === 0) return;

    const existingDetails = courseReviewChunkDetailsByUploadId[normalizedUploadId] ?? {};
    if (chunkIds.every((chunkId) => !!existingDetails[chunkId])) return;
    if (loadingCourseReviewChunkUploadId === normalizedUploadId) return;

    loadingCourseReviewChunkUploadId = normalizedUploadId;

    try {
      const search = new URLSearchParams({ ids: chunkIds.join(",") });
      const response = await fetchFromAPI<any>(
        `/admin/uploads/${normalizedUploadId}/chunks?${search.toString()}`,
      );
      const detailMap = Object.fromEntries(
        toNormalizedArray(response?.chunks).map((chunk: any) => [
          String(chunk?.chunkId ?? "").trim(),
          chunk,
        ]),
      );

      courseReviewChunkDetailsByUploadId = {
        ...courseReviewChunkDetailsByUploadId,
        [normalizedUploadId]: {
          ...existingDetails,
          ...detailMap,
        },
      };
      courseReviewChunkMessageByUploadId = {
        ...courseReviewChunkMessageByUploadId,
        [normalizedUploadId]: response?.message ?? null,
      };
    } catch (chunkError: any) {
      courseReviewChunkMessageByUploadId = {
        ...courseReviewChunkMessageByUploadId,
        [normalizedUploadId]:
          chunkError instanceof Error
            ? `Unable to locate evidence pages: ${chunkError.message}`
            : "Unable to locate evidence pages for this syllabus source.",
      };
    } finally {
      if (loadingCourseReviewChunkUploadId === normalizedUploadId) {
        loadingCourseReviewChunkUploadId = null;
      }
    }
  }

  async function toggleCourseReviewSyllabus(courseKey: string, syllabus: any) {
    const syllabusKey = buildCourseReviewSyllabusKey(courseKey, syllabus);
    const newSet = new Set(expandedCourseReviewSyllabi);
    if (newSet.has(syllabusKey)) {
      newSet.delete(syllabusKey);
      expandedCourseReviewSyllabi = newSet;
      return;
    }

    newSet.add(syllabusKey);
    expandedCourseReviewSyllabi = newSet;

    const uploadId = String(syllabus?.sourceUploadId ?? "").trim();
    if (uploadId) {
      await loadCourseReviewChunkDetails(uploadId, syllabus?.matchedStandards ?? []);
    }
  }

  function getCourseReviewChunkDetail(uploadId: string, chunkId: string): any | null {
    const normalizedUploadId = String(uploadId || "").trim();
    const normalizedChunkId = String(chunkId || "").trim();
    if (!normalizedUploadId || !normalizedChunkId) return null;

    return courseReviewChunkDetailsByUploadId[normalizedUploadId]?.[normalizedChunkId] ?? null;
  }

  function formatCourseReviewEvidenceLocation(uploadId: string, evidence: any): string {
    const detail = getCourseReviewChunkDetail(uploadId, evidence?.chunk_id);
    if (detail?.pageLabel) return detail.pageLabel;
    if (detail?.page) return `Page ${detail.page}`;
    const chunkId = String(evidence?.chunk_id ?? "").trim();
    return chunkId ? `Chunk ${chunkId}` : "Location unavailable";
  }

  function normalizeCourseDirectoryCode(value: string | null | undefined): string {
    return String(value || "")
      .trim()
      .replace(/\s+/g, " ")
      .toUpperCase();
  }

  function findCourseRecordByCourseCode(courseCode: string | null | undefined): any | null {
    const normalizedCourseCode = normalizeCourseDirectoryCode(courseCode);
    if (!normalizedCourseCode) return null;

    return (
      courses.find(
        (course) =>
          normalizeCourseDirectoryCode(course?.CourseID ?? course?.id ?? "") === normalizedCourseCode,
      ) ?? null
    );
  }

async function getUploadErrorMessage(response: Response): Promise<string> {
  const responseUrl = response.url || `${API_BASE}/admin/uploads`;
  try {
    const payload = await response.json();
    return (
      payload.message ||
      payload.error ||
      `Upload failed (HTTP ${response.status}) at ${responseUrl}.`
    );
  } catch {
    return `Upload failed (HTTP ${response.status}) at ${responseUrl}.`;
  }
}

function openCourseReviewCourseRecordEditor(entry: any) {
  const courseRecord = findCourseRecordByCourseCode(entry?.CourseID);

  if (courseRecord) {
    openEditModal(courseRecord, "course");
    return;
  }

  modalMode = "create";
  modalType = "course";
  editingItem = null;
  formData = {
    ...getEmptyFormData("course"),
    CourseID: String(entry?.CourseID ?? "").trim(),
    CourseName: String(entry?.CourseName ?? "").trim(),
    Timeline: String(entry?.Timeline ?? "").trim(),
    Year: normalizeProgramYear(entry?.Year) ?? "",
    CatalogYear: String(entry?.CatalogYear ?? entry?.catalog_year ?? "").trim(),
  };
  showModal = true;
}

function openCourseReviewObjectiveEditor(entry: any) {
  const courseCode = String(entry?.CourseID ?? "").trim();
  const courseName = String(entry?.CourseName ?? "").trim();
  const courseRecord = findCourseRecordByCourseCode(courseCode);

  courseReviewFocusedUploadId = null;
  activeDataType = "curriculum";
  curriculumReviewMode = "edit";
  searchQuery = courseCode || courseName;
  coursesPage = 1;
  error = null;

  if (courseRecord?.id) {
    expandedCourses = new Set([courseRecord.id]);
  }
}

function openCourseReviewSyllabusEditor(uploadId: string | null | undefined) {
  const normalizedUploadId = String(uploadId || "").trim();
  if (!normalizedUploadId) return;

  courseReviewFocusedUploadId = normalizedUploadId;
  activeDataType = "aiMappings";
  error = null;
}

async function openCourseReviewOriginalFile(syllabus: any) {
  const uploadId = String(syllabus?.sourceUploadId ?? "").trim();
  if (!uploadId || openingCourseReviewSourceUploadId) return;

  openingCourseReviewSourceUploadId = uploadId;
  error = null;
  successMessage = null;

  try {
    const response = await fetchResponseFromAPI(`/admin/uploads/${uploadId}/file`);
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    window.open(objectUrl, "_blank", "noopener,noreferrer");
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
  } catch (openError: any) {
    const message = openError instanceof Error ? openError.message : "Unable to open the original syllabus file.";
    error = message.includes("HTTP 404")
      ? "The original syllabus file could not be found for this course source."
      : message.includes("HTTP 401") || message.includes("HTTP 403")
        ? "Your session no longer has access to that syllabus file. Refresh and sign in again if needed."
        : message;
  } finally {
    if (openingCourseReviewSourceUploadId === uploadId) {
      openingCourseReviewSourceUploadId = null;
    }
  }
}

// Get objectives for a course (using Objectives from API)
function getCourseObjectives(course: any): any[] {
  const objs = course.Objectives;
  if (Array.isArray(objs)) return objs;
  if (objs && typeof objs === 'object') return Object.values(objs);
  return [];
}

function normalizeHeader(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        cell += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === "," && !inQuotes) {
      row.push(cell);
      cell = "";
      continue;
    }

    if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && nextChar === "\n") i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      continue;
    }

    cell += char;
  }

  function buildCoursesFromCsv(text: string): {
    courses: any[];
    issues: string[];
    parsedRows: number;
  } {
    const rows = parseCsvRows(text).filter((row) =>
      row.some((cell) => String(cell ?? "").trim() !== ""),
    );
    const issues: string[] = [];

    if (rows.length < 2) {
      return { courses: [], issues: ["CSV must include a header and at least one data row."], parsedRows: 0 };
    }

    const headers = rows[0].map((h) => normalizeHeader(String(h ?? "")));
    const getIndex = (header: string) => headers.indexOf(header);

    const yearIdx = getIndex("year");
    const semesterIdx = getIndex("semester");
    const codeIdx = getIndex("coursecode");
    const nameIdx = getIndex("coursename");
    const objectiveIdx = getIndex("courseobjective");

    if (
      yearIdx === -1 ||
      semesterIdx === -1 ||
      codeIdx === -1 ||
      nameIdx === -1 ||
      objectiveIdx === -1
    ) {
      return {
        courses: [],
        issues: [
          'Missing required headers. Expected: "Year, Semester, Course Code, Course Name, Course Objective".',
        ],
        parsedRows: rows.length - 1,
      };
    }

    const courseMap = new Map<string, any>();

    for (let i = 1; i < rows.length; i += 1) {
      const row = rows[i];
      const lineNumber = i + 1;
      const yearRaw = String(row[yearIdx] ?? "").trim();
      const semester = String(row[semesterIdx] ?? "").trim();
      const courseCode = String(row[codeIdx] ?? "").trim();
      const courseName = String(row[nameIdx] ?? "").trim();
      const objectiveText = String(row[objectiveIdx] ?? "").trim();

      if (!yearRaw || !semester || !courseCode || !courseName || !objectiveText) {
        issues.push(`Line ${lineNumber}: one or more required fields are empty.`);
        continue;
      }

      const parsedYear = normalizeProgramYear(yearRaw);
      if (!parsedYear) {
        issues.push(`Line ${lineNumber}: Year must be 1, 2, or 3.`);
        continue;
      }

      if (!courseMap.has(courseCode)) {
        courseMap.set(courseCode, {
          CourseID: courseCode,
          CourseName: courseName,
          Timeline: semester,
          Year: parsedYear,
          _objectiveList: [],
        });
      }

      const course = courseMap.get(courseCode);
      course._objectiveList.push(objectiveText);
    }

    const courses = Array.from(courseMap.values()).map((course: any) => {
      
      const objectives: Record<number, { Description: string }> = {};
      for (let i = 0; i < course._objectiveList.length; i += 1) {
        objectives[i + 1] = {
          Description: course._objectiveList[i],
        };
      }

      return {
        CourseID: course.CourseID,
        CourseName: course.CourseName,
        Timeline: course.Timeline,
        Year: course.Year,
        Objectives: objectives,
      };
    });

    return { courses, issues, parsedRows: rows.length - 1 };
  }

  return rows;
}

function buildCoursesFromCsv(text: string): {
  courses: any[];
  issues: string[];
  parsedRows: number;
} {
  const rows = parseCsvRows(text).filter((row) =>
    row.some((cell) => String(cell ?? "").trim() !== ""),
  );
  const issues: string[] = [];

  if (rows.length < 2) {
    return { courses: [], issues: ["CSV must include a header and at least one data row."], parsedRows: 0 };
  }

  const headers = rows[0].map((h) => normalizeHeader(String(h ?? "")));
  const getIndex = (header: string) => headers.indexOf(header);

  const yearIdx = getIndex("year");
  const semesterIdx = getIndex("semester");
  const codeIdx = getIndex("coursecode");
  const nameIdx = getIndex("coursename");
  const objectiveIdx = getIndex("courseobjective");

  if (
    yearIdx === -1 ||
    semesterIdx === -1 ||
    codeIdx === -1 ||
    nameIdx === -1 ||
    objectiveIdx === -1
  ) {
    return {
      courses: [],
      issues: [
        'Missing required headers. Expected: "Year, Semester, Course Code, Course Name, Course Objective".',
      ],
      parsedRows: rows.length - 1,
    };
  }

  const courseMap = new Map<string, any>();

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    const lineNumber = i + 1;
    const yearRaw = String(row[yearIdx] ?? "").trim();
    const semester = String(row[semesterIdx] ?? "").trim();
    const courseCode = String(row[codeIdx] ?? "").trim();
    const courseName = String(row[nameIdx] ?? "").trim();
    const objectiveText = String(row[objectiveIdx] ?? "").trim();

    if (!yearRaw || !semester || !courseCode || !courseName || !objectiveText) {
      issues.push(`Line ${lineNumber}: one or more required fields are empty.`);
      continue;
    }

    const parsedYear = normalizeProgramYear(yearRaw);
    if (!parsedYear) {
      issues.push(`Line ${lineNumber}: Year "${yearRaw}" must be Year 1, Year 2, or Year 3.`);
      continue;
    }

    if (!courseMap.has(courseCode)) {
      courseMap.set(courseCode, {
        CourseID: courseCode,
        CourseName: courseName,
        Timeline: semester,
        Year: parsedYear,
        _objectiveList: [],
      });
    }

    const course = courseMap.get(courseCode);
    course._objectiveList.push(objectiveText);
  }

  const courses = Array.from(courseMap.values()).map((course: any) => {

    const objectives: Record<number, { Description: string }> = {};
    for (let i = 0; i < course._objectiveList.length; i += 1) {
      objectives[i + 1] = {
        Description: course._objectiveList[i],
      };
    }

    return {
      CourseID: course.CourseID,
      CourseName: course.CourseName,
      Timeline: course.Timeline,
      Year: course.Year,
      Objectives: objectives,
    };
  });

  return { courses, issues, parsedRows: rows.length - 1 };
}

async function handleCsvFileSelected(event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  const file = input.files?.[0];

  csvParseIssues = [];
  csvPreviewCourses = [];
  csvRowsParsed = 0;
  error = null;
  successMessage = null;

  if (!file) return;

  if (!file.name.toLowerCase().endsWith(".csv")) {
    error = "Please select a .csv file.";
    return;
  }

  try {
    const text = await file.text();
    const parsed = buildCoursesFromCsv(text);

    csvFileName = file.name;
    csvRowsParsed = parsed.parsedRows;
    csvPreviewCourses = parsed.courses;
    csvParseIssues = parsed.issues;

    if (parsed.courses.length === 0) {
      error = "No valid course rows were found in the CSV.";
    }
  } catch (err: any) {
    error = `Failed to read CSV file: ${err.message}`;
  }
}

function clearCsvPreview() {
  csvFileName = "";
  csvPreviewCourses = [];
  csvParseIssues = [];
  csvRowsParsed = 0;
  error = null;
}

async function uploadCsvPreview() {
  if (csvPreviewCourses.length === 0) {
    error = "Upload a valid CSV and review data before importing.";
    return;
  }

  const csvHeaders = await buildAuthenticatedApiHeaders("/courses/import-csv", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
  });

  if (!csvHeaders.has("Authorization")) {
    error = "Authentication token expired. Please refresh the page.";
    return;
  }

  csvUploading = true;
  error = null;
  successMessage = null;

  try {
    const response = await fetch(`${API_BASE}/courses/import-csv`, {
      method: "POST",
      headers: csvHeaders,
      body: JSON.stringify({ courses: csvPreviewCourses }),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(
        errorData.message || errorData.error || "CSV upload failed",
      );
    }

    const result = await response.json();
    const summary = result.summary || {};
    successMessage =
      `CSV import complete. Created ${summary.courses_created ?? 0} ` +
      `course(s), updated ${summary.courses_updated ?? 0}, ` +
      `objectives imported ${summary.objectives_imported ?? 0}, ` +
      `AI mappings generated ${summary.ai_mappings_generated ?? 0}.`;

    await loadData("curriculum");
  } catch (err: any) {
    error = err.message;
    logger.error("CSV upload failed:", err);
  } finally {
    csvUploading = false;
  }
}

async function rerunCourseObjectiveAnalysisBatch() {
  if (rerunningCourseObjectiveAnalysis) return;

  const rerunCourses =
    courseObjectiveRerunScope === "selected"
      ? selectedCourses
      : courseObjectiveRerunScope === "all"
        ? filteredCourses
        : paginatedCourses.slice(0, COURSE_OBJECTIVE_TEST_LIMIT);

  if (rerunCourses.length === 0) {
    error =
      courseObjectiveRerunScope === "selected"
        ? "No courses are selected yet. Check one or more courses in Editor Mode first."
        : "No courses are loaded to rerun right now.";
    return;
  }

  const scopeLabel =
    courseObjectiveRerunScope === "selected"
      ? "selected"
      : courseObjectiveRerunScope === "all"
        ? searchQuery.trim()
          ? "filtered"
          : "all"
        : "visible";
  const confirmationMessage =
    courseObjectiveRerunScope === "selected"
      ? `Rerun AI analysis for ${rerunCourses.length} selected course(s)?\n\nThis only reruns the courses you checked in the table.`
      : courseObjectiveRerunScope === "all"
        ? `Rerun AI analysis for ${rerunCourses.length} ${searchQuery.trim() ? "filtered" : "registered"} course(s)?\n\nThis is the broadest rerun option and may cost more.`
        : `Rerun AI analysis for ${rerunCourses.length} visible course(s)?\n\nThis testing-safe rerun only uses the first ${COURSE_OBJECTIVE_TEST_LIMIT} course(s) shown on the current page, not the whole database.`;

  const confirmed = window.confirm(confirmationMessage);

  if (!confirmed) return;

  rerunningCourseObjectiveAnalysis = true;
  error = null;
  successMessage = null;

  let coursesProcessed = 0;
  let objectivesProcessed = 0;
  let remappedCount = 0;
  let remapFailedCount = 0;
  const failedCourses: string[] = [];
  let rateLimitedCourses = 0;
  let routeUnavailable = false;
  let batchPausedForRateLimit = false;

  try {
    for (const course of rerunCourses) {
      const courseId = String(course.id || course.CourseID || "").trim();
      const courseCode = String(course.CourseID || courseId).trim();

      if (!courseId) continue;

      successMessage =
        `Rerunning ${scopeLabel} course objective analysis ${coursesProcessed + 1}/${rerunCourses.length}: ${courseCode}`;

      const endpoint = `/courses/${encodeURIComponent(courseId)}/rerun-analysis`;
      const rerunHeaders = await buildAuthenticatedApiHeaders(endpoint, {
        method: "POST",
      });

      if (!rerunHeaders.has("Authorization")) {
        throw new Error("Authentication token expired. Please refresh the page.");
      }

      try {
        const response = await fetch(`${API_BASE}${endpoint}`, {
          method: "POST",
          headers: rerunHeaders,
        });

        if (response.status === 404) {
          routeUnavailable = true;
          throw new Error(
            "This rerun-analysis backend route is not available on the current API environment yet.",
          );
        }

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          throw new Error(errorData.message || errorData.error || "Rerun failed");
        }

        const result = await response.json();
        const summary = result.summary || {};
        coursesProcessed += 1;
        objectivesProcessed += Number(summary.objectives_processed || 0);
        remappedCount += Number(summary.remapped || 0);
        remapFailedCount += Number(summary.remap_failed || 0);
        const failedObjectives = Array.isArray(summary.failed_objectives) ?
          summary.failed_objectives :
          [];

        if (failedObjectives.length > 0) {
          const failedObjectiveLabel = failedObjectives
            .slice(0, 3)
            .map((detail: any) => `objective ${detail.objective_number}${detail.message ? `: ${detail.message}` : ""}`)
            .join(" | ");
          failedCourses.push(`${courseCode}: ${failedObjectiveLabel}`);
        }

        const stoppedDueToRateLimit = summary.stopped_due_to_rate_limit === true;
        const rateLimitFailures = Number(summary.rate_limit_failures || 0);
        if (stoppedDueToRateLimit || rateLimitFailures > 0) {
          rateLimitedCourses += 1;
          const cooldownMs =
            COURSE_RERUN_RATE_LIMIT_COOLDOWN_MS[
              Math.min(
                rateLimitedCourses - 1,
                COURSE_RERUN_RATE_LIMIT_COOLDOWN_MS.length - 1,
              )
            ];

          if (rateLimitedCourses >= 3) {
            batchPausedForRateLimit = true;
            error =
              "Paused the rerun after repeated Gemini rate limits. Existing mappings were kept. Wait a bit, then rerun again.";
            break;
          }

          if (coursesProcessed < rerunCourses.length) {
            successMessage =
              `Gemini rate limit hit while rerunning ${courseCode}. ` +
              `Existing mappings were kept. Waiting ${formatDuration(cooldownMs)} before continuing...`;
            await wait(cooldownMs);
          }
        }
      } catch (courseError: any) {
        if (routeUnavailable) {
          throw courseError;
        }
        coursesProcessed += 1;
        failedCourses.push(`${courseCode}: ${courseError.message}`);
        logger.error("Course objective analysis rerun failed for course:", {
          courseId,
          message: courseError.message,
        });
      }
    }

    await loadData("curriculum");

    if (!batchPausedForRateLimit) {
      successMessage =
        `Reran ${scopeLabel} course objective analysis for ${coursesProcessed} course(s). ` +
        `Processed ${objectivesProcessed} objective(s), remapped ${remappedCount}, failed ${remapFailedCount}.` +
        (rateLimitedCourses > 0
          ? ` ${rateLimitedCourses} course(s) hit Gemini rate limits and were cooled down automatically.`
          : "");
    }

    if (failedCourses.length > 0) {
      error =
        "Some course reruns were only partially successful: " + failedCourses.join(" | ");
    }
  } catch (err: any) {
    error =
      err?.message ||
      "Course objective rerun could not start on the current backend.";
    logger.error("Error rerunning course objective analysis:", err);
  } finally {
    rerunningCourseObjectiveAnalysis = false;
  }
}

async function rerunSingleCourseObjectiveAnalysis(course: any) {
  const courseId = String(course?.id || course?.CourseID || "").trim();
  const courseCode = String(course?.CourseID || courseId).trim();

  if (!courseId || rerunningCourseIds.includes(courseId)) return;

  const confirmed = window.confirm(
    `Rerun AI analysis for ${courseCode} only?\n\nThis only reruns the objectives for this single course.`,
  );

  if (!confirmed) return;

  rerunningCourseIds = [...rerunningCourseIds, courseId];
  error = null;
  successMessage = `Rerunning course objective analysis for ${courseCode}...`;

  try {
    const endpoint = `/courses/${encodeURIComponent(courseId)}/rerun-analysis`;
    const rerunHeaders = await buildAuthenticatedApiHeaders(endpoint, {
      method: "POST",
    });

    if (!rerunHeaders.has("Authorization")) {
      throw new Error("Authentication token expired. Please refresh the page.");
    }

    const response = await fetch(`${API_BASE}${endpoint}`, {
      method: "POST",
      headers: rerunHeaders,
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.message || errorData.error || "Rerun failed");
    }

    const result = await response.json();
    const summary = result.summary || {};
    const failedObjectives = Array.isArray(summary.failed_objectives) ?
      summary.failed_objectives :
      [];

    if (failedObjectives.length > 0) {
      error =
        `${courseCode} reran with ${failedObjectives.length} objective failure(s): ` +
        failedObjectives
          .slice(0, 5)
          .map((detail: any) => `objective ${detail.objective_number}${detail.message ? `: ${detail.message}` : ""}`)
          .join(" | ");
    } else {
      successMessage =
        `Reran ${courseCode}. Processed ${summary.objectives_processed || 0} objective(s), ` +
        `remapped ${summary.remapped || 0}, failed ${summary.remap_failed || 0}.`;
    }

    await loadData("curriculum");
  } catch (err: any) {
    error = `${courseCode}: ${err.message || "Rerun failed"}`;
    logger.error("Single course objective analysis rerun failed:", {
      courseId,
      message: err?.message,
    });
  } finally {
    rerunningCourseIds = rerunningCourseIds.filter((id) => id !== courseId);
  }
}

async function handleCapteImportFileSelected(event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  const file = input.files?.[0] ?? null;

  capteImportFile = null;
  capteImportFileName = "";
  error = null;
  successMessage = null;

  if (!file) return;

  const extension = getFileExtension(file.name);
  if (!["pdf", "csv"].includes(extension)) {
    error = "Please select a CAPTE .pdf or .csv file.";
    return;
  }

  capteImportFile = file;
  capteImportFileName = file.name;

  if (!capteSetName.trim()) {
    capteSetName = file.name.replace(/\.[^.]+$/, "");
  }

  if (!capteSetYear.trim()) {
    const yearMatch = file.name.match(/\b(19|20)\d{2}\b/);
    if (yearMatch?.[0]) {
      capteSetYear = yearMatch[0];
    }
  }
}

function clearCapteImportSelection() {
  capteImportFile = null;
  capteImportFileName = "";
  error = null;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || "");
      const base64 = raw.includes(",") ? raw.split(",")[1] : raw;
      if (!base64) {
        reject(new Error("Failed to encode PDF file"));
        return;
      }
      resolve(base64);
    };
    reader.onerror = () => reject(new Error("Failed to read PDF file"));
    reader.readAsDataURL(file);
  });
}

async function activateCapteStandardsSet(setId: string) {
  const token = $authStore.token;
  if (!token) {
    error = "Authentication token expired. Please refresh the page.";
    return;
  }

  activatingCapteSetId = setId;
  error = null;
  successMessage = null;

  try {
    const response = await fetch(`${API_BASE}/capte/sets/${encodeURIComponent(setId)}/activate`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(
        errorData.message || errorData.error || "Could not activate CAPTE standards set.",
      );
    }

    const result = await response.json();
    successMessage =
      result.message || "CAPTE standards set activated successfully.";
    await Promise.all([loadCapteStandardsSets(), loadData("standards")]);
  } catch (err: any) {
    error = err.message;
    logger.error("CAPTE standards activation failed:", err);
  } finally {
    activatingCapteSetId = null;
  }
}

async function uploadCapteStandardsFile() {
  if (!capteImportFile) {
    error = "Please choose a CAPTE file first.";
    return;
  }

  if (!capteSetName.trim() || !capteSetYear.trim()) {
    error = "Add a standards set name and year before importing.";
    return;
  }

  const token = $authStore.token;
  if (!token) {
    error = "Authentication token expired. Please refresh the page.";
    return;
  }

  capteUploading = true;
  error = null;
  successMessage = null;

  try {
    const extension = getFileExtension(capteImportFile.name);
    const encodedFile = await fileToBase64(capteImportFile);
    const endpoint = extension === "csv" ? "/capte/import-csv" : "/capte/import-pdf";
    const body =
      extension === "csv" ?
        {
          fileName: capteImportFile.name,
          csvBase64: encodedFile,
          setName: capteSetName.trim(),
          setYear: capteSetYear.trim(),
          activateOnImport: capteActivateOnImport,
        } :
        {
          fileName: capteImportFile.name,
          pdfBase64: encodedFile,
          setName: capteSetName.trim(),
          setYear: capteSetYear.trim(),
          activateOnImport: capteActivateOnImport,
        };

    const response = await fetch(`${API_BASE}${endpoint}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(
        errorData.message || errorData.error || "CAPTE standards upload failed",
      );
    }

    const result = await response.json();
    const summary = result.summary || {};
    const importedSet = summary.standards_set || summary;

    successMessage =
      `CAPTE import complete. Imported ${summary.imported_count ?? importedSet.standard_count ?? 0} standards into ${importedSet.set_name || capteSetName.trim()}.`;
    clearCapteImportSelection();
    await Promise.all([loadCapteStandardsSets(), loadData("standards")]);
  } catch (err: any) {
    error = err.message;
    logger.error("CAPTE standards upload failed:", err);
  } finally {
    capteUploading = false;
  }
}

// =====================================================
// CRUD OPERATIONS
// =====================================================

function openCreateModal(
  type: "course" | "objective" | "standard" | "aiMapping",
) {
  modalMode = "create";
  modalType = type;
  editingItem = null;
  formData = getEmptyFormData(type);
  showModal = true;
}

function openCreateModalForCourse(course: any) {
  modalMode = "create";
  modalType = "objective";
  editingItem = null;
  formData = {
    ...getEmptyFormData("objective"),
    course_id: course.id,
    course_code: course.CourseID,
    course_year: normalizeProgramYear(course.Year),
  };
  logger.info("Opening create modal for course:", {
    courseId: course.id,
    courseCode: course.CourseID,
    formData,
  });
  showModal = true;
}

function openEditModal(
  item: any,
  type: "course" | "objective" | "standard" | "aiMapping",
) {
  modalMode = "edit";
  modalType = type;
  editingItem = item;
  formData = {
    ...item,
    ...(type === "course"
      ? {
          Year: normalizeProgramYear(item?.Year ?? item?.year) ?? "",
          CatalogYear: String(item?.CatalogYear ?? item?.catalog_year ?? "").trim(),
        }
      : {}),
  };
  showModal = true;
}

function closeModal() {
  showModal = false;
  editingItem = null;
  formData = {};
}

function getEmptyFormData(
  type: "course" | "objective" | "standard" | "aiMapping",
): Record<string, any> {
  switch (type) {
    case "course":
      return { CourseID: "", CourseName: "", Timeline: "", Year: "", CatalogYear: "" };
    case "objective":
      return { Description: "" };
    case "standard":
      return {
        objective_code: "",
        objective_text: "",
        year: "2024",
      };
    case "aiMapping":
      return {
        course_id: "",
        course_name: "",
        timeline: "",
        year: "",
        objective_number: "",
        objective_text: "",
        standard_id: "",
        standard_code: "",
        standard_text: "",
        confidence: 0.8,
        rationale: "",
      };
    default:
      return {};
  }
}

function getEndpoint(
  type: "course" | "objective" | "standard" | "aiMapping",
): string {
  switch (type) {
    case "course":
      return "/courses";
    case "objective":
      return "/objectives";
    case "standard":
      return "/capte_standards_v2";
    case "aiMapping":
      return "/ai_mappings";
  }
}

async function handleSave() {
  saving = true;
  error = null;

  try {
    // Minimal client-side validation (no strict format requirements)
    if (modalType === 'course') {
      if (!formData.CourseID?.trim()) { error = 'Course ID is required.'; saving = false; return; }
      if (!formData.CourseName?.trim()) { error = 'Course Name is required.'; saving = false; return; }
      if (!formData.Timeline?.trim()) { error = 'Timeline is required.'; saving = false; return; }
      if (!normalizeProgramYear(formData.Year)) { error = 'Program year must be Year 1, Year 2, or Year 3.'; saving = false; return; }
      if (!formData.CatalogYear?.trim()) { error = 'Catalog Year is required.'; saving = false; return; }
    }

    const endpoint = getEndpoint(modalType);

    // For objectives, the URL uses course_id (parent doc) instead of objective doc ID
    let url: string;
    let endpointPath: string;
    if (modalType === 'objective') {
      const courseId = formData.course_id || editingItem?._course_id;
      endpointPath = modalMode === "create"
        ? `${endpoint}`
        : `${endpoint}/${courseId}`;
      url = modalMode === "create"
        ? `${API_BASE}${endpointPath}`
        : `${API_BASE}${endpointPath}`;
    } else {
      endpointPath = modalMode === "create"
        ? `${endpoint}`
        : `${endpoint}/${editingItem.id}`;
      url = modalMode === "create"
        ? `${API_BASE}${endpointPath}`
        : `${API_BASE}${endpointPath}`;
    }

    // Extract only canonical fields to avoid leaking alias/internal fields to Firestore
    let saveData: Record<string, any>;
    if (modalType === 'course') {
      saveData = {
        CourseID: formData.CourseID.trim(),
        CourseName: formData.CourseName.trim(),
        Timeline: formData.Timeline,
        Year: normalizeProgramYear(formData.Year),
        CatalogYear: formData.CatalogYear.trim(),
      };
    } else if (modalType === 'objective') {
      saveData = {
        Description: formData.Description,
        // For create: course_id tells the backend which course to add to
        ...(formData.course_id ? { course_id: formData.course_id } : {}),
        // For edit: objective_index tells the backend which array element to update
        ...(editingItem?._objective_index !== undefined ? { objective_index: editingItem._objective_index } : {}),
      };
    } else {
      // standard
      saveData = {
        objective_code: formData.objective_code,
        objective_text: formData.objective_text,
        year: formData.year,
      };
    }

    const saveHeaders = await buildAuthenticatedApiHeaders(endpointPath, {
      method: modalMode === "create" ? "POST" : "PUT",
      headers: {
        "Content-Type": "application/json",
      },
    });

    if (!saveHeaders.has("Authorization")) {
      throw new Error("Not authenticated");
    }

    logger.info(`Saving ${modalType}:`, {
      url,
      method: modalMode === "create" ? "POST" : "PUT",
      data: saveData,
    });

    const response = await fetch(url, {
      method: modalMode === "create" ? "POST" : "PUT",
      headers: saveHeaders,
      body: JSON.stringify(saveData),
    });

    if (!response.ok) {
      const errorData = await response.json();
      const errorMsg =
        errorData.message ||
        errorData.error ||
        `Failed to ${modalMode} ${modalType}`;
      throw new Error(errorMsg);
    }

    const result = await response.json();
    logger.info(`${modalType} ${modalMode}d successfully:`, result);

    successMessage = `${modalType.charAt(0).toUpperCase() + modalType.slice(1)} ${modalMode === "create" ? "created" : "updated"} successfully!`;

    // Store course_id before closing modal (create uses course_id, edit uses _course_id)
    const courseIdToExpand = formData.course_id || editingItem?._course_id;

    closeModal();

    // Reload data to show the new/updated item
    logger.info("Reloading data after successful save...");
    await loadData(activeDataType);

    // If we created an objective, re-expand the course to show it
    if (
      modalType === "objective" &&
      modalMode === "create" &&
      courseIdToExpand
    ) {
      logger.info("Re-expanding course:", courseIdToExpand);
      const newExpandedCourses = new Set(expandedCourses);
      newExpandedCourses.add(courseIdToExpand);
      expandedCourses = newExpandedCourses;
    }

    logger.info("Save complete and data reloaded.");
  } catch (err: any) {
    error = err.message;
    logger.error(`Error ${modalMode}ing ${modalType}:`, err);
    // Show error in modal instead of closing
    // error is already set above - modal will display it inline
  } finally {
    saving = false;
  }
}

function confirmDelete(
  item: any,
  type: "course" | "objective" | "standard" | "aiMapping",
) {
  itemToDelete = item;
  deleteType = type;
  showDeleteConfirm = true;
}

function cancelDelete() {
  showDeleteConfirm = false;
  itemToDelete = null;
}

async function handleDelete() {
  if (!itemToDelete) return;

  deleting = true;
  error = null;

  try {
    const token = $authStore.token;
    if (!token) throw new Error("Not authenticated");

    const endpoint = getEndpoint(deleteType);

    // For objectives, use parent course_id and objective_index instead of doc ID
    let deleteUrl: string;
    if (deleteType === 'objective' && itemToDelete._course_id !== undefined) {
      deleteUrl = `${API_BASE}${endpoint}/${itemToDelete._course_id}?objective_index=${itemToDelete._objective_index}`;
    } else {
      deleteUrl = `${API_BASE}${endpoint}/${itemToDelete.id}`;
    }

    const response = await fetch(
      deleteUrl,
      {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.message || `Failed to delete ${deleteType}`);
    }

    successMessage = `${deleteType.charAt(0).toUpperCase() + deleteType.slice(1)} deleted successfully!`;
    cancelDelete();
    await loadData(activeDataType);
  } catch (err: any) {
    error = err.message;
    logger.error(`Error deleting ${deleteType}:`, err);
  } finally {
    deleting = false;
  }
}

async function approveAiMapping(mapping: any) {
  const token = $authStore.token;
  if (!token) {
    error = "Authentication token expired. Please refresh the page.";
    return;
  }

  try {
    const response = await fetch(`${API_BASE}/ai_mappings/${mapping.id}/approve`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.message || "Failed to approve mapping");
    }

    successMessage =
      "Mapping approved and moved to Finalized_Mappings successfully.";
    await loadData("aiMappings");
  } catch (err: any) {
    error = err.message;
    logger.error("Error approving AI mapping:", err);
  }
}

async function clearCache() {
  if (!confirm("Clear cache and refresh all data?")) return;

  loading = true;
  error = null;

  try {
    const token = $authStore.token;
    if (!token) throw new Error("Not authenticated");

    const response = await fetch(`${API_BASE}/cache/clear`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
    });

    if (!response.ok) throw new Error("Cache clear failed");

    successMessage = "Cache cleared successfully.";
    await loadData(activeDataType);
  } catch (err: any) {
    error = `Failed to clear cache: ${err.message}`;
  } finally {
    loading = false;
  }
}

function getModalTitle(): string {
  const action = modalMode === "create" ? "Add New" : "Edit";
  const type = modalType.charAt(0).toUpperCase() + modalType.slice(1);
  return `${action} ${type}`;
}
</script>

<div class="data-editor" style="transition: margin-right 0.3s; margin-right: {showKeyAlerts ? keyAlertWidth + 'px' : '0'}">
  <div class="editor-header">
    <h2>Data Editor</h2>
    <p class="admin-subtitle-dark">View and manage application data</p>
  </div>

  <!-- Data Type Selection -->
  <div class="data-type-tabs">
    <button
      class="tab"
      class:active={activeDataType === "curriculum"}
      onclick={() => {
        courseReviewFocusedUploadId = null;
        activeDataType = "curriculum";
      }}
    >
      Courses
    </button>
    <button
      class="tab"
      class:active={activeDataType === "courseReview"}
      onclick={() => {
        courseReviewFocusedUploadId = null;
        activeDataType = "courseReview";
      }}
    >
      Course Directory
    </button>
    <button
      class="tab"
      class:active={activeDataType === "standards"}
      onclick={() => {
        courseReviewFocusedUploadId = null;
        activeDataType = "standards";
      }}
    >
      CAPTE Standards
    </button>
    <button
      class="tab"
      class:active={activeDataType === "uploads"}
      onclick={() => {
        courseReviewFocusedUploadId = null;
        activeDataType = "uploads";
      }}
    >
      Uploads & Imports
    </button>
    <button
      class="tab"
      class:active={activeDataType === "aiMappings"}
      onclick={() => {
        courseReviewFocusedUploadId = null;
        activeDataType = "aiMappings";
      }}
    >
      AI Mapping Review
    </button>
  </div>

  <!-- Actions Bar -->
  {#if activeDataType !== "courseReview" && activeDataType !== "uploads" && activeDataType !== "aiMappings"}
    <div class="actions-bar">
      <div class="left-actions">
        <span class="tooltip-wrapper" data-tooltip="Refresh Data — Fetches the latest data from the server. Your filters and current view stay the same.">
          <button
            class="refresh-btn"
            onclick={() => loadData(activeDataType)}
            disabled={loading}
          >
            {loading ? "Loading..." : "Refresh Data"}
          </button>
        </span>
        <span class="tooltip-wrapper" data-tooltip="Clear Cache — Removes all saved data from your browser and fetches everything fresh, like starting the app over. Use this if data seems stuck or outdated.">
          <button class="cache-btn" onclick={clearCache} disabled={loading}
            >Clear Cache</button
          >
        </span>
        {#if activeDataType === "curriculum"}
          <div class="mode-toggle" role="tablist" aria-label="Course objectives review mode">
            <button
              type="button"
              class="mode-toggle-btn"
              class:active={curriculumReviewMode === "view"}
              onclick={() => (curriculumReviewMode = "view")}
            >
              Viewer Mode
            </button>
            <button
              type="button"
              class="mode-toggle-btn"
              class:active={curriculumReviewMode === "edit"}
              onclick={() => (curriculumReviewMode = "edit")}
            >
              Editor Mode
            </button>
          </div>
        {/if}
        {#if activeDataType === "curriculum"}
          <div class="mode-toggle rerun-scope-toggle" role="tablist" aria-label="Course objective rerun scope">
            <button
              type="button"
              class="mode-toggle-btn"
              class:active={courseObjectiveRerunScope === "visible"}
              onclick={() => (courseObjectiveRerunScope = "visible")}
              disabled={curriculumReviewMode !== "edit"}
            >
              Visible
            </button>
            <button
              type="button"
              class="mode-toggle-btn"
              class:active={courseObjectiveRerunScope === "selected"}
              onclick={() => (courseObjectiveRerunScope = "selected")}
              disabled={curriculumReviewMode !== "edit"}
            >
              Selected
            </button>
            <button
              type="button"
              class="mode-toggle-btn"
              class:active={courseObjectiveRerunScope === "all"}
              onclick={() => (courseObjectiveRerunScope = "all")}
              disabled={curriculumReviewMode !== "edit"}
            >
              All
            </button>
          </div>
        {/if}
        {#if activeDataType === "curriculum" && curriculumReviewMode === "edit"}
          <button class="cache-btn" onclick={toggleVisibleCourseSelection}>
            {allVisibleCoursesSelected ? "Clear Visible Selection" : "Select Visible Courses"}
          </button>
          <button
            class="cache-btn"
            onclick={clearSelectedCourses}
            disabled={selectedCourseCount === 0}
          >
            Clear Selected ({selectedCourseCount})
          </button>
        {/if}
        {#if activeDataType === "curriculum"}
          <span
            class="tooltip-wrapper"
            data-tooltip={courseObjectiveRerunTooltip}
          >
            <button
              class="refresh-btn"
              onclick={rerunCourseObjectiveAnalysisBatch}
              disabled={loading || rerunningCourseObjectiveAnalysis || curriculumReviewMode !== "edit" || (courseObjectiveRerunScope === "selected" && selectedCourseCount === 0)}
            >
              {courseObjectiveRerunButtonLabel}
            </button>
          </span>
        {/if}
        <button
          class="toggle-colors-btn"
          class:active={showRowColoring}
          onclick={() => (showRowColoring = !showRowColoring)}
          title={showRowColoring
            ? "Hide alert row colors"
            : "Show alert row colors"}
        >
          {showRowColoring ? "Hide Colors" : "Show Colors"}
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
      <div class="right-actions">
        {#if activeDataType === "curriculum" && curriculumReviewMode === "edit"}
          <button class="add-btn" onclick={() => openCreateModal("course")}
            >+ Add Course</button
          >
        {:else if activeDataType === "standards"}
          <button class="add-btn" onclick={() => openCreateModal("standard")}
            >+ Add Standard</button
          >
        {/if}
      </div>
    </div>
  {/if}

  <!-- Search -->
  {#if activeDataType !== "courseReview" && activeDataType !== "uploads" && activeDataType !== "aiMappings"}
    <div class="search-bar">
      <input
        type="text"
        class="search-input"
        placeholder={activeDataType === "curriculum"
          ? "Search courses by code or name..."
          : activeDataType === "standards"
            ? "Search standards by code or description..."
            : "Search AI mappings by course, objective, or CAPTE standard..."}
        bind:value={searchQuery}
      />
      {#if searchQuery}
        <button class="search-clear" onclick={() => (searchQuery = "")}
          >Clear</button
        >
      {/if}
    </div>
  {/if}

  <!-- Alert Cards -->
  {#if courses.length > 0 && standards.length > 0 && activeDataType !== "courseReview" && activeDataType !== "aiMappings"}
    <div class="alert-cards">
      {#each metricsOutput.metrics as metric}
        {@const metricTotal = metric.key.startsWith('m4') || metric.key.startsWith('m5')
          ? metricsOutput.totalValidStandards : metricsOutput.totalCourses}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="alert-card"
          style="cursor: pointer; border-left: 3px solid {TONE_SOFT[metric.tone]}; background: {TONE_BG[metric.tone]}"
          onclick={() => showKeyAlerts = !showKeyAlerts}
          title={metric.subtitle}
        >
          <div class="alert-card-header">
            <span class="alert-card-title">{metric.label}</span>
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

  <!-- Messages -->
  {#if error}
    <div class="message error">{error}</div>
  {/if}

  {#if successMessage}
    <div class="message success">{successMessage}</div>
  {/if}

  {#if dataStaleWarning && !loading && activeDataType !== "courseReview" && activeDataType !== "uploads" && activeDataType !== "aiMappings"}
    <div class="message warning">
      ⚠️ Data loaded over 5 minutes ago.
      <button
        class="refresh-inline-btn"
        onclick={() => loadData(activeDataType)}
      >
        Refresh Now
      </button>
    </div>
  {/if}

  <!-- Data Display -->
  <div class="data-container">
    {#if loading}
      <div class="loading-state">
        <div class="spinner"></div>
        <p>Loading {activeDataType}...</p>
      </div>
    {:else if activeDataType === "courseReview"}
      <div class="section">
        <div class="course-review-header-row">
          <div>
            <h3 class="admin-section-title">Course Directory</h3>
            <p class="section-hint">
              {#if courseReviewMode === "view"}
                See each course as a whole using the current course-objective mapping plus any approved syllabus mapping.
              {:else}
                Use this as the editing hub. Start from the combined course view here, then jump straight into the objective-side or syllabus-side editor for the specific course you want to change.
              {/if}
            </p>
          </div>
          <div class="course-review-header-actions">
            <div class="course-review-mode-toggle" role="tablist" aria-label="Course review mode">
              <button
                type="button"
                class:active={courseReviewMode === "view"}
                onclick={() => (courseReviewMode = "view")}
              >
                Viewer Mode
              </button>
              <button
                type="button"
                class:active={courseReviewMode === "edit"}
                onclick={() => (courseReviewMode = "edit")}
              >
                Editor Mode
              </button>
            </div>
            <span class="curriculum-mode-badge" class:edit={courseReviewMode === "edit"}>
              {courseReviewMode === "view" ? "Viewer Mode" : "Editor Mode"}
            </span>
            <button class="refresh-btn" onclick={() => loadData("courseReview")}>
              Refresh Directory
            </button>
          </div>
        </div>

        <div class="course-review-summary-grid">
          <div class="course-review-stat-card">
            <span class="course-review-stat-label">Courses In Directory</span>
            <strong class="course-review-stat-value">{courseDirectorySummary.totalCourses}</strong>
            <span class="course-review-stat-note">combined course hubs</span>
          </div>
          <div class="course-review-stat-card">
            <span class="course-review-stat-label">With Objective Mapping</span>
            <strong class="course-review-stat-value">{courseDirectorySummary.withObjectiveMappings}</strong>
            <span class="course-review-stat-note">current course-objective data</span>
          </div>
          <div class="course-review-stat-card">
            <span class="course-review-stat-label">With Approved Syllabus</span>
            <strong class="course-review-stat-value">{courseDirectorySummary.withApprovedSyllabi}</strong>
            <span class="course-review-stat-note">approved syllabus source</span>
          </div>
          <div class="course-review-stat-card">
            <span class="course-review-stat-label">Ready In Both</span>
            <strong class="course-review-stat-value">{courseDirectorySummary.readyInBoth}</strong>
            <span class="course-review-stat-note">objective + syllabus together</span>
          </div>
        </div>

        <div class="search-bar course-review-search">
          <input
            class="search-input"
            type="text"
            bind:value={courseReviewSearchQuery}
            placeholder="Search the course directory by code, name, semester, syllabus, or CAPTE standard..."
          />
          {#if courseReviewSearchQuery}
            <button class="search-clear" onclick={() => (courseReviewSearchQuery = "")}>
              Clear
            </button>
          {/if}
        </div>

        {#if courseDirectoryEntries.length === 0}
          <div class="empty-state">
            <p>No courses are ready for the directory yet.</p>
            <p class="course-review-empty-note">
              Once course-objective data and approved syllabus data exist, they will show up together here as one course hub.
            </p>
          </div>
        {:else if filteredCourseDirectoryEntries.length === 0}
          <div class="empty-state">
            <p>No course directory entries match that search.</p>
          </div>
        {:else}
          <div class="data-table-wrapper">
            <table class="data-table course-review-table">
              <thead>
                <tr>
                  <th class="expand-col"></th>
                  <th>Course ID</th>
                  <th>Course Name</th>
                  <th>Timeline</th>
                  <th>Program Year</th>
                  <th>Course Objectives</th>
                  <th>Approved Syllabi</th>
                  <th>Combined Standards</th>
                </tr>
              </thead>
              <tbody>
                {#each filteredCourseDirectoryEntries as entry}
                  {@const isExpanded = expandedCourseDirectory.has(entry.key)}
                  {@const courseRecord = findCourseRecordByCourseCode(entry.CourseID)}
                  <tr
                    class="course-row"
                    class:expanded={isExpanded}
                    onclick={() => toggleCourseDirectory(entry.key)}
                  >
                    <td class="expand-cell">
                      <span class="expand-icon" class:rotated={isExpanded}>▶</span>
                    </td>
                    <td class="code-cell">{entry.CourseID || "—"}</td>
                    <td>{entry.CourseName || "—"}</td>
                    <td>{entry.Timeline || "—"}</td>
                    <td>{formatProgramYear(entry.Year)}</td>
                    <td>{entry.courseObjectives.length}</td>
                    <td>{entry.approvedSyllabi.length}</td>
                    <td>
                      <div class="course-review-inline-pills">
                        {#if entry.combinedStandards.length === 0}
                          <span class="course-review-muted">No mapped standards yet</span>
                        {:else}
                          {#each entry.combinedStandards.slice(0, 5) as standardCode}
                            <span class="course-review-pill">{standardCode}</span>
                          {/each}
                          {#if entry.combinedStandards.length > 5}
                            <span class="course-review-pill extra">
                              +{entry.combinedStandards.length - 5}
                            </span>
                          {/if}
                        {/if}
                      </div>
                    </td>
                  </tr>
                  {#if isExpanded}
                    <tr class="objectives-row course-review-expanded-row">
                      <td colspan="8">
                        <div class="course-review-detail-grid">
                          <div class="course-review-panel">
                            <div class="course-review-panel-header">
                              <div>
                                <h4>Course Objective Mapping</h4>
                                <p>
                                  {#if courseReviewMode === "view"}
                                    Current objective-side view for this course.
                                  {:else}
                                    Use this side to jump into course-level editing without losing the full course context.
                                  {/if}
                                </p>
                              </div>
                              <div class="course-review-panel-header-actions">
                                {#if courseReviewMode === "edit"}
                                  <button
                                    type="button"
                                    class="course-review-inline-btn secondary"
                                    onclick={(event) => {
                                      event.stopPropagation();
                                      openCourseReviewCourseRecordEditor(entry);
                                    }}
                                  >
                                    {courseRecord ? "Edit Course Record" : "Register Course Record"}
                                  </button>
                                  <button
                                    type="button"
                                    class="course-review-inline-btn"
                                    onclick={(event) => {
                                      event.stopPropagation();
                                      openCourseReviewObjectiveEditor(entry);
                                    }}
                                  >
                                    Open Objective Editor
                                  </button>
                                {/if}
                                <span class="course-review-panel-count">
                                  {entry.courseObjectives.length} objective(s)
                                </span>
                              </div>
                            </div>

                            {#if entry.courseObjectives.length === 0}
                              <p class="no-objectives">
                                No course objectives are saved for this course yet.
                              </p>
                            {:else}
                              <div class="course-review-card-list">
                                {#each entry.courseObjectives as objective, index}
                                  <article class="course-review-objective-card">
                                    <div class="course-review-card-topline">
                                      <strong>Objective {index + 1}</strong>
                                    </div>
                                    <p>{getObjectiveDescription(objective) || "—"}</p>
                                    <div class="course-review-pill-row">
                                      {#if getObjectiveStandardCodes(objective).length === 0}
                                        <span class="course-review-muted">No CAPTE standards linked yet</span>
                                      {:else}
                                        {#each getObjectiveStandardCodes(objective) as standardCode}
                                          <span class="course-review-pill">{standardCode}</span>
                                        {/each}
                                      {/if}
                                    </div>
                                  </article>
                                {/each}
                              </div>
                            {/if}
                          </div>

                          <div class="course-review-panel">
                            <div class="course-review-panel-header">
                              <div>
                                <h4>Approved Syllabus Mapping</h4>
                                <p>
                                  {#if courseReviewMode === "view"}
                                    Approved syllabus-side source(s) for this course.
                                  {:else}
                                    Use the syllabus editor when you need to change approved rationale, evidence, or course-linking details.
                                  {/if}
                                </p>
                              </div>
                              <div class="course-review-panel-header-actions">
                                <span class="course-review-panel-count">
                                  {entry.approvedSyllabi.length} syllabus source(s)
                                </span>
                              </div>
                            </div>

                            {#if entry.approvedSyllabi.length === 0}
                              <p class="no-objectives">
                                No approved syllabus mapping has been saved for this course yet.
                              </p>
                            {:else}
                              <div class="course-review-card-list">
                                {#each entry.approvedSyllabi as syllabus}
                                  {@const syllabusExpanded = isCourseReviewSyllabusExpanded(entry.key, syllabus)}
                                  <article class="course-review-syllabus-card">
                                    <div class="course-review-card-topline">
                                      <strong>{syllabus.title}</strong>
                                      <span class="course-review-status">
                                        {syllabus.semester || "No semester"}
                                      </span>
                                    </div>
                                    <p>
                                      {syllabus.objectiveCount} matched syllabus objective(s)
                                    </p>
                                    <div class="course-review-syllabus-actions">
                                      {#if courseReviewMode === "edit" && syllabus.sourceUploadId}
                                        <button
                                          type="button"
                                          class="course-review-inline-btn"
                                          onclick={(event) => {
                                            event.stopPropagation();
                                            openCourseReviewSyllabusEditor(syllabus.sourceUploadId);
                                          }}
                                        >
                                          Edit In AI Mapping Review
                                        </button>
                                      {/if}
                                      <button
                                        type="button"
                                        class="course-review-inline-btn secondary"
                                        onclick={(event) => {
                                          event.stopPropagation();
                                          void openCourseReviewOriginalFile(syllabus);
                                        }}
                                        disabled={!syllabus.sourceUploadId || openingCourseReviewSourceUploadId === syllabus.sourceUploadId}
                                      >
                                        {openingCourseReviewSourceUploadId === syllabus.sourceUploadId
                                          ? "Opening..."
                                          : "View Original File"}
                                      </button>
                                      <button
                                        type="button"
                                        class="course-review-inline-btn secondary"
                                        onclick={(event) => {
                                          event.stopPropagation();
                                          void toggleCourseReviewSyllabus(entry.key, syllabus);
                                        }}
                                      >
                                        {syllabusExpanded ? "Hide Mapping Details" : "Show Mapping Details"}
                                      </button>
                                    </div>
                                    <div class="course-review-pill-row">
                                      {#if syllabus.standards.length === 0}
                                        <span class="course-review-muted">No approved standards saved yet</span>
                                      {:else}
                                        {#each syllabus.standards as standardCode}
                                          <span class="course-review-pill syllabus">
                                            {standardCode}
                                          </span>
                                        {/each}
                                      {/if}
                                    </div>
                                    {#if syllabusExpanded}
                                      <div class="course-review-syllabus-details">
                                        {#if syllabus.matchedStandards.length === 0}
                                          <p class="course-review-muted">
                                            No detailed rationale or evidence was saved for this syllabus mapping.
                                          </p>
                                        {:else}
                                          {#each syllabus.matchedStandards as standard}
                                            <article class="course-review-syllabus-standard-card">
                                              <div class="course-review-syllabus-standard-header">
                                                <div class="course-review-syllabus-standard-title">
                                                  <span class="course-review-pill syllabus">
                                                    {standard.code || "No code"}
                                                  </span>
                                                  <strong>{standard.description || "Approved syllabus mapping"}</strong>
                                                </div>
                                                <span class="course-review-confidence-badge">
                                                  {formatCourseReviewConfidence(standard.confidence)}
                                                </span>
                                              </div>
                                              <p class="course-review-syllabus-rationale">
                                                {standard.rationale || "No rationale saved for this standard yet."}
                                              </p>
                                              <div class="course-review-evidence-list">
                                                {#if standard.evidence.length === 0}
                                                  <span class="course-review-muted">
                                                    No evidence quotes saved for this standard.
                                                  </span>
                                                {:else}
                                                  {#each standard.evidence as evidence}
                                                    <div class="course-review-evidence-item">
                                                      <div class="course-review-evidence-meta">
                                                        <span>
                                                          {formatCourseReviewEvidenceLocation(syllabus.sourceUploadId, evidence)}
                                                        </span>
                                                        {#if evidence.chunk_id}
                                                          <span>{evidence.chunk_id}</span>
                                                        {/if}
                                                      </div>
                                                      <blockquote>
                                                        {evidence.quote || "No saved quote text."}
                                                      </blockquote>
                                                    </div>
                                                  {/each}
                                                {/if}
                                              </div>
                                            </article>
                                          {/each}
                                          {#if syllabus.sourceUploadId && courseReviewChunkMessageByUploadId[syllabus.sourceUploadId]}
                                            <p class="course-review-evidence-note">
                                              {courseReviewChunkMessageByUploadId[syllabus.sourceUploadId]}
                                            </p>
                                          {/if}
                                        {/if}
                                      </div>
                                    {/if}
                                  </article>
                                {/each}
                              </div>
                            {/if}
                          </div>
                        </div>
                      </td>
                    </tr>
                  {/if}
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </div>
    {:else if activeDataType === "curriculum"}
      <!-- Courses with Expandable Objectives -->
      <div class="section">
        <div class="curriculum-header-row">
          <div>
            <h3 class="admin-section-title">
              Courses ({paginatedCourses.length} shown on this page{filteredCourses.length !== paginatedCourses.length
                ? ` of ${filteredCourses.length}`
                : ""}{searchQuery
                ? `, filtered from ${courses.length}`
                : ""})
            </h3>
            <p class="section-hint">
              {#if curriculumReviewMode === "view"}
                Viewer Mode is for checking courses, objectives, and coverage without showing edit controls.
              {:else}
                Editor Mode lets you add, update, delete, and rerun objective analysis for course data. Use the row rerun button for one course, the checkboxes for a selected group, or the top rerun scope for visible vs all courses.
              {/if}
            </p>
          </div>
          <span class="curriculum-mode-badge" class:edit={curriculumReviewMode === "edit"}>
            {curriculumReviewMode === "view" ? "Viewer Mode" : "Editor Mode"}
          </span>
        </div>
        {#if courses.length === 0}
          <div class="empty-state">
            <p>No courses found</p>
            {#if curriculumReviewMode === "edit"}
              <button
                class="add-btn small"
                onclick={() => openCreateModal("course")}>Add First Course</button
              >
            {/if}
          </div>
        {:else}
          <div class="data-table-wrapper">
            <table class="data-table">
              <thead>
                <tr>
                  <th class="expand-col"></th>
                  {#if curriculumReviewMode === "edit"}
                    <th class="select-col">
                      <input
                        type="checkbox"
                        checked={allVisibleCoursesSelected}
                        aria-label="Select all visible courses"
                        onclick={(e) => e.stopPropagation()}
                        onchange={toggleVisibleCourseSelection}
                      />
                    </th>
                  {/if}
                  <th>Course ID</th>
                  <th>Course Name</th>
                  {#if !showKeyAlerts}<th>Timeline</th>{/if}
                  <th>Program Year</th>
                  <th class="objectives-col">Objectives</th>
                  {#if curriculumReviewMode === "edit"}
                    <th class="actions-col">Actions</th>
                  {/if}
                </tr>
              </thead>
              <tbody>
                {#each paginatedCourses as course}
                  {@const courseObjectives = getCourseObjectives(course)}
                  {@const isExpanded = expandedCourses.has(course.id)}
                  {@const courseTone = getCourseAlertTone(course)}
                  <tr
                    class="course-row"
                    class:expanded={isExpanded}
                    class:row-bad={showRowColoring && courseTone === "bad"}
                    class:row-warn={showRowColoring && courseTone === "warn"}
                    class:row-good={showRowColoring && courseTone === "good"}
                    onclick={() => toggleCourse(course.id)}
                  >
                    <td class="expand-cell">
                      <span class="expand-icon" class:rotated={isExpanded}
                        >▶</span
                      >
                    </td>
                    {#if curriculumReviewMode === "edit"}
                      <td
                        class="select-cell"
                        onclick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={isCourseSelected(course)}
                          aria-label={`Select ${course.CourseID || course.CourseName || "course"}`}
                          onchange={() => toggleCourseSelection(course)}
                        />
                      </td>
                    {/if}
                    <td class="code-cell">{course.CourseID || "—"}</td>
                    <td>{course.CourseName || "—"}</td>
                    {#if !showKeyAlerts}<td>{course.Timeline || "—"}</td>{/if}
                    <td>{formatProgramYear(course.Year)}</td>
                    <td class="objectives-cell">{courseObjectives.length}</td>
                    {#if curriculumReviewMode === "edit"}
                      <td
                        class="actions-cell"
                        onclick={(e) => e.stopPropagation()}
                      >
                        <button
                          class="action-btn rerun"
                          disabled={rerunningCourseIds.includes(course.id)}
                          onclick={() => rerunSingleCourseObjectiveAnalysis(course)}
                        >
                          {rerunningCourseIds.includes(course.id) ? "Rerunning..." : "Rerun"}
                        </button>
                        <button
                          class="action-btn edit"
                          onclick={() => openEditModal(course, "course")}
                          >Edit</button
                        >
                        <button
                          class="action-btn delete"
                          onclick={() => confirmDelete(course, "course")}
                          >Delete</button
                        >
                      </td>
                    {/if}
                  </tr>
                  {#if isExpanded}
                    <tr class="objectives-row">
                      <td colspan={getCurriculumVisibleColumnCount()}>
                        <div class="objectives-container">
                          <div class="objectives-header">
                            <h4>Course Objectives</h4>
                            {#if curriculumReviewMode === "edit"}
                              <div class="objectives-header-actions">
                                <button
                                  class="action-btn rerun"
                                  disabled={rerunningCourseIds.includes(course.id)}
                                  onclick={(e) => {
                                    e.stopPropagation();
                                    rerunSingleCourseObjectiveAnalysis(course);
                                  }}
                                >
                                  {rerunningCourseIds.includes(course.id) ? "Rerunning..." : "Rerun This Course"}
                                </button>
                                <button
                                  class="action-btn add-obj"
                                  onclick={(e) => {
                                    e.stopPropagation();
                                    openCreateModalForCourse(course);
                                  }}
                                >
                                  + Add Objective
                                </button>
                              </div>
                            {/if}
                          </div>
                          {#if courseObjectives.length === 0}
                            <p class="no-objectives">
                              No objectives linked to this course
                            </p>
                          {:else}
                            <table class="objectives-table">
                              <thead>
                                <tr>
                                  <th>#</th>
                                  <th>Description</th>
                                  {#if curriculumReviewMode === "edit"}
                                    <th class="actions-col">Actions</th>
                                  {/if}
                                </tr>
                              </thead>
                              <tbody>
                                {#each courseObjectives as objective, index}
                                  <tr>
                                    <td class="obj-number">{index + 1}</td>
                                    <td class="obj-text"
                                      >{objective.Description || "—"}</td
                                    >
                                    {#if curriculumReviewMode === "edit"}
                                      <td class="actions-cell">
                                        <button
                                          class="action-btn edit small"
                                          onclick={() =>
                                            openEditModal({ ...objective, _course_id: course.id, _objective_index: index }, "objective")}
                                          >Edit</button
                                        >
                                        <button
                                          class="action-btn delete small"
                                          onclick={() =>
                                            confirmDelete({ ...objective, _course_id: course.id, _objective_index: index }, "objective")}
                                          >Delete</button
                                        >
                                      </td>
                                    {/if}
                                  </tr>
                                {/each}
                              </tbody>
                            </table>
                          {/if}
                        </div>
                      </td>
                    </tr>
                  {/if}
                {/each}
              </tbody>
            </table>
          </div>
          <Pagination
            totalItems={filteredCourses.length}
            currentPage={coursesPage}
            itemsPerPage={coursesPerPage}
            onPageChange={(page) => (coursesPage = page)}
            onItemsPerPageChange={(size) => {
              coursesPerPage = Math.min(size, COURSE_OBJECTIVE_TEST_LIMIT);
              coursesPage = 1;
            }}
          />
        {/if}
      </div>
    {:else if activeDataType === "standards"}
      <!-- Standards Tab -->
      <div class="section">
        <h3 class="admin-section-title">
          CAPTE Standards ({filteredStandards.length}{searchQuery
            ? ` of ${standards.length}`
            : ""})
        </h3>
        <p class="section-hint">
          Active standards set:
          <strong>
            {capteStandardsSets.find((set) => set.is_active)?.set_name || "Legacy active standards"}
          </strong>
          {" "}
          ({capteStandardsSets.find((set) => set.is_active)?.set_year || "2024 fallback"})
        </p>
        {#if standards.length === 0}
          <div class="empty-state">
            <p>No standards found</p>
            <button
              class="add-btn small"
              onclick={() => openCreateModal("standard")}
              >Add First Standard</button
            >
          </div>
        {:else}
          <div class="standards-grid">
            {#each paginatedStandards as standard}
              {@const stdTone = getStandardAlertTone(standard)}
              <div
                class="standard-card"
                class:row-bad={showRowColoring && stdTone === "bad"}
                class:row-warn={showRowColoring && stdTone === "warn"}
                class:row-good={showRowColoring && stdTone === "good"}
              >
                <div class="standard-header">
                  <div class="standard-code-badge">{standard.objective_code || "—"}</div>
                  <div class="standard-year">Year: {standard.year || "—"}</div>
                </div>
                <div class="standard-description">
                  {standard.objective_text || "—"}
                </div>
                <div class="standard-actions">
                  <button
                    class="action-btn edit small"
                    onclick={() => openEditModal(standard, "standard")}
                    >Edit</button
                  >
                  <button
                    class="action-btn delete small"
                    onclick={() => confirmDelete(standard, "standard")}
                    >Delete</button
                  >
                </div>
              </div>
            {/each}
          </div>
          <Pagination
            totalItems={filteredStandards.length}
            currentPage={standardsPage}
            itemsPerPage={standardsPerPage}
            onPageChange={(page) => (standardsPage = page)}
            onItemsPerPageChange={(size) => {
              standardsPerPage = size;
              standardsPage = 1;
            }}
          />
        {/if}
      </div>
    {:else if activeDataType === "uploads"}
      <div class="section">
        <h3 class="admin-section-title">Uploads & Imports</h3>
        <p class="section-hint">
          Upload the source files that feed the system: course objectives CSVs, versioned CAPTE standards files, and course syllabi.
        </p>

        <div class="shared-ai-key-panel">
          <div class="syllabus-key-panel">
            <div class="syllabus-key-header">
              <div>
                <h5 class="syllabus-key-title">Analysis Provider</h5>
                <p class="section-hint syllabus-key-hint">
                  The normal app uses the school backend on Vertex AI. Only open the override if you need a temporary personal development fallback in this browser.
                </p>
              </div>
              <span class:saved={syllabusHasSavedGeminiApiKey} class="syllabus-key-badge">
                {#if syllabusGeminiApiKeyMode === "custom" && syllabusHasSavedGeminiApiKey}
                  Personal dev key active
                {:else}
                  School backend active
                {/if}
              </span>
            </div>

            <div class="syllabus-key-top-row">
              <p class="csv-meta syllabus-key-meta">
                All normal uploads, reruns, and remapping actions should stay on the school backend for the cleanest handoff later.
              </p>
              <button
                class="refresh-btn"
                type="button"
                onclick={() => (showAdvancedAiOverride = !showAdvancedAiOverride)}
              >
                {showAdvancedAiOverride ? "Hide Developer Override" : "Show Developer Override"}
              </button>
            </div>

            {#if showAdvancedAiOverride}
              <div class="syllabus-key-advanced-panel">
                <div class="syllabus-key-advanced-copy">
                  <strong>Developer Override</strong>
                  <p>
                    Only use this if you intentionally want this browser to try a temporary personal Gemini key instead of the school backend.
                  </p>
                </div>

                <div class="syllabus-key-mode-row" role="radiogroup" aria-label="AI key source">
                  <button
                    type="button"
                    class:active={syllabusGeminiApiKeyMode === "project"}
                    class="syllabus-key-mode-btn"
                    onclick={() => updateSyllabusGeminiApiKeyMode("project")}
                  >
                    Use School Backend (Recommended)
                  </button>
                  <button
                    type="button"
                    class:active={syllabusGeminiApiKeyMode === "custom"}
                    class="syllabus-key-mode-btn"
                    onclick={() => updateSyllabusGeminiApiKeyMode("custom")}
                    disabled={!syllabusHasSavedGeminiApiKey}
                  >
                    Use Personal Dev Key
                  </button>
                </div>

                <div class="syllabus-key-input-row">
                  <input
                    class="syllabus-key-input"
                    type={showSyllabusGeminiApiKey ? "text" : "password"}
                    bind:value={syllabusGeminiApiKeyInput}
                    placeholder="Paste temporary personal Gemini API key"
                    autocomplete="off"
                    spellcheck={false}
                  />
                  <button
                    class="refresh-btn"
                    type="button"
                    onclick={() => (showSyllabusGeminiApiKey = !showSyllabusGeminiApiKey)}
                  >
                    {showSyllabusGeminiApiKey ? "Hide" : "Show"}
                  </button>
                  <button class="add-btn" type="button" onclick={saveSyllabusGeminiApiKey}>
                    Save Key
                  </button>
                  <button
                    class="clear-btn"
                    type="button"
                    onclick={clearSyllabusGeminiApiKeySetting}
                    disabled={!syllabusHasSavedGeminiApiKey}
                  >
                    Remove Saved Key
                  </button>
                </div>

                <p class="csv-meta syllabus-key-meta">
                  This browser-only override affects course-objectives CSV analysis, objective add/edit remapping, syllabus uploads, file replacements, reruns, edited-copy reruns, and promoted-document reruns started from this browser.
                </p>
              </div>
            {/if}

            {#if syllabusGeminiApiKeyErrorMessage}
              <div class="message error">{syllabusGeminiApiKeyErrorMessage}</div>
            {/if}

            {#if syllabusGeminiApiKeyStatusMessage}
              <div class="message success">{syllabusGeminiApiKeyStatusMessage}</div>
            {/if}
          </div>
        </div>

        <div class="upload-type-tabs">
          <button
            class="tab"
            class:active={activeUploadType === "csvUpload"}
            onclick={() => (activeUploadType = "csvUpload")}
          >
            Course Objectives CSV
          </button>
          <button
            class="tab"
            class:active={activeUploadType === "capteUpload"}
            onclick={() => (activeUploadType = "capteUpload")}
          >
            CAPTE Standards File
          </button>
          <button
            class="tab"
            class:active={activeUploadType === "syllabusUpload"}
            onclick={() => (activeUploadType = "syllabusUpload")}
          >
            Syllabus Upload
          </button>
          <button
            class="tab"
            class:active={activeUploadType === "userManualUpload"}
            onclick={() => (activeUploadType = "userManualUpload")}
          >
            User Manual
          </button>
        </div>

        {#if activeUploadType === "csvUpload"}
          <div class="upload-panel">
            <h4 class="admin-section-title upload-panel-title">Courses & Objectives CSV Upload</h4>
            <p class="section-hint">
              Upload a CSV with columns: <strong>Year</strong>, <strong>Semester</strong>, <strong>Course Code</strong>, <strong>Course Name</strong>, <strong>Course Objective</strong>.
            </p>

            <div class="csv-upload-controls">
              <input
                id="csv-upload-input"
                type="file"
                accept=".csv,text/csv"
                onchange={handleCsvFileSelected}
                class="file-input-hidden"
              />
              <button class="file-pick-btn" onclick={() => document.getElementById('csv-upload-input')?.click()}>
                <svg class="file-pick-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" />
                  <polyline points="17 8 12 3 7 8" />
                  <line x1="12" y1="3" x2="12" y2="15" />
                </svg>
                Choose CSV File
              </button>
              {#if csvPreviewCourses.length > 0}
                <button class="clear-btn" onclick={clearCsvPreview}>Clear</button>
                <button
                  class="add-btn"
                  onclick={uploadCsvPreview}
                  disabled={csvUploading}
                >
                  {csvUploading ? "Uploading..." : "Upload to Firestore"}
                </button>
              {/if}
            </div>

            {#if csvFileName}
              <p class="csv-meta">
                File: <strong>{csvFileName}</strong> | Parsed rows: {csvRowsParsed} | Courses: {csvPreviewCourses.length}
              </p>
            {/if}

            {#if csvParseIssues.length > 0}
              <div class="csv-issues">
                <h4>Validation Issues</h4>
                <ul>
                  {#each csvParseIssues as issue}
                    <li>{issue}</li>
                  {/each}
                </ul>
              </div>
            {/if}

            {#if csvPreviewCourses.length > 0}
              <div class="data-table-wrapper">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Course ID</th>
                      <th>Course Name</th>
                      <th>Timeline</th>
                      <th>Year</th>
                      <th>Objectives</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each csvPreviewCourses as course}
                      <tr>
                        <td class="code-cell">{course.CourseID}</td>
                        <td>{course.CourseName}</td>
                        <td>{course.Timeline || "—"}</td>
                        <td>{formatProgramYear(course.Year)}</td>
                        <td>{Object.keys(course.Objectives || {}).length}</td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>
            {:else}
              <div class="empty-state">
                <p>No CSV loaded yet.</p>
              </div>
            {/if}
          </div>
        {:else if activeUploadType === "capteUpload"}
          <div class="upload-panel">
            <h4 class="admin-section-title upload-panel-title">CAPTE Standards Set Upload</h4>
            <p class="section-hint">
              Upload a CAPTE standards <strong>CSV or PDF</strong> as a named standards set, then optionally make it the active set used by new objective and syllabus AI analysis.
            </p>

            <div class="capte-set-summary-grid">
              <div class="capte-set-summary-card">
                <span class="capte-set-summary-label">Active standards set</span>
                <strong>
                  {capteStandardsSets.find((set) => set.is_active)?.set_name || "Legacy active standards"}
                </strong>
                <span class="capte-set-summary-meta">
                  {capteStandardsSets.find((set) => set.is_active)?.set_year || "2024 fallback"} ·
                  {" "}
                  {capteStandardsSets.find((set) => set.is_active)?.standard_count ?? standards.length} standards
                </span>
              </div>
              <div class="capte-set-summary-card">
                <span class="capte-set-summary-label">Preparation guide</span>
                <strong>CSV columns: Code, Description</strong>
                <span class="capte-set-summary-meta">
                  Codes should look like 7A.01, 7B1, 7B2.03, 7C1.03, or 7D10A.
                </span>
              </div>
            </div>

            <div class="capte-guidance-panel">
              <h5 class="capte-guidance-title">How to prepare the next CAPTE standards cycle</h5>
              <ul class="capte-guidance-list">
                <li>Give the standards set a clear label such as <strong>2032 CAPTE Standards</strong>.</li>
                <li>Use the standards year field for the cycle year you want new AI analysis to follow.</li>
                <li>For CSV uploads, use one row per standard element with <strong>Code</strong> and <strong>Description</strong>.</li>
                <li>For PDF uploads, keep the official CAPTE code headings visible so the parser can keep the code structure.</li>
                <li>Activate the new set only when you want future objective and syllabus analysis to map against it.</li>
              </ul>
            </div>

            <div class="capte-set-form-grid">
              <label class="modal-form-label">
                <span>Standards set name *</span>
                <input
                  class="search-input"
                  bind:value={capteSetName}
                  placeholder="e.g., 2032 CAPTE Standards"
                />
              </label>
              <label class="modal-form-label">
                <span>Standards year *</span>
                <input
                  class="search-input"
                  bind:value={capteSetYear}
                  placeholder="e.g., 2032"
                />
              </label>
            </div>

            <div class="csv-upload-controls">
              <input
                id="capte-upload-input"
                type="file"
                accept=".pdf,.csv,application/pdf,text/csv"
                onchange={handleCapteImportFileSelected}
                class="file-input-hidden"
              />
              <button class="file-pick-btn" onclick={() => document.getElementById('capte-upload-input')?.click()}>
                <svg class="file-pick-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" />
                  <polyline points="17 8 12 3 7 8" />
                  <line x1="12" y1="3" x2="12" y2="15" />
                </svg>
                Choose CSV or PDF
              </button>
              {#if capteImportFile}
                <button class="clear-btn" onclick={clearCapteImportSelection}>Clear</button>
                <button
                  class="add-btn"
                  onclick={uploadCapteStandardsFile}
                  disabled={capteUploading}
                >
                  {capteUploading ? "Uploading..." : "Upload & Import"}
                </button>
              {/if}
            </div>

            {#if capteImportFileName}
              <p class="csv-meta">File: <strong>{capteImportFileName}</strong></p>
              <div class="csv-upload-controls" style="padding-top: 0;">
                <label style="display: inline-flex; align-items: center; gap: 0.5rem; font-size: 0.875rem; color: #374151;">
                  <input type="checkbox" bind:checked={capteActivateOnImport} />
                  Make this the active CAPTE standards set for new AI analysis
                </label>
              </div>
            {:else}
              <div class="empty-state">
                <p>No CAPTE file selected yet.</p>
              </div>
            {/if}

            <div class="capte-set-list">
              <h5 class="capte-guidance-title">Uploaded standards sets</h5>
              {#if capteStandardsSets.length > 0}
                {#each capteStandardsSets as standardsSet}
                  <div class:active={standardsSet.is_active} class="capte-set-item">
                    <div>
                      <div class="capte-set-item-title-row">
                        <strong>{standardsSet.set_name || "Untitled standards set"}</strong>
                        {#if standardsSet.is_active}
                          <span class="capte-set-active-badge">Active</span>
                        {/if}
                      </div>
                      <div class="capte-set-item-meta">
                        {standardsSet.set_year || "No year"} · {standardsSet.standard_count ?? 0} standards · {standardsSet.source_type || "manual"}
                      </div>
                      {#if standardsSet.source_file_name}
                        <div class="capte-set-item-meta">{standardsSet.source_file_name}</div>
                      {/if}
                    </div>
                    <button
                      class="refresh-btn"
                      disabled={Boolean(standardsSet.is_active) || activatingCapteSetId === standardsSet.id}
                      onclick={() => activateCapteStandardsSet(standardsSet.id)}
                    >
                      {activatingCapteSetId === standardsSet.id ? "Activating..." : standardsSet.is_active ? "Active" : "Make Active"}
                    </button>
                  </div>
                {/each}
              {:else}
                <div class="empty-state">
                  <p>No versioned standards sets uploaded yet. The app is still using the legacy active standards.</p>
                </div>
              {/if}
            </div>
          </div>
        {:else if activeUploadType === "syllabusUpload"}
          <div class="upload-panel">
            <h4 class="admin-section-title upload-panel-title">Syllabus Upload</h4>
            <p class="section-hint">
              Upload course syllabi as PDF, DOCX, or DOC files. Once processing finishes, review and approve them in <strong>AI Mapping Review</strong>.
            </p>

            <div class="csv-upload-controls">
              <input
                bind:this={syllabusUploadInputEl}
                type="file"
                accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                multiple
                onchange={handleSyllabusFileSelected}
                class="file-input-hidden"
              />
              <button
                class="file-pick-btn"
                onclick={openSyllabusPicker}
                disabled={syllabusUploading}
              >
                <svg class="file-pick-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" />
                  <polyline points="17 8 12 3 7 8" />
                  <line x1="12" y1="3" x2="12" y2="15" />
                </svg>
                Select Files
              </button>
              <button
                class="add-btn"
                onclick={submitSyllabusFiles}
                disabled={syllabusUploading || syllabusFiles.length === 0}
              >
                {syllabusUploading ? "Submitting..." : "Submit PDF/DOCX/DOC"}
              </button>
              {#if syllabusFiles.length > 0}
                <button class="clear-btn" onclick={clearSyllabusSelection} disabled={syllabusUploading}>Clear All</button>
              {/if}
            </div>

            {#if syllabusUploadErrorMessage}
              <div class="message error">{syllabusUploadErrorMessage}</div>
            {/if}

            {#if syllabusUploadStatusMessage}
              <div class="message success">{syllabusUploadStatusMessage}</div>
            {/if}

            {#if syllabusFiles.length > 0}
              <p class="csv-meta">
                Selected {syllabusFiles.length} file{syllabusFiles.length === 1 ? "" : "s"} for upload.
              </p>
            {/if}

            {#if syllabusFiles.length > 0}
              <table class="admin-table" style="margin-top: 1rem;">
                <thead><tr><th>File</th><th>Size</th><th class="actions-col">Actions</th></tr></thead>
                <tbody>
                  {#each syllabusFiles as file, i}
                    <tr>
                      <td>{file.name}</td>
                      <td style="color: var(--admin-gray-500)">{formatUploadSize(file.size)}</td>
                      <td class="actions-cell">
                        <button class="delete-btn" onclick={() => removeSyllabusFile(i)} disabled={syllabusUploading}>Remove</button>
                      </td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            {:else}
              <div class="empty-state">
                <p>No syllabi selected yet. Click "Select Files" to add PDF, DOCX, or DOC files.</p>
              </div>
            {/if}
          </div>
        {:else if activeUploadType === "userManualUpload"}
          <div class="upload-panel">
            <UserManualUpload />
          </div>
        {/if}
      </div>
    {:else if activeDataType === "aiMappings"}
      <div class="section data-editor-ai-review">
        <AiMapping
          focusUploadId={courseReviewFocusedUploadId}
          focusReviewFilter={courseReviewFocusedUploadId ? "approved" : null}
        />
      </div>
    {/if}
  </div>
</div>

<!-- Edit/Create Modal -->
{#if showModal}
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
  <div class="modal-overlay" onclick={closeModal} role="presentation">
    <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
    <div
      class="modal"
      onclick={(e: MouseEvent): void => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
      tabindex="-1"
    >
      <div class="modal-header">
        <h3>{getModalTitle()}</h3>
        <button class="close-btn" onclick={closeModal}>×</button>
      </div>
      <div class="modal-body">
        {#if modalType === "course"}
          <div class="form-group">
            <label for="CourseID">Course ID *</label>
            <input
              type="text"
              id="CourseID"
              bind:value={formData.CourseID}
              placeholder="e.g., PT 601"
            />
          </div>
          <div class="form-group">
            <label for="CourseName">Course Name *</label>
            <input
              type="text"
              id="CourseName"
              bind:value={formData.CourseName}
              placeholder="e.g., Surface Anatomy"
            />
          </div>
          <div class="form-row">
            <div class="form-group">
              <label for="Timeline">Timeline *</label>
              <select id="Timeline" bind:value={formData.Timeline} required>
                <option value="">Select...</option>
                <option value="Semester I">Semester I</option>
                <option value="Semester II">Semester II</option>
                <option value="Summer">Summer</option>
              </select>
            </div>
            <div class="form-group">
              <label for="Year">Program Year *</label>
              <select id="Year" bind:value={formData.Year} required>
                <option value="">Select...</option>
                {#each PROGRAM_YEAR_OPTIONS as programYear}
                  <option value={programYear}>Year {programYear}</option>
                {/each}
              </select>
            </div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label for="CatalogYear">Catalog Year *</label>
              <input
                type="text"
                id="CatalogYear"
                bind:value={formData.CatalogYear}
                placeholder="e.g., 2024"
                required
              />
            </div>
          </div>
        {:else if modalType === "objective"}
          {#if modalMode === "create" && formData.course_code}
            <div class="form-info">
              <p><strong>Course:</strong> {formData.course_code}</p>
            </div>
          {:else if modalMode === "create"}
            <div class="form-group">
              <label for="course_id">Course *</label>
              <select
                id="course_id"
                bind:value={formData.course_id}
                required
                onchange={() => {
                  const course = courses.find(
                    (c) => c.id === formData.course_id,
                  );
                  if (course) formData.course_code = course.CourseID;
                }}
              >
                <option value="">Select a course...</option>
                {#each courses as course}
                  <option value={course.id}
                    >{course.CourseID} - {course.CourseName}</option
                  >
                {/each}
              </select>
            </div>
          {/if}
          <div class="form-group">
            <label for="Description">Objective Description *</label>
            <textarea
              id="Description"
              bind:value={formData.Description}
              placeholder="Enter objective description..."
              rows="4"
              required
            ></textarea>
          </div>
        {:else if modalType === "standard"}
          <div class="form-group">
            <label for="objective_code">Standard Code *</label>
            <input
              type="text"
              id="objective_code"
              bind:value={formData.objective_code}
              placeholder="e.g., 7A, 7B1, 7C2..."
              required
            />
          </div>
          <div class="form-group">
            <label for="objective_text">Description *</label>
            <textarea
              id="objective_text"
              bind:value={formData.objective_text}
              placeholder="Enter standard description..."
              rows="4"
              required
            ></textarea>
          </div>
          <div class="form-group">
            <label for="standard_year">CAPTE Year *</label>
            <input
              type="text"
              id="standard_year"
              bind:value={formData.year}
              placeholder="e.g., 2024"
              required
            />
          </div>
          <!-- linked_courses form section removed; mapping lives in Client_Mappings -->
        {/if}
      </div>
      {#if error}
        <div class="error-message" style="padding: 0.5rem 1.5rem; margin-bottom: 0;" role="alert">{error}</div>
      {/if}
      <div class="modal-footer">
        <button class="btn cancel-btn" onclick={closeModal} disabled={saving}
          >Cancel</button
        >
        <button class="btn save-btn" onclick={handleSave} disabled={saving}>
          {saving
            ? "Saving..."
            : modalMode === "create"
              ? "Create"
              : "Save Changes"}
        </button>
      </div>
    </div>
  </div>
{/if}

<!-- Delete Confirmation Modal -->
{#if showDeleteConfirm}
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
  <div class="modal-overlay" onclick={cancelDelete} role="presentation">
    <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
    <div
      class="modal delete-modal"
      onclick={(e) => e.stopPropagation()}
      role="alertdialog"
      aria-modal="true"
      tabindex="-1"
    >
      <div class="modal-header">
        <h3>Confirm Delete</h3>
        <button class="close-btn" onclick={cancelDelete}>×</button>
      </div>
      <div class="modal-body">
        <p class="delete-warning">
          Are you sure you want to delete this {deleteType}?
        </p>
        {#if deleteType === "course" && itemToDelete}
          <p class="delete-item">
            <strong>{itemToDelete.CourseID}</strong> - {itemToDelete.CourseName}
          </p>
        {:else if deleteType === "objective" && itemToDelete}
          <p class="delete-item">
            {itemToDelete.Description?.substring(0, 100)}...
          </p>
        {:else if deleteType === "standard" && itemToDelete}
          <p class="delete-item">
            <strong>{itemToDelete.objective_code}</strong>
          </p>
        {/if}
        <p class="delete-note">This action cannot be undone.</p>
      </div>
      <div class="modal-footer">
        <button class="btn cancel-btn" onclick={cancelDelete} disabled={deleting}
          >Cancel</button
        >
        <button class="btn delete-btn" onclick={handleDelete} disabled={deleting}>
          {deleting ? "Deleting..." : "Delete"}
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  /* ============================================================================
	   DataEditor Component-Specific Styles
	   (All shared admin styles are imported from admin.css)
	   ============================================================================ */

  /* Container & Layout */
  .data-editor {
    background: white;
    border-radius: 0.5rem;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);
    overflow: visible;
  }

  .editor-header {
    padding: 1.5rem;
    border-bottom: 1px solid #e5e7eb;
  }

  .editor-header h2 {
    font-size: 1.5rem;
    font-weight: 700;
    color: #111827;
    margin-bottom: 0.25rem;
  }

  /* .admin-subtitle-dark provided by admin.css */

  .data-type-tabs {
    display: flex;
    gap: 0.5rem;
    padding: 0 1.5rem;
    border-bottom: 1px solid #e5e7eb;
  }

  .data-container {
    min-height: 300px;
  }

  .section {
    padding: 1.5rem 0;
  }

  .section:not(:last-child) {
    border-bottom: 2px solid #e5e7eb;
  }

  /* Override admin-section-title with component-specific padding */
  .data-editor :global(.admin-section-title) {
    font-size: 1.125rem;
    padding: 0 1.5rem;
    margin-bottom: 0.25rem;
  }

  .section-hint {
    font-size: 0.8125rem;
    color: #6b7280;
    padding: 0 1.5rem;
    margin-bottom: 1rem;
  }

  .upload-type-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    padding: 0 1.5rem 1.25rem;
    border-bottom: 1px solid #e5e7eb;
  }

  .shared-ai-key-panel {
    padding: 0 1.5rem 1.25rem;
    border-bottom: 1px solid #e5e7eb;
  }

  .upload-panel {
    padding-top: 1.5rem;
  }

  .upload-panel-title {
    margin-bottom: 0.35rem;
  }

  .syllabus-key-panel {
    margin: 0;
    padding: 1rem;
    border: 1px solid #dbe4f0;
    border-radius: 0.875rem;
    background: linear-gradient(180deg, #f8fbff 0%, #ffffff 100%);
  }

  .syllabus-key-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1rem;
    margin-bottom: 1rem;
  }

  .syllabus-key-title {
    font-size: 1rem;
    font-weight: 700;
    color: #111827;
    margin: 0;
  }

  .syllabus-key-hint {
    padding: 0;
    margin: 0.35rem 0 0;
  }

  .syllabus-key-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0.4rem 0.8rem;
    border-radius: 999px;
    border: 1px solid #cbd5e1;
    background: #ffffff;
    color: #475569;
    font-size: 0.8125rem;
    font-weight: 600;
    white-space: nowrap;
  }

  .syllabus-key-badge.saved {
    border-color: #bbf7d0;
    background: #f0fdf4;
    color: #166534;
  }

  .syllabus-key-top-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1rem;
  }

  .syllabus-key-advanced-panel {
    margin-top: 1rem;
    padding-top: 1rem;
    border-top: 1px dashed #dbe4f0;
  }

  .syllabus-key-advanced-copy {
    margin-bottom: 0.85rem;
  }

  .syllabus-key-advanced-copy strong {
    display: block;
    font-size: 0.95rem;
    color: #111827;
    margin-bottom: 0.2rem;
  }

  .syllabus-key-advanced-copy p {
    margin: 0;
    font-size: 0.875rem;
    color: #6b7280;
  }

  .syllabus-key-input-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    align-items: center;
  }

  .syllabus-key-mode-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    margin-bottom: 0.9rem;
  }

  .syllabus-key-mode-btn {
    border: 1px solid #cbd5e1;
    background: #ffffff;
    color: #475569;
    border-radius: 999px;
    padding: 0.65rem 1rem;
    font-size: 0.9rem;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .syllabus-key-mode-btn:hover:not(:disabled) {
    border-color: #94a3b8;
    color: #1f2937;
  }

  .syllabus-key-mode-btn.active {
    border-color: #2563eb;
    background: #eff6ff;
    color: #1d4ed8;
  }

  .syllabus-key-mode-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .syllabus-key-input {
    flex: 1 1 320px;
    min-width: 0;
    padding: 0.85rem 1rem;
    border: 1px solid #cbd5e1;
    border-radius: 0.75rem;
    font-size: 0.95rem;
    color: #111827;
    background: #ffffff;
  }

  .syllabus-key-input:focus {
    outline: none;
    border-color: #3b82f6;
    box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.14);
  }

  .syllabus-key-meta {
    margin-top: 0;
    margin-bottom: 0;
  }

  .data-table-wrapper {
    overflow-x: auto;
    max-height: 600px;
    overflow-y: auto;
  }

  /* Course Expansion Specific */
  .expand-col {
    width: 40px;
  }

  .expand-icon {
    display: inline-block;
    font-size: 0.75rem;
    color: #6b7280;
    transition: transform 0.2s;
  }

  .expand-icon.rotated {
    transform: rotate(90deg);
  }

  .course-row {
    cursor: pointer;
    transition: background 0.15s;
  }

  .course-row:hover {
    background: #f3f4f6;
  }

  .course-row.expanded {
    background: #eff6ff;
  }

  .course-row.expanded:hover {
    background: #dbeafe;
  }

  /* Objectives Expansion */
  .objectives-row {
    background: #f9fafb;
  }

  .objectives-row > td {
    padding: 0;
    border-bottom: 2px solid #e5e7eb;
  }

  .objectives-container {
    padding: 1rem 1.5rem 1rem 3rem;
    background: linear-gradient(to right, #f3f4f6, #fafafa);
    border-left: 3px solid #3b82f6;
    margin-left: 1rem;
  }

  .objectives-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 0.75rem;
    padding-bottom: 0.5rem;
    border-bottom: 1px solid #e5e7eb;
  }

  .objectives-header h4 {
    font-size: 0.875rem;
    font-weight: 600;
    color: #374151;
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }

  .objectives-header-actions {
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
  }

  .action-btn.rerun {
    background: #eef2ff;
    color: #4338ca;
    border: 1px solid #c7d2fe;
  }

  .action-btn.rerun:hover:not(:disabled) {
    background: #e0e7ff;
    color: #3730a3;
  }

  .action-btn.add-obj {
    background: #10b981;
    color: white;
    padding: 0.375rem 0.75rem;
    font-size: 0.75rem;
  }

  .action-btn.add-obj:hover {
    background: #059669;
  }

  .no-objectives {
    color: #6b7280;
    font-style: italic;
    padding: 0.5rem 0;
  }

  /* Year Filter */
  .year-filter-inline {
    display: flex;
    align-items: center;
    padding: 0 1.5rem 1rem;
    gap: 1.5rem;
  }

  .year-filter {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }

  .year-filter label {
    font-size: 0.875rem;
    font-weight: 500;
    color: #374151;
    white-space: nowrap;
  }

  .year-select {
    padding: 0.5rem 0.75rem;
    border: 1px solid #d1d5db;
    border-radius: 0.375rem;
    font-size: 0.875rem;
    background: white;
    color: #374151;
    cursor: pointer;
    transition: border-color 0.2s;
  }

  .year-select:focus {
    outline: none;
    border-color: #3b82f6;
    box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.1);
  }

  .year-info {
    padding: 1rem 1.5rem 0;
  }

  .year-info .info-text {
    font-size: 0.8125rem;
    color: #6b7280;
    font-style: italic;
    margin: 0;
  }

  /* Row coloring classes (.row-bad/.row-warn/.row-good) are in app.css */

  /* Left Actions Bar */
  .left-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 1.5rem;
    row-gap: 1.5rem;
    align-items: center;
    overflow: visible;
    padding: 0.5rem 0;
  }

  /* Action Buttons (Refresh, Alerts) */
  .refresh-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.625rem 1.25rem;
    border-radius: 0.5rem;
    font-weight: 500;
    font-size: 0.875rem;
    cursor: pointer;
    transition: all 0.15s;
    border: 1px solid #9ca3af;
    background: white;
    color: #374151;
  }

  .refresh-btn:hover:not(:disabled) {
    background: #f3f4f6;
    border-color: #6b7280;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  }

  .refresh-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .refresh-btn.active {
    background: var(--admin-primary-bg-soft);
    border-color: var(--admin-primary);
    color: var(--admin-primary-darker);
  }

  /* Toggle Colors Button */
  .toggle-colors-btn {
    padding: 0.625rem 1.25rem;
    border-radius: 0.5rem;
    font-weight: 500;
    font-size: 0.875rem;
    cursor: pointer;
    transition: all 0.2s;
    border: 1px solid #9ca3af;
    background: white;
    color: #374151;
  }

  .toggle-colors-btn:hover {
    background: #f3f4f6;
    border-color: #6b7280;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  }

  .toggle-colors-btn.active {
    background: var(--admin-primary-bg-soft);
    border-color: var(--admin-primary);
    color: var(--admin-primary-darker);
  }

  /* Modal Delete Confirmation Specific */
  .delete-modal {
    max-width: 400px;
  }

  .delete-warning {
    font-size: 0.9375rem;
    color: #374151;
    margin-bottom: 0.75rem;
  }

  .delete-item {
    background: #f3f4f6;
    padding: 0.75rem;
    border-radius: 0.375rem;
    font-size: 0.875rem;
    color: #1f2937;
    margin-bottom: 0.75rem;
  }

  /* Standards Grid Layout */
  .standards-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
    gap: 1rem;
    padding: 0 1.5rem 1.5rem;
  }

  .standard-card {
    background: white;
    border: 1px solid #e5e7eb;
    border-radius: 0.5rem;
    padding: 1rem;
    transition: all 0.2s;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.05);
  }

  .standard-card:hover {
    box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -1px rgba(0, 0, 0, 0.06);
    transform: translateY(-1px);
  }

  .standard-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.5rem;
  }

  .standard-code-badge {
    display: inline-flex;
    align-items: center;
    padding: 0.375rem 0.75rem;
    background: linear-gradient(135deg, #3b82f6 0%, #2563eb 100%);
    color: white;
    font-weight: 600;
    font-size: 0.875rem;
    border-radius: 0.375rem;
    font-family: monospace;
    letter-spacing: 0.025em;
    box-shadow: 0 2px 4px rgba(59, 130, 246, 0.3);
  }

  .standard-year {
    font-size: 0.75rem;
    color: #6b7280;
    font-weight: 500;
    white-space: nowrap;
  }

  .standard-description {
    flex: 1;
    font-size: 0.875rem;
    line-height: 1.5;
    color: #374151;
  }

  .standard-actions {
    display: flex;
    gap: 0.5rem;
    justify-content: flex-end;
    padding-top: 0.5rem;
    border-top: 1px solid #f3f4f6;
  }

  /* Row coloring for standard cards — :global() prevents Svelte scope hash issues */
  :global(.standard-card.row-bad) {
    border-left: 3px solid #fca5a5;
    background: linear-gradient(to right, #fef2f2 0%, #ffffff 100%) !important;
  }

  :global(.standard-card.row-warn) {
    border-left: 3px solid #fcd34d;
    background: linear-gradient(to right, #fffbeb 0%, #ffffff 100%) !important;
  }

  :global(.standard-card.row-good) {
    border-left: 3px solid #86efac;
    background: linear-gradient(to right, #f0fdf4 0%, #ffffff 100%) !important;
  }

  @media (max-width: 768px) {
    .standards-grid {
      grid-template-columns: 1fr;
      padding: 0 1rem 1rem;
    }

    .standard-card {
      padding: 0.875rem;
    }

    .standard-code-badge {
      font-size: 0.8125rem;
      padding: 0.3125rem 0.625rem;
    }

    .standard-description {
      font-size: 0.8125rem;
    }
  }

  .delete-note {
    font-size: 0.8125rem;
    color: #dc2626;
    font-weight: 500;
  }

  /* Form Info Banner */
  .form-info {
    padding: 0.75rem;
    background: #eff6ff;
    border: 1px solid #bfdbfe;
    border-radius: 0.375rem;
    margin-bottom: 1rem;
  }

  .form-info p {
    margin: 0;
    font-size: 0.875rem;
    color: #1e40af;
  }

  /* Search Bar */
  .search-bar {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.75rem 1.5rem;
    border-bottom: 1px solid #e5e7eb;
  }

  .search-input {
    flex: 1;
    padding: 0.5rem 0.75rem;
    border: 1px solid #d1d5db;
    border-radius: 0.375rem;
    font-size: 0.875rem;
    color: #374151;
    background: white;
    transition: border-color 0.2s, box-shadow 0.2s;
  }

  .search-input:focus {
    outline: none;
    border-color: #3b82f6;
    box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.1);
  }

  .search-input::placeholder {
    color: #9ca3af;
  }

  .search-clear {
    padding: 0.5rem 0.75rem;
    background: white;
    border: 1px solid #d1d5db;
    border-radius: 0.375rem;
    font-size: 0.8125rem;
    color: #6b7280;
    cursor: pointer;
  }

  .search-clear:hover {
    background: #f3f4f6;
    color: #374151;
  }

  .refresh-inline-btn {
    padding: 0.25rem 0.75rem;
    background: #f59e0b;
    color: white;
    border: none;
    border-radius: 0.25rem;
    font-size: 0.8125rem;
    font-weight: 500;
    cursor: pointer;
  }

  .refresh-inline-btn:hover {
    background: #d97706;
  }

  .csv-upload-controls {
    display: flex;
    gap: 0.75rem;
    align-items: center;
    padding: 0 1.5rem 1rem;
    flex-wrap: wrap;
  }

  .file-input-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  .file-pick-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.625rem 1.25rem;
    background: #3b82f6;
    color: white;
    border: none;
    border-radius: 0.5rem;
    font-size: 0.875rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s;
  }

  .file-pick-btn:hover {
    background: #2563eb;
  }

  .file-pick-icon {
    width: 1.125rem;
    height: 1.125rem;
  }

  .csv-meta {
    padding: 0 1.5rem 0.75rem;
    font-size: 0.875rem;
    color: #374151;
    margin: 0;
  }

  .csv-issues {
    margin: 0 1.5rem 1rem;
    padding: 0.75rem 1rem;
    border: 1px solid #f59e0b;
    background: #fffbeb;
    border-radius: 0.375rem;
  }

  .csv-issues h4 {
    margin: 0 0 0.5rem;
    color: #92400e;
    font-size: 0.875rem;
  }

  .csv-issues ul {
    margin: 0;
    padding-left: 1rem;
    color: #92400e;
    font-size: 0.8125rem;
  }

  /* Responsive */
  @media (max-width: 640px) {
    .objectives-container {
      padding: 0.75rem;
      margin-left: 0;
    }

    .syllabus-key-top-row {
      flex-direction: column;
      align-items: stretch;
    }

    .year-filter {
      width: 100%;
      justify-content: space-between;
    }
  }

  /* Linked Courses display in form modal */
  .linked-courses-display {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem;
    padding: 0.5rem;
    background: #f9fafb;
    border: 1px solid #e5e7eb;
    border-radius: 0.375rem;
    min-height: 2.25rem;
    align-items: center;
  }

  .text-muted {
    color: #9ca3af;
    font-size: 0.8125rem;
    font-style: italic;
  }

  /* Text wrapping fixes */
  .description-cell {
    max-width: 350px;
    word-break: break-word;
    overflow-wrap: break-word;
    line-height: 1.4;
  }

  .obj-text {
    word-break: break-word;
    overflow-wrap: break-word;
    line-height: 1.4;
  }

  .code-cell {
    white-space: nowrap;
    font-family: ui-monospace, monospace;
    font-size: 0.85rem;
  }

  .expand-cell {
    width: 2rem;
    text-align: center;
    cursor: pointer;
  }

  /* Course table styling */
  .data-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.875rem;
    background: white;
  }

  .data-table thead {
    background: #f3f4f6;
    border-bottom: 2px solid #d1d5db;
  }

  .data-table th {
    text-align: left;
    padding: 0.625rem 0.75rem;
    font-weight: 600;
    color: #374151;
    white-space: nowrap;
    font-size: 0.8125rem;
  }

  .data-table tbody tr {
    border-bottom: 1px solid #e5e7eb;
    transition: background 0.15s;
  }

  .data-table td {
    padding: 0.5rem 0.75rem;
    color: #1f2937;
    font-size: 0.875rem;
    vertical-align: middle;
  }

  .actions-cell {
    white-space: nowrap;
    text-align: right;
    display: flex;
    gap: 0.25rem;
    justify-content: flex-end;
    align-items: center;
  }

  .cache-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.5rem 1rem;
    border-radius: 0.375rem;
    font-weight: 500;
    font-size: 0.875rem;
    cursor: pointer;
    transition: all 0.2s;
    border: 1px solid #d1d5db;
    background: white;
    color: #374151;
  }

  .cache-btn:hover:not(:disabled) {
    background: #f3f4f6;
    border-color: #9ca3af;
  }

  .cache-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .objectives-col {
    text-align: right;
  }

  .objectives-cell {
    text-align: right;
  }

  /* Alert Cards */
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

  /* CSS Tooltips (works even on disabled buttons) */
  .tooltip-wrapper {
    position: relative;
    display: inline-block;
  }

  .tooltip-wrapper::after {
    content: attr(data-tooltip);
    position: absolute;
    bottom: 100%;
    left: 0;
    margin-bottom: 6px;
    padding: 0.5rem 0.75rem;
    background: #1f2937;
    color: #fff;
    font-size: 0.75rem;
    line-height: 1.4;
    border-radius: 6px;
    white-space: normal;
    width: max-content;
    max-width: 260px;
    z-index: 9999;
    pointer-events: none;
    opacity: 0;
    transition: opacity 0.15s;
    box-shadow: 0 2px 8px rgba(0,0,0,0.15);
  }

  .tooltip-wrapper:hover::after {
    opacity: 1;
  }
</style>

<!-- KeyAlerts Panel -->
<KeyAlertsPanel
  bind:sidebarWidth={keyAlertWidth}
  courses={courses}
  standards={standards}
  {clientMappings}
  isOpen={showKeyAlerts}
  onClose={() => showKeyAlerts = false}
  customThresholds={customThresholds}
  onNavigateToItem={(type, code) => setAdminNav({ type, code })}
/>
