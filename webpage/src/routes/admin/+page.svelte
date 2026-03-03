<script lang="ts">
  import { authStore } from '$lib/stores/auth';
  import { API_BASE } from '$lib/api';
  import { goto } from '$app/navigation';
  import Tabs from '$lib/components/Tabs.svelte';
  import DataEditor from '$lib/components/admin/DataEditor.svelte';
  import StandardsMapping from '$lib/components/admin/StandardsMapping.svelte';
  import KeyAlertsPanel from '$lib/components/admin/KeyAlertsPanel.svelte';
  import AuditLog from '$lib/components/admin/AuditLog.svelte';
  import '$lib/components/admin/admin.css';

  const ALLOWED_UPLOAD_EXTENSIONS = new Set(['pdf', 'doc', 'docx']);
  const MAX_UPLOAD_SIZE_BYTES = 10 * 1024 * 1024;

  let activeTab = $state('data');
  let uploadInputEl = $state<HTMLInputElement | null>(null);
  let selectedUploadFiles = $state<File[]>([]);
  let uploadInProgress = $state(false);
  let uploadStatusMessage = $state<string | null>(null);
  let uploadErrorMessage = $state<string | null>(null);

  const adminTabs = [
    { id: 'data', label: 'Data Editor' },
    { id: 'standards', label: 'Standards Mapping' },
    { id: 'alerts', label: 'Key Alerts' },
    { id: 'audit', label: 'Audit Log' }
  ];

  let tabLabels = $derived(adminTabs.map(t => t.label));
  let selectedTabLabel = $derived(adminTabs.find(t => t.id === activeTab)?.label ?? 'Data Editor');

  function handleTabChange(label: string) {
    const tab = adminTabs.find(t => t.label === label);
    if (tab) activeTab = tab.id;
  }

  function getFileExtension(fileName: string): string {
    const lastDot = fileName.lastIndexOf('.');
    if (lastDot === -1) return '';
    return fileName.slice(lastDot + 1).toLowerCase();
  }

  function formatUploadSize(bytes: number): string {
    if (bytes >= 1024 * 1024) {
      return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
    }
    return `${Math.ceil(bytes / 1024)}KB`;
  }

  function clearUploadSelection() {
    selectedUploadFiles = [];
    if (uploadInputEl) uploadInputEl.value = '';
  }

  function openUploadPicker() {
    uploadInputEl?.click();
  }

  function handleUploadFileSelection(event: Event) {
    const input = event.currentTarget as HTMLInputElement | null;
    const files = Array.from(input?.files ?? []);

    uploadStatusMessage = null;
    uploadErrorMessage = null;

    if (files.length === 0) {
      clearUploadSelection();
      return;
    }

    const invalidByType = files.filter((file) => !ALLOWED_UPLOAD_EXTENSIONS.has(getFileExtension(file.name)));
    if (invalidByType.length > 0) {
      const invalidNames = invalidByType.map((file) => file.name).join(', ');
      uploadErrorMessage = `Unsupported file type: ${invalidNames}. Allowed: PDF, DOC, DOCX.`;
      clearUploadSelection();
      return;
    }

    const invalidBySize = files.filter((file) => file.size > MAX_UPLOAD_SIZE_BYTES);
    if (invalidBySize.length > 0) {
      const fileDescriptions = invalidBySize
        .map((file) => `${file.name} (${formatUploadSize(file.size)})`)
        .join(', ');
      uploadErrorMessage = `File too large: ${fileDescriptions}. Max size is 10MB per file.`;
      clearUploadSelection();
      return;
    }

    selectedUploadFiles = files;
  }

  function readFileAsBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();

      reader.onload = () => {
        if (typeof reader.result !== 'string') {
          reject(new Error(`Failed to read ${file.name}.`));
          return;
        }

        const split = reader.result.split(',', 2);
        const base64 = split[1];
        if (!base64) {
          reject(new Error(`Failed to encode ${file.name}.`));
          return;
        }

        resolve(base64);
      };

      reader.onerror = () => reject(new Error(`Failed to read ${file.name}.`));
      reader.readAsDataURL(file);
    });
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

  async function submitUploadFiles() {
    if (selectedUploadFiles.length === 0 || uploadInProgress) return;

    const token = $authStore.token;
    if (!token) {
      uploadErrorMessage = 'Authentication token expired. Refresh and try again.';
      return;
    }

    uploadInProgress = true;
    uploadStatusMessage = null;
    uploadErrorMessage = null;

    try {
      for (let i = 0; i < selectedUploadFiles.length; i += 1) {
        const file = selectedUploadFiles[i];
        uploadStatusMessage = `Uploading ${i + 1}/${selectedUploadFiles.length}: ${file.name}`;

        const fileContentBase64 = await readFileAsBase64(file);
        const response = await fetch(`${API_BASE}/admin/uploads`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            fileName: file.name,
            mimeType: file.type,
            fileContentBase64
          })
        });

        if (!response.ok) {
          throw new Error(await getUploadErrorMessage(response));
        }
      }

      uploadStatusMessage = `Uploaded ${selectedUploadFiles.length} file${selectedUploadFiles.length === 1 ? '' : 's'} successfully.`;
      clearUploadSelection();
    } catch (error: unknown) {
      uploadErrorMessage = error instanceof Error ? error.message : 'Upload failed.';
    } finally {
      uploadInProgress = false;
    }
  }

  // Redirect non-admin users back to home
  $effect(() => {
    if (!$authStore.loading && $authStore.user && $authStore.role !== 'admin') {
      goto('/');
    }
  });
</script>

