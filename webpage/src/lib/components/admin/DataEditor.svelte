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
  import "./admin.css";
  import { authStore } from "$lib/stores/auth";
  import { API_BASE, fetchFromAPI } from "$lib/api";
  import { logger } from "$lib/utils/logger";
  import Pagination from "$lib/components/ui/Pagination.svelte";
  import KeyAlertsPanel from "./KeyAlertsPanel.svelte";

  import {
    classifyCourse,
    classifyStandard,
    resolveThresholds,
    loadCustomThresholds,
    type Thresholds,
    type AlertTone,
  } from "$lib/utils/metricsEngine";

  type DataType = "curriculum" | "standards";

  let activeDataType: DataType = $state("curriculum");
  let courses: any[] = $state([]);
  let objectives: any[] = $state([]);
  let standards: any[] = $state([]);
  let clientMappings: any[] = $state([]);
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

  // Search/filter
  let searchQuery = $state("");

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

  // Reset to page 1 when search changes
  $effect(() => {
    searchQuery;
    coursesPage = 1;
    standardsPage = 1;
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
  // Alert coloring state
  let showRowColoring = $state(true);
  let customThresholds = $state<Thresholds | null>(null);

  // Modal state
  let showModal = $state(false);
  let modalMode: "create" | "edit" = $state("create");
  let modalType: "course" | "objective" | "standard" = $state("course");
  let editingItem: any = $state(null);
  let saving = $state(false);
  let showKeyAlerts = $state(false);


  // Form fields
  let formData = $state<Record<string, any>>({});

  // Delete confirmation
  let showDeleteConfirm = $state(false);
  let itemToDelete: any = $state(null);
  let deleteType: "course" | "objective" | "standard" = $state("course");
  let deleting = $state(false);

  const resolvedThresholds = $derived(
    resolveThresholds(courses, standards, customThresholds),
  );

  // Load custom thresholds from localStorage on mount
  $effect(() => {
    const loaded = loadCustomThresholds();
    if (loaded) {
      // Ensure all required fields are present
      customThresholds = {
        courseHighPercent: loaded.courseHighPercent ?? 80,
        courseLowPercent: loaded.courseLowPercent ?? 30,
        standardHighPercent: loaded.standardHighPercent ?? 80,
        standardLowPercent: loaded.standardLowPercent ?? 30,
      };
    }
  });

  // Row classification helpers (reactive via $derived inputs)
  function getCourseAlertTone(course: any): AlertTone {
    return classifyCourse(course, resolvedThresholds, standards.length);
  }

  function getStandardAlertTone(standard: any): AlertTone {
    return classifyStandard(standard, courses, resolvedThresholds);
  }

  function handleThresholdsUpdated() {
    const loaded = loadCustomThresholds();
    if (loaded) {
      customThresholds = {
        courseHighPercent: loaded.courseHighPercent ?? 80,
        courseLowPercent: loaded.courseLowPercent ?? 30,
        standardHighPercent: loaded.standardHighPercent ?? 80,
        standardLowPercent: loaded.standardLowPercent ?? 30,
      };
    }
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
    loadData(activeDataType);
  });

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
        const [coursesResult, objectivesResult, mappingsResult] = await Promise.all([
          fetchFromAPI("/courses"),
          fetchFromAPI("/objectives"),
          fetchFromAPI("/client_mappings"),
        ]);
        const rawCourses = Array.isArray(coursesResult) ? coursesResult : [];
        courses = rawCourses.map((c: any) => ({
          ...c,
          code: c.CourseID ?? c.code,
          name: c.CourseName ?? c.name,
          semester: c.Timeline ?? c.semester,
          objectives_expanded: c.Objectives
            ? (Array.isArray(c.Objectives) ? c.Objectives : Object.values(c.Objectives))
            : (c.objectives_expanded ?? [])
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
        lastLoadTimestamp = Date.now();
        logger.info(
          `Loaded ${courses.length} courses, ${objectives.length} objectives, and ${clientMappings.length} client mappings`,
        );
      } else if (type === "standards") {
        const result = await fetchFromAPI("/capte_standards_v2");
        standards = Array.isArray(result) ? result : [];
        lastLoadTimestamp = Date.now();
        logger.info(`Loaded ${standards.length} standards`);
      }
    } catch (err: any) {
      if (err.message?.includes("network") || err.message?.includes("fetch")) {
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
        error = `Failed to load ${type}: ${err.message}`;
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
    return course.Objectives || [];
  }

  // =====================================================
  // CRUD OPERATIONS
  // =====================================================

  function openCreateModal(type: "course" | "objective" | "standard") {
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

  function openEditModal(item: any, type: "course" | "objective" | "standard") {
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
    type: "course" | "objective" | "standard",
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
      default:
        return {};
    }
  }

  function getEndpoint(type: "course" | "objective" | "standard"): string {
    switch (type) {
      case "course":
        return "/courses";
      case "objective":
        return "/objectives";
      case "standard":
        return "/capte_standards_v2";
    }
  }

  async function handleSave() {
    saving = true;
    error = null;

    try {
      const token = $authStore.token;
      if (!token) throw new Error("Not authenticated");

      const endpoint = getEndpoint(modalType);
      const url =
        modalMode === "create"
          ? `${API_BASE}${endpoint}`
          : `${API_BASE}${endpoint}/${editingItem.id}`;

      logger.info(`Saving ${modalType}:`, {
        url,
        method: modalMode === "create" ? "POST" : "PUT",
        data: formData,
      });

      const response = await fetch(url, {
        method: modalMode === "create" ? "POST" : "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(formData),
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

      // Store course_id before closing modal
      const courseIdToExpand = formData.course_id;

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

  function confirmDelete(item: any, type: "course" | "objective" | "standard") {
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
      const response = await fetch(
        `${API_BASE}${endpoint}/${itemToDelete.id}`,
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

<div class="data-editor">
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
      Courses & Objectives
    </button>
    <button
      class="tab"
      class:active={activeDataType === "standards"}
      onclick={() => (activeDataType = "standards")}
    >
      CAPTE Standards
    </button>
  </div>

  <!-- Actions Bar -->
  <div class="actions-bar">
    <div class="left-actions">
      <button
        class="refresh-btn"
        onclick={() => loadData(activeDataType)}
        disabled={loading}
      >
        {loading ? "Loading..." : "Refresh Data"}
      </button>
      <button class="cache-btn" onclick={clearCache} disabled={loading}
        >Clear Cache</button
      >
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

  <!-- Search -->
  <div class="search-bar">
    <input
      type="text"
      class="search-input"
      placeholder={activeDataType === "curriculum"
        ? "Search courses by code or name..."
        : "Search standards by code or description..."}
      bind:value={searchQuery}
    />
    {#if searchQuery}
      <button class="search-clear" onclick={() => (searchQuery = "")}
        >Clear</button
      >
    {/if}
  </div>

  <!-- Messages -->
  {#if error}
    <div class="message error">{error}</div>
  {/if}

  {#if successMessage}
    <div class="message success">{successMessage}</div>
  {/if}

  {#if dataStaleWarning && !loading}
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
                  <th>Timeline</th>
                  <th>Objectives</th>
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
                    <td>{course.Timeline || "—"}</td>
                    <td>{courseObjectives.length}</td>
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
                                          openEditModal(objective, "objective")}
                                        >Edit</button
                                      >
                                      <button
                                        class="action-btn delete small"
                                        onclick={() =>
                                          confirmDelete(objective, "objective")}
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
          <div class="data-table-wrapper">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Description</th>
                  <th>Year</th>
                  <!-- linked_courses removed; mapping lives in Client_Mappings -->
                  <th class="actions-col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {#each paginatedStandards as standard}
                  {@const stdTone = getStandardAlertTone(standard)}
                  <tr
                    class:row-bad={showRowColoring && stdTone === "bad"}
                    class:row-warn={showRowColoring && stdTone === "warn"}
                    class:row-good={showRowColoring && stdTone === "good"}
                  >
                    <td class="code-cell">{standard.objective_code || "—"}</td>
                    <td class="description-cell"
                      >{standard.objective_text || "—"}</td
                    >
                    <td>{standard.year || "—"}</td>
                    <!-- linked_courses column removed -->
                    <td class="actions-cell">
                      <button
                        class="action-btn edit"
                        onclick={() => openEditModal(standard, "standard")}
                        >Edit</button
                      >
                      <button
                        class="action-btn delete"
                        onclick={() => confirmDelete(standard, "standard")}
                        >Delete</button
                      >
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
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
              required
            />
          </div>
          <div class="form-group">
            <label for="CourseName">Course Name *</label>
            <input
              type="text"
              id="CourseName"
              bind:value={formData.CourseName}
              placeholder="e.g., Surface Anatomy"
              required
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
            <label for="standard_year">CAPTE Year</label>
            <input
              type="text"
              id="standard_year"
              bind:value={formData.year}
              placeholder="e.g., 2024"
            />
          </div>
          <!-- linked_courses form section removed; mapping lives in Client_Mappings -->
        {/if}
      </div>
      {#if error}
        <div class="error-message" style="padding: 0.5rem 1.5rem; margin-bottom: 0;" role="alert">{error}</div>
      {/if}
      <div class="modal-footer">
        <button class="btn-cancel" onclick={closeModal} disabled={saving}
          >Cancel</button
        >
        <button class="btn-save" onclick={handleSave} disabled={saving}>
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
        <button class="btn-cancel" onclick={cancelDelete} disabled={deleting}
          >Cancel</button
        >
        <button class="btn-delete" onclick={handleDelete} disabled={deleting}>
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
    overflow: hidden;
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

  /* Toggle Colors Button */
  .toggle-colors-btn {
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

  .toggle-colors-btn:hover {
    background: #f3f4f6;
    border-color: #9ca3af;
  }

  .toggle-colors-btn.active {
    background: #eff6ff;
    border-color: #3b82f6;
    color: #1d4ed8;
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

  .actions-cell {
    white-space: nowrap;
    text-align: right;
  }
</style>

<!-- KeyAlerts Panel -->
<KeyAlertsPanel
  courses={courses}
  standards={standards}
  {clientMappings}
  isOpen={showKeyAlerts}
  onClose={() => showKeyAlerts = false}
  position="popup"
  customThresholds={customThresholds}
/>
