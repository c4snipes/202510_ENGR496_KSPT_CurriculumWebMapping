<!--
 * Audit Log Component
 *
 * Admin-only component for viewing system audit logs.
 * Displays all data modifications with filters for action type, collection, and date range.
 -->

<script lang="ts">
  import { onMount } from "svelte";
  import { authStore } from "$lib/stores/auth";
  import { logger } from "$lib/utils/logger";
  import { API_BASE } from "$lib/api";
  import Pagination from "$lib/components/ui/Pagination.svelte";
  import "./admin.css";
  import { toast } from '$lib/stores/toast.svelte';

  interface AuditEntry {
    id: string;
    timestamp: string;
    userId: string;
    userEmail: string;
    action:
      | "create"
      | "update"
      | "delete"
      | "role_change"
      | "upload"
      | "replace_file"
      | "rerun_analysis"
      | "save_working_copy"
      | "rerun_analysis_from_editor"
      | "promote_working_copy";
    collection: string;
    documentId: string;
    changes?: {
      before: any;
      after: any;
    };
  }

  // State
  let logs = $state<AuditEntry[]>([]);
  let loading = $state(true);
  let error = $state<string | null>(null);

  // Filters
  let filterAction = $state<string>("all");
  let filterCollection = $state<string>("all");
  let filterUser = $state<string>("");
  let startDate = $state<string>("");
  let endDate = $state<string>("");

  // Pagination state
  let currentPage = $state(1);
  let itemsPerPage = $state(25);
  let limit = $state(50);
  let hasMore = $state(false);

  // Expanded row for viewing changes
  let expandedId = $state<string | null>(null);

  // Client-side paginated view of fetched logs
  let paginatedLogs = $derived.by(() => {
    const start = (currentPage - 1) * itemsPerPage;
    return logs.slice(start, start + itemsPerPage);
  });

  const actionColors: Record<string, string> = {
    create: "#16a34a",
    update: "#2563eb",
    delete: "#dc2626",
    role_change: "#9333ea",
    upload: "#d97706",
    replace_file: "#0f766e",
    rerun_analysis: "#b45309",
    save_working_copy: "#0284c7",
    rerun_analysis_from_editor: "#7c3aed",
    promote_working_copy: "#0f766e",
  };

  const actionLabels: Record<string, string> = {
    create: "Create",
    update: "Update",
    delete: "Delete",
    role_change: "Role Change",
    upload: "Upload",
    replace_file: "Replace File",
    rerun_analysis: "Rerun Analysis",
    save_working_copy: "Save Working Copy",
    rerun_analysis_from_editor: "Rerun From Editor",
    promote_working_copy: "Replace Original With Edited Copy",
  };

  onMount(async () => {
    await loadLogs();
  });

  async function loadLogs() {
    loading = true;
    error = null;

    try {
      const token = $authStore.token;
      if (!token) {
        throw new Error("Not authenticated");
      }

      const params = new URLSearchParams();
      params.set("limit", limit.toString());
      if (filterAction !== "all") params.set("action", filterAction);
      if (filterCollection !== "all")
        params.set("collection", filterCollection);
      if (filterUser) params.set("userId", filterUser);
      if (startDate) params.set("startDate", startDate);
      if (endDate) params.set("endDate", endDate);

      const response = await fetch(
        `${API_BASE}/admin/audit-logs?${params}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      );

      if (!response.ok) {
        let errorMsg = `HTTP ${response.status}`;
        try {
          const errorData = await response.json();
          errorMsg = errorData.message || errorMsg;
        } catch { /* response wasn't JSON */ }
        throw new Error(errorMsg);
      }

      const data = await response.json();
      logs = Array.isArray(data.logs) ? data.logs : Array.isArray(data) ? data : [];
      hasMore = data.hasMore || false;
      logger.info(`Loaded ${logs.length} audit log entries`);
    } catch (err) {
      error = err instanceof Error ? err.message : "Failed to load audit logs";
      logger.error("Error loading audit logs:", err);
    } finally {
      loading = false;
    }
  }

  function formatTimestamp(timestamp: string): string {
    const date = new Date(timestamp);
    return date.toLocaleString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }

  function toggleExpanded(id: string) {
    expandedId = expandedId === id ? null : id;
  }

  const collectionLabels: Record<string, string> = {
    Admin_Uploads: "Admin Uploads",
    Capte_Standards: "CAPTE Standards",
    Client_Mappings: "Client Mappings",
    Client_Mappings_Syllaby: "Client Mappings Syllabus",
    Client_Mappings_Syllabus: "Client Mappings Syllabus",
    Courses_Objectives: "Course Objectives",
    Users: "Users",
    AI_Mappings: "AI Mappings",
    AI_Mappings_Syllaby_Approval: "AI Mapping Syllabus Approval",
    AI_Mappings_Syllabus_Approval: "AI Mapping Syllabus Approval",
  };

  function friendlyCollection(collection: string): string {
    return collectionLabels[collection] || collection;
  }

  function summarizeChange(log: AuditEntry): string {
    const target = friendlyCollection(log.collection);
    const name = extractName(log);
    switch (log.action) {
      case "create": return `Added ${name ? `"${name}" to` : "a new entry in"} ${target}`;
      case "update": return `Updated ${name ? `"${name}" in` : "an entry in"} ${target}`;
      case "delete": return `Removed ${name ? `"${name}" from` : "an entry from"} ${target}`;
      case "role_change": return `Changed role for ${name || "a user"}`;
      default: return `Modified ${target}`;
    }
  }

  function extractName(log: AuditEntry): string {
    const data = log.changes?.after || log.changes?.before;
    if (!data) return "";
    return data.CourseName || data.CourseID || data.name || data.email ||
           data.objective_code || data.displayName || "";
  }

  function formatChanges(changes: any): string {
    if (!changes) return "No changes recorded";
    try {
      return JSON.stringify(changes, null, 2);
    } catch {
      return "Unable to format changes";
    }
  }

  function handlePageChange(page: number) {
    currentPage = page;
  }

  function handleItemsPerPageChange(size: number) {
    itemsPerPage = size;
    currentPage = 1;
  }

  function applyFilters() {
    currentPage = 1;
    loadLogs();
  }

  function clearFilters() {
    filterAction = "all";
    filterCollection = "all";
    filterUser = "";
    startDate = "";
    endDate = "";
    currentPage = 1;
    loadLogs();
  }

  function downloadAuditLog() {
    if (logs.length === 0) {
      toast.warning("No logs to download");
      return;
    }

    try {
      // Convert logs to CSV format
      const headers = [
        "Timestamp",
        "User",
        "Action",
        "Summary",
        "Collection",
        "Changes",
      ];
      const csvRows = [headers.join(",")];

      logs.forEach((log) => {
        const row = [
          `"${formatTimestamp(log.timestamp)}"`,
          `"${log.userEmail}"`,
          `"${actionLabels[log.action] || log.action}"`,
          `"${summarizeChange(log).replace(/"/g, '""')}"`,
          `"${friendlyCollection(log.collection)}"`,
          `"${log.changes ? JSON.stringify(log.changes).replace(/"/g, '""') : ""}"`,
        ];
        csvRows.push(row.join(","));
      });

      const csvContent = csvRows.join("\n");

      // Create blob and download
      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const link = document.createElement("a");
      const url = URL.createObjectURL(blob);

      link.setAttribute("href", url);
      link.setAttribute(
        "download",
        `audit-log-${new Date().toISOString().split("T")[0]}.csv`,
      );
      link.style.visibility = "hidden";

      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      logger.info("Audit log downloaded successfully");
    } catch (err) {
      logger.error("Error downloading audit log:", err);
      toast.error("Failed to download audit log");
    }
  }
