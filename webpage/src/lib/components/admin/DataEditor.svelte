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

  type UploadImportType = "csvUpload" | "capteUpload" | "syllabusUpload";

  const ALLOWED_SYLLABUS_EXTENSIONS = new Set(["pdf", "doc", "docx"]);
  const MAX_SYLLABUS_UPLOAD_SIZE_BYTES = 10 * 1024 * 1024;

  let activeDataType: DataType = $state("curriculum");
  let activeUploadType: UploadImportType = $state("csvUpload");
  let courses: any[] = $state([]);
  let objectives: any[] = $state([]);
  let standards: any[] = $state([]);
  let clientMappings: any[] = $state([]);
  let aiMappings: any[] = $state([]);
  let loading = $state(false);
  let error = $state<string | null>(null);
  let successMessage = $state<string | null>(null);
  let lastLoadTimestamp = $state<number>(0);
  let dataStaleWarning = $state(false);

  // Track expanded courses
  let expandedCourses = $state<Set<string>>(new Set());

  // Pagination state
  let coursesPage = $state(1);
  let coursesPerPage = $state(10);
  let standardsPage = $state(1);
  let standardsPerPage = $state(25);
  let aiMappingsPage = $state(1);
  let aiMappingsPerPage = $state(25);

  // Search/filter
  let searchQuery = $state("");
  let csvFileName = $state("");
  let csvPreviewCourses: any[] = $state([]);
  let csvParseIssues: string[] = $state([]);
  let csvUploading = $state(false);
  let csvRowsParsed = $state(0);
  let captePdfFile: File | null = $state(null);
  let captePdfFileName = $state("");
  let capteUploading = $state(false);
  let capteClearExisting = $state(false);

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
  let syllabusGeminiApiKeyMode = $state<GeminiApiKeyMode>("project");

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

  // Reset to page 1 when search changes
  $effect(() => {
    searchQuery;
    coursesPage = 1;
    standardsPage = 1;
    aiMappingsPage = 1;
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
      activeDataType === "courseReview" ||
      activeDataType === "uploads" ||
      activeDataType === "aiMappings"
    ) return;
    loadData(activeDataType);
  });

  onMount(() => {
    syncStoredSyllabusGeminiApiKey();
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
    syllabusGeminiApiKeyStatusMessage =
      "Custom AI key saved in this browser. It is now selected for new course-objective and syllabus analysis started from here.";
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
    setStoredGeminiApiKeyMode(mode);
    syllabusGeminiApiKeyErrorMessage = null;
    syllabusGeminiApiKeyStatusMessage =
      mode === "custom"
        ? "New course-objective and syllabus analysis from this browser will use your saved personal key."
        : "New course-objective and syllabus analysis from this browser will use the project backend key.";
  }

  function clearSyllabusGeminiApiKeySetting() {
    clearStoredGeminiApiKey();
    syllabusGeminiApiKeyInput = "";
    syllabusHasSavedGeminiApiKey = false;
    syllabusGeminiApiKeyMode = "project";
    syllabusGeminiApiKeyStatusMessage =
      "Saved personal key removed. New course-objective and syllabus analysis from this browser will use the project backend key.";
    syllabusGeminiApiKeyErrorMessage = null;
    showSyllabusGeminiApiKey = false;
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
        `Uploaded ${syllabusFiles.length} file${syllabusFiles.length === 1 ? "" : "s"} successfully. Open Syllabus Review once processing finishes to review the queue.`;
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
      } else if (type === "standards") {
        const result = await fetchFromAPI("/capte_standards_v2");
        standards = Array.isArray(result) ? result : [];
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

    if (cell.length > 0 || row.length > 0) {
      row.push(cell);
      rows.push(row);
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

      const parsedYear = Number.parseInt(yearRaw, 10);
      if (Number.isNaN(parsedYear)) {
        issues.push(`Line ${lineNumber}: Year "${yearRaw}" is not a valid integer.`);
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

  async function handleCaptePdfSelected(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0] ?? null;

    captePdfFile = null;
    captePdfFileName = "";
    error = null;
    successMessage = null;

    if (!file) return;

    if (!file.name.toLowerCase().endsWith(".pdf")) {
      error = "Please select a .pdf file.";
      return;
    }

    captePdfFile = file;
    captePdfFileName = file.name;
  }

  function clearCaptePdfSelection() {
    captePdfFile = null;
    captePdfFileName = "";
    capteClearExisting = false;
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

  async function uploadCaptePdf() {
    if (!captePdfFile) {
      error = "Please choose a PDF file first.";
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
      const pdfBase64 = await fileToBase64(captePdfFile);

      const response = await fetch(`${API_BASE}/capte/import-pdf`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          fileName: captePdfFile.name,
          pdfBase64,
          clearExisting: capteClearExisting,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(
          errorData.message || errorData.error || "CAPTE standards upload failed",
        );
      }

      const result = await response.json();
      const summary = result.summary || {};

      successMessage =
        `CAPTE import complete. Imported ${summary.imported_count ?? 0} standards into Test_Capte.`;
      await loadData("standards");
    } catch (err: any) {
      error = err.message;
      logger.error("CAPTE PDF upload failed:", err);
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
    formData = { ...item };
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
        return { CourseID: "", CourseName: "", Timeline: "" };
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
      onclick={() => (activeDataType = "curriculum")}
    >
      Course Objectives Review
    </button>
    <button
      class="tab"
      class:active={activeDataType === "courseReview"}
      onclick={() => (activeDataType = "courseReview")}
    >
      Course Review
    </button>
    <button
      class="tab"
      class:active={activeDataType === "standards"}
      onclick={() => (activeDataType = "standards")}
    >
      CAPTE Standards
    </button>
    <button
      class="tab"
      class:active={activeDataType === "uploads"}
      onclick={() => (activeDataType = "uploads")}
    >
      Uploads & Imports
    </button>
    <button
      class="tab"
      class:active={activeDataType === "aiMappings"}
      onclick={() => (activeDataType = "aiMappings")}
    >
      Syllabus Review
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
        {#if activeDataType === "curriculum"}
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
        <h3 class="admin-section-title">Course Review</h3>
        <p class="section-hint">
          This area is ready for the course review workflow. It is intentionally empty for now.
        </p>
        <div class="empty-state">
          <p>Course Review is coming next.</p>
        </div>
      </div>
    {:else if activeDataType === "curriculum"}
      <!-- Courses with Expandable Objectives -->
      <div class="section">
        <h3 class="admin-section-title">
          Courses ({filteredCourses.length}{searchQuery
            ? ` of ${courses.length}`
            : ""})
        </h3>
        <p class="section-hint">
          Click on a course row to expand and view its objectives
        </p>
        {#if courses.length === 0}
          <div class="empty-state">
            <p>No courses found</p>
            <button
              class="add-btn small"
              onclick={() => openCreateModal("course")}>Add First Course</button
            >
          </div>
        {:else}
          <div class="data-table-wrapper">
            <table class="data-table">
              <thead>
                <tr>
                  <th class="expand-col"></th>
                  <th>Course ID</th>
                  <th>Course Name</th>
                  {#if !showKeyAlerts}<th>Timeline</th>{/if}
                  <th class="objectives-col">Objectives</th>
                  <th class="actions-col">Actions</th>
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
                    <td class="code-cell">{course.CourseID || "—"}</td>
                    <td>{course.CourseName || "—"}</td>
                    {#if !showKeyAlerts}<td>{course.Timeline || "—"}</td>{/if}
                    <td class="objectives-cell">{courseObjectives.length}</td>
                    <td
                      class="actions-cell"
                      onclick={(e) => e.stopPropagation()}
                    >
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
                  </tr>
                  {#if isExpanded}
                    <tr class="objectives-row">
                      <td colspan="7">
                        <div class="objectives-container">
                          <div class="objectives-header">
                            <h4>Course Objectives</h4>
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
                                  <th class="actions-col">Actions</th>
                                </tr>
                              </thead>
                              <tbody>
                                {#each courseObjectives as objective, index}
                                  <tr>
                                    <td class="obj-number">{index + 1}</td>
                                    <td class="obj-text"
                                      >{objective.Description || "—"}</td
                                    >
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
              coursesPerPage = size;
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
          Upload the source files that feed the system: course objectives CSVs, CAPTE standards PDFs, and course syllabi.
        </p>

        <div class="shared-ai-key-panel">
          <div class="syllabus-key-panel">
            <div class="syllabus-key-header">
              <div>
                <h5 class="syllabus-key-title">AI Key For Course And Syllabus Analysis</h5>
                <p class="section-hint syllabus-key-hint">
                  Choose whether uploads and AI remapping started from this browser should use the project backend key or your
                  own saved Gemini key.
                </p>
              </div>
              <span class:saved={syllabusHasSavedGeminiApiKey} class="syllabus-key-badge">
                {#if syllabusGeminiApiKeyMode === "custom" && syllabusHasSavedGeminiApiKey}
                  Personal key selected
                {:else if syllabusHasSavedGeminiApiKey}
                  Project key selected
                {:else}
                  Using project key
                {/if}
              </span>
            </div>

            <div class="syllabus-key-mode-row" role="radiogroup" aria-label="AI key source">
              <button
                type="button"
                class:active={syllabusGeminiApiKeyMode === "project"}
                class="syllabus-key-mode-btn"
                onclick={() => updateSyllabusGeminiApiKeyMode("project")}
              >
                Use Project Backend Key
              </button>
              <button
                type="button"
                class:active={syllabusGeminiApiKeyMode === "custom"}
                class="syllabus-key-mode-btn"
                onclick={() => updateSyllabusGeminiApiKeyMode("custom")}
                disabled={!syllabusHasSavedGeminiApiKey}
              >
                Use My Saved Key
              </button>
            </div>

            <div class="syllabus-key-input-row">
              <input
                class="syllabus-key-input"
                type={showSyllabusGeminiApiKey ? "text" : "password"}
                bind:value={syllabusGeminiApiKeyInput}
                placeholder="Paste Gemini API key"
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
              This applies to course-objectives CSV analysis, objective add/edit remapping, syllabus uploads, file replacements,
              reruns, edited-copy reruns, and promoted-document reruns started from this browser.
            </p>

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
            CAPTE Standards PDF
          </button>
          <button
            class="tab"
            class:active={activeUploadType === "syllabusUpload"}
            onclick={() => (activeUploadType = "syllabusUpload")}
          >
            Syllabus Upload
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
                        <td>{course.Year || "—"}</td>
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
            <h4 class="admin-section-title upload-panel-title">CAPTE Standards Upload</h4>
            <p class="section-hint">
              Upload a CAPTE standards PDF. The file is parsed into JSON and imported into Firestore collection <strong>Test_Capte</strong>.
            </p>

            <div class="csv-upload-controls">
              <input
                id="capte-upload-input"
                type="file"
                accept=".pdf,application/pdf"
                onchange={handleCaptePdfSelected}
                class="file-input-hidden"
              />
              <button class="file-pick-btn" onclick={() => document.getElementById('capte-upload-input')?.click()}>
                <svg class="file-pick-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" />
                  <polyline points="17 8 12 3 7 8" />
                  <line x1="12" y1="3" x2="12" y2="15" />
                </svg>
                Choose PDF File
              </button>
              {#if captePdfFile}
                <button class="clear-btn" onclick={clearCaptePdfSelection}>Clear</button>
                <button
                  class="add-btn"
                  onclick={uploadCaptePdf}
                  disabled={capteUploading}
                >
                  {capteUploading ? "Uploading..." : "Upload & Import"}
                </button>
              {/if}
            </div>

            {#if captePdfFileName}
              <p class="csv-meta">File: <strong>{captePdfFileName}</strong></p>
              <div class="csv-upload-controls" style="padding-top: 0;">
                <label style="display: inline-flex; align-items: center; gap: 0.5rem; font-size: 0.875rem; color: #374151;">
                  <input type="checkbox" bind:checked={capteClearExisting} />
                  Clear existing documents in <strong>Test_Capte</strong> before import
                </label>
              </div>
            {:else}
              <div class="empty-state">
                <p>No PDF selected yet.</p>
              </div>
            {/if}
          </div>
        {:else if activeUploadType === "syllabusUpload"}
          <div class="upload-panel">
            <h4 class="admin-section-title upload-panel-title">Syllabus Upload</h4>
            <p class="section-hint">
              Upload course syllabi as PDF, DOCX, or DOC files. Once processing finishes, review and approve them in <strong>Syllabus Review</strong>.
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
        {/if}
      </div>
    {:else if activeDataType === "aiMappings"}
      <div class="section data-editor-ai-review">
        <AiMapping />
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
              <label for="Timeline">Timeline</label>
              <select id="Timeline" bind:value={formData.Timeline}>
                <option value="">Select...</option>
                <option value="Semester I">Semester I</option>
                <option value="Semester II">Semester II</option>
                <option value="Summer">Summer</option>
              </select>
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
    margin-top: 0.75rem;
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