{#if $authStore.loading}
  <div class="flex items-center justify-center py-20">
    <p class="text-gray-500">Loading...</p>
  </div>
{:else if !$authStore.user}
  <div class="flex items-center justify-center py-20">
    <div class="text-center space-y-4">
      <h2 class="text-2xl font-bold text-gray-800">Admin Sign In Required</h2>
      <p class="text-gray-500">Please sign in with your admin account using the button above.</p>
    </div>
  </div>
{:else if $authStore.role !== 'admin'}
  <div class="flex items-center justify-center py-20">
    <div class="text-center space-y-4">
      <h2 class="text-2xl font-bold text-gray-800">Access Denied</h2>
      <p class="text-gray-500">You do not have admin privileges.</p>
      <a href="/" class="inline-block rounded-md bg-gray-200 px-6 py-3 font-medium hover:bg-gray-300 transition-colors">Back to Home</a>
    </div>
  </div>
{:else}
<div class="admin-layout">
  <header class="admin-header">
    <h1>Admin Dashboard</h1>
    <div class="admin-header-actions">
      <div class="upload-controls">
        <input
          bind:this={uploadInputEl}
          type="file"
          accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          multiple
          class="upload-input-hidden"
          onchange={handleUploadFileSelection}
        />
        <button class="upload-btn upload-btn-secondary" onclick={openUploadPicker} disabled={uploadInProgress}>
          Select Files
        </button>
        <button
          class="upload-btn upload-btn-primary"
          onclick={submitUploadFiles}
          disabled={uploadInProgress || selectedUploadFiles.length === 0}
        >
          {uploadInProgress ? 'Submitting...' : 'Submit PDF/DOCX/DOC'}
        </button>
      </div>
      <a href="/" class="back-btn">
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
        Back to Standards
      </a>
    </div>
  </header>

  {#if selectedUploadFiles.length > 0}
    <p class="upload-selected">
      Selected {selectedUploadFiles.length} file{selectedUploadFiles.length === 1 ? '' : 's'}:
      {selectedUploadFiles.map((file) => file.name).join(', ')}
    </p>
  {/if}

  {#if uploadErrorMessage}
    <p class="upload-message upload-error">{uploadErrorMessage}</p>
  {/if}

  {#if uploadStatusMessage}
    <p class="upload-message upload-success">{uploadStatusMessage}</p>
  {/if}

  <div class="admin-tabs">
    <Tabs tabs={tabLabels} selectedTab={selectedTabLabel} onTabChange={handleTabChange} />
  </div>

  <main class="admin-content">
    {#if activeTab === 'data'}
      <DataEditor />
    {:else if activeTab === 'standards'}
      <StandardsMapping />
    {:else if activeTab === 'alerts'}
      <KeyAlertsPanel />
    {:else if activeTab === 'audit'}
      <AuditLog />
    {/if}
  </main>
</div>
{/if}

<style>
  .admin-layout {
    max-width: 1200px;
    margin: 0 auto;
    padding: 1.5rem 2rem 2rem;
  }

  .admin-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 1rem;
    margin-bottom: 1.5rem;
  }

  .admin-header h1 {
    font-size: 1.75rem;
    font-weight: 700;
    color: #1e293b;
  }

  .admin-header-actions {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    margin-left: auto;
    flex-wrap: wrap;
    justify-content: flex-end;
  }

  .upload-controls {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    flex-wrap: wrap;
  }

  .upload-input-hidden {
    display: none;
  }

  .upload-btn {
    border: 1px solid #d1d5db;
    border-radius: 6px;
    font-size: 0.875rem;
    font-weight: 600;
    padding: 0.5rem 0.875rem;
    cursor: pointer;
    transition: background 0.15s, color 0.15s, border-color 0.15s;
  }

  .upload-btn-secondary {
    background: #ffffff;
    color: #1f2937;
  }

  .upload-btn-secondary:hover:not(:disabled) {
    background: #f8fafc;
    border-color: #9ca3af;
  }

  .upload-btn-primary {
    background: #2563eb;
    color: #ffffff;
    border-color: #2563eb;
  }

  .upload-btn-primary:hover:not(:disabled) {
    background: #1d4ed8;
    border-color: #1d4ed8;
  }

  .upload-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .back-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.5rem 1rem;
    background: #f1f5f9;
    color: #3b82f6;
    border-radius: 6px;
    text-decoration: none;
    font-size: 0.875rem;
    font-weight: 500;
    transition: background 0.15s, color 0.15s;
  }

  .back-btn:hover {
    background: #e2e8f0;
    color: #2563eb;
  }

  .admin-tabs {
    margin-bottom: 1rem;
  }

  .upload-selected {
    margin: -0.75rem 0 0.75rem;
    font-size: 0.8125rem;
    color: #4b5563;
    font-style: italic;
  }

  .upload-message {
    margin: -0.5rem 0 0.875rem;
    padding: 0.625rem 0.75rem;
    border-radius: 6px;
    font-size: 0.875rem;
    font-weight: 500;
  }

  .upload-error {
    background: #fef2f2;
    border: 1px solid #fecaca;
    color: #b91c1c;
  }

  .upload-success {
    background: #ecfdf5;
    border: 1px solid #bbf7d0;
    color: #166534;
  }

  .admin-content {
    background: white;
    border-radius: 8px;
    box-shadow: 0 1px 3px rgba(0,0,0,0.1);
    padding: 1.5rem;
  }

  @media (max-width: 900px) {
    .admin-header {
      flex-direction: column;
      align-items: flex-start;
    }

    .admin-header-actions {
      width: 100%;
      justify-content: flex-start;
      margin-left: 0;
    }
  }
</style>