</script>

<div class="audit-log">
  <div class="admin-header-simple">
    <div>
      <h2>Audit Log</h2>
      <p class="admin-subtitle-dark">
        View all system changes and modifications
      </p>
    </div>
    <div class="header-actions">
      <button
        class="download-btn"
        onclick={downloadAuditLog}
        disabled={loading || logs.length === 0}
      >
        <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"
          />
        </svg>
        Download CSV
      </button>
      <button class="refresh-btn" onclick={loadLogs} disabled={loading}>
        <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
          />
        </svg>
        Refresh
      </button>
    </div>
  </div>

  <!-- Filters -->
  <div class="filters">
    <div class="filter-row">
      <select bind:value={filterAction} class="filter-select">
        <option value="all">All Actions</option>
        <option value="create">Create</option>
        <option value="update">Update</option>
        <option value="delete">Delete</option>
        <option value="role_change">Role Change</option>
      </select>

      <select bind:value={filterCollection} class="filter-select">
        <option value="all">All Collections</option>
        <option value="courses">Courses</option>
        <option value="objectives">Objectives</option>
        <option value="capte_standards_v2">CAPTE Standards</option>
        <option value="course_objectives">Course Objectives Mappings</option>
        <option value="users">Users</option>
        <option value="accreditation_settings">Settings</option>
      </select>

      <input
        type="text"
        bind:value={filterUser}
        placeholder="Filter by user email..."
        class="filter-input"
      />
    </div>

    <div class="filter-row">
      <div class="date-filter">
        <label for="start-date">From:</label>
        <input
          type="date"
          id="start-date"
          bind:value={startDate}
          class="date-input"
        />
      </div>
      <div class="date-filter">
        <label for="end-date">To:</label>
        <input
          type="date"
          id="end-date"
          bind:value={endDate}
          class="date-input"
        />
      </div>
      <button class="apply-btn" onclick={applyFilters}>Apply</button>
      <button class="clear-btn" onclick={clearFilters}>Clear</button>
    </div>
  </div>

  <!-- Loading State -->
  {#if loading}
    <div class="loading">
      <div class="spinner"></div>
      <p>Loading audit logs...</p>
    </div>
  {/if}

  <!-- Error State -->
  {#if error && !loading}
    <div class="error">
      <p>{error}</p>
      <button onclick={loadLogs}>Retry</button>
    </div>
  {/if}

  <!-- Logs Table -->
  {#if !loading && !error}
    {#if logs.length === 0}
      <div class="empty-state">
        <p>No audit log entries found.</p>
      </div>
    {:else}
      <div class="table-container">
        <table class="logs-table">
          <thead>
            <tr>
              <th>When</th>
              <th>Who</th>
              <th>Action</th>
              <th>What Changed</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {#each paginatedLogs as log (log.id)}
              <tr class:expanded={expandedId === log.id}>
                <td class="timestamp">{formatTimestamp(log.timestamp)}</td>
                <td class="user">{log.userEmail}</td>
                <td>
                  <span
                    class="action-badge"
                    style="background-color: {actionColors[
                      log.action
                    ]}20; color: {actionColors[
                      log.action
                    ]}; border-color: {actionColors[log.action]}40;"
                  >
                    {actionLabels[log.action] || log.action}
                  </span>
                </td>
                <td class="summary">{summarizeChange(log)}</td>
                <td>
                  <button
                    class="details-btn"
                    onclick={() => toggleExpanded(log.id)}
                  >
                    {expandedId === log.id ? "Hide" : "View"}
                  </button>
                </td>
              </tr>
              {#if expandedId === log.id}
                <tr class="changes-row">
                  <td colspan="5">
                    <div class="changes-container">
                      <div class="changes-section">
                        <h4>Before</h4>
                        <pre>{formatChanges(log.changes?.before)}</pre>
                      </div>
                      <div class="changes-section">
                        <h4>After</h4>
                        <pre>{formatChanges(log.changes?.after)}</pre>
                      </div>
                    </div>
                  </td>
                </tr>
              {/if}
            {/each}
          </tbody>
        </table>
      </div>

      <Pagination
        totalItems={logs.length}
        {currentPage}
        {itemsPerPage}
        onPageChange={handlePageChange}
        onItemsPerPageChange={handleItemsPerPageChange}
      />
      {#if hasMore}
        <div class="load-more">
          <button
            class="load-more-btn"
            onclick={() => {
              limit += 50;
              loadLogs();
            }}
          >
            Load more entries from server
          </button>
        </div>
      {/if}
    {/if}
  {/if}
</div>

<style>
  /* Component-specific layout */
  .audit-log {
    background: white;
    border: 1px solid #e5e7eb;
    border-radius: 0.5rem;
    padding: 1.5rem;
  }

  /* .admin-header-simple, .admin-subtitle-dark provided by admin.css */

  /* Filter-specific sizing overrides (base styles in admin.css) */
  .filter-select {
    min-width: 150px;
  }

  .filter-input {
    min-width: 200px;
  }

  /* Table container customization */
  .table-container {
    overflow-x: auto;
    border: 1px solid #e5e7eb;
    border-radius: 0.375rem;
  }

  .logs-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.875rem;
  }

  .logs-table thead {
    background: #f9fafb;
  }

  .logs-table th {
    text-align: left;
    padding: 0.75rem 1rem;
    font-weight: 600;
    color: #374151;
    border-bottom: 1px solid #e5e7eb;
  }

  .logs-table td {
    padding: 0.75rem 1rem;
    border-bottom: 1px solid #f3f4f6;
    vertical-align: middle;
  }

  .logs-table tbody tr:hover {
    background: #f9fafb;
  }

  .logs-table tbody tr.expanded {
    background: #eff6ff;
  }

  /* Audit-specific cell styles */
  .timestamp {
    font-family: monospace;
    font-size: 0.8125rem;
    color: #6b7280;
    white-space: nowrap;
  }

  .user {
    max-width: 200px;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .action-badge {
    display: inline-block;
    padding: 0.25rem 0.5rem;
    border-radius: 0.25rem;
    font-size: 0.75rem;
    font-weight: 600;
    border: 1px solid;
    text-transform: capitalize;
  }

  .summary {
    font-size: 0.8125rem;
    color: #374151;
    max-width: 300px;
  }

  /* .details-btn styles provided by admin.css */

  /* Changes expansion customization */
  .changes-row td {
    padding: 0 !important;
    background: #f9fafb;
  }

  /* Overrides on top of admin.css .changes-section base styles */
  .changes-section h4 {
    text-transform: uppercase;
    color: #6b7280;
  }

  .changes-section pre {
    max-height: 200px;
    overflow-y: auto;
  }

  .load-more {
    display: flex;
    justify-content: center;
    padding: 0.75rem 0;
  }

  /* Responsive overrides */
  @media (max-width: 768px) {
    .filter-select,
    .filter-input {
      width: 100%;
    }
  }
</style>
