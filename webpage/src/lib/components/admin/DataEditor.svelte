<!--
 * Data Editor Component
 *
 * Admin tool for managing application data (courses, objectives, standards).
 * Provides CRUD operations with proper error handling and caching.
 * Courses display with expandable objectives underneath each course.
 -->

<script lang="ts">
	import { onMount } from 'svelte';
	import { authStore } from '$lib/stores/auth';
	import { fetchFromAPI } from '$lib/api';
	import { logger } from '$lib/utils/logger';
	import Pagination from '$lib/components/ui/Pagination.svelte';

	const API_BASE = 'https://us-central1-engr49x-kspt.cloudfunctions.net/api';

	type DataType = 'curriculum' | 'standards';

	let activeDataType: DataType = $state('curriculum');
	let courses: any[] = $state([]);
	let objectives: any[] = $state([]);
	let standards: any[] = $state([]);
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

	// Paginated data
	const paginatedCourses = $derived(
		courses.slice((coursesPage - 1) * coursesPerPage, coursesPage * coursesPerPage)
	);
	const paginatedStandards = $derived(
		standards.slice((standardsPage - 1) * standardsPerPage, standardsPage * standardsPerPage)
	);

	// Modal state
	let showModal = $state(false);
	let modalMode: 'create' | 'edit' = $state('create');
	let modalType: 'course' | 'objective' | 'standard' = $state('course');
	let editingItem: any = $state(null);
	let saving = $state(false);

	// Form fields
	let formData = $state<Record<string, any>>({});

	// Delete confirmation
	let showDeleteConfirm = $state(false);
	let itemToDelete: any = $state(null);
	let deleteType: 'course' | 'objective' | 'standard' = $state('course');
	let deleting = $state(false);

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
		if ($authStore.role !== 'admin' && $authStore.user) {
			error = '⚠️ Your admin permissions were revoked. You can no longer edit data.';
			logger.warn('User lost admin role during active session');
		}
	});

	// Load data when component mounts or data type changes
	$effect(() => {
		loadData(activeDataType);
	});

	async function loadData(type: DataType, retryCount = 0) {
		loading = true;
		error = null;
		successMessage = null;
		dataStaleWarning = false;

		if ($authStore.role !== 'admin') {
			error = 'Access denied: Admin role required.';
			loading = false;
			return;
		}

		if (!$authStore.token) {
			error = 'Authentication token expired. Please refresh the page.';
			loading = false;
			return;
		}

		try {
			if (type === 'curriculum') {
				const [coursesResult, objectivesResult] = await Promise.all([
					fetchFromAPI('/courses'),
					fetchFromAPI('/objectives')
				]);
				courses = Array.isArray(coursesResult) ? coursesResult : [];
				objectives = Array.isArray(objectivesResult) ? objectivesResult : [];
				lastLoadTimestamp = Date.now();
				logger.info(`Loaded ${courses.length} courses and ${objectives.length} objectives`);
			} else {
				const result = await fetchFromAPI('/capte_standards_v2_copy');
				standards = Array.isArray(result) ? result : [];
				lastLoadTimestamp = Date.now();
				logger.info(`Loaded ${standards.length} standards`);
			}
		} catch (err: any) {
			if (err.message?.includes('network') || err.message?.includes('fetch')) {
				if (retryCount < 2) {
					logger.warn(`Network error, retrying... (attempt ${retryCount + 1}/2)`);
					await new Promise((resolve) => setTimeout(resolve, 1000 * (retryCount + 1)));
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

	// Get objectives for a course (using objectives_expanded from API)
	function getCourseObjectives(course: any): any[] {
		return course.objectives_expanded || [];
	}

	// =====================================================
	// CRUD OPERATIONS
	// =====================================================

	function openCreateModal(type: 'course' | 'objective' | 'standard') {
		modalMode = 'create';
		modalType = type;
		editingItem = null;
		formData = getEmptyFormData(type);
		showModal = true;
	}

	function openCreateModalForCourse(course: any) {
		modalMode = 'create';
		modalType = 'objective';
		editingItem = null;
		formData = {
			...getEmptyFormData('objective'),
			course_id: course.id,
			course_code: course.code
		};
		logger.info('Opening create modal for course:', { courseId: course.id, courseCode: course.code, formData });
		showModal = true;
	}

	function openEditModal(item: any, type: 'course' | 'objective' | 'standard') {
		modalMode = 'edit';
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

	function getEmptyFormData(type: 'course' | 'objective' | 'standard'): Record<string, any> {
		switch (type) {
			case 'course':
				return { code: '', name: '', semester: '', year: '' };
			case 'objective':
				return { objective_number: '', objective_text: '' };
			case 'standard':
				return { objective_code: '', objective_text: '', year: '' };
			default:
				return {};
		}
	}

	function getEndpoint(type: 'course' | 'objective' | 'standard'): string {
		switch (type) {
			case 'course':
				return '/courses';
			case 'objective':
				return '/objectives';
			case 'standard':
				return '/capte_standards_v2_copy';
		}
	}

	async function handleSave() {
		saving = true;
		error = null;

		try {
			const token = $authStore.token;
			if (!token) throw new Error('Not authenticated');

			const endpoint = getEndpoint(modalType);
			const url =
				modalMode === 'create'
					? `${API_BASE}${endpoint}`
					: `${API_BASE}${endpoint}/${editingItem.id}`;

			logger.info(`Saving ${modalType}:`, { url, method: modalMode === 'create' ? 'POST' : 'PUT', data: formData });

			const response = await fetch(url, {
				method: modalMode === 'create' ? 'POST' : 'PUT',
				headers: {
					Authorization: `Bearer ${token}`,
					'Content-Type': 'application/json'
				},
				body: JSON.stringify(formData)
			});

			if (!response.ok) {
				const errorData = await response.json();
				const errorMsg = errorData.message || errorData.error || `Failed to ${modalMode} ${modalType}`;
				throw new Error(errorMsg);
			}

			const result = await response.json();
			logger.info(`${modalType} ${modalMode}d successfully:`, result);

			successMessage = `${modalType.charAt(0).toUpperCase() + modalType.slice(1)} ${modalMode === 'create' ? 'created' : 'updated'} successfully!`;

			// Store course_id before closing modal
			const courseIdToExpand = formData.course_id;

			closeModal();

			// Reload data to show the new/updated item
			logger.info('Reloading data after successful save...');
			await loadData(activeDataType);

			// If we created an objective, re-expand the course to show it
			if (modalType === 'objective' && modalMode === 'create' && courseIdToExpand) {
				logger.info('Re-expanding course:', courseIdToExpand);
				const newExpandedCourses = new Set(expandedCourses);
				newExpandedCourses.add(courseIdToExpand);
				expandedCourses = newExpandedCourses;
			}

			logger.info('Save complete and data reloaded.');
		} catch (err: any) {
			error = err.message;
			logger.error(`Error ${modalMode}ing ${modalType}:`, err);
			// Show error in modal instead of closing
			alert(`Error: ${err.message}`);
		} finally {
			saving = false;
		}
	}

	function confirmDelete(item: any, type: 'course' | 'objective' | 'standard') {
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
			if (!token) throw new Error('Not authenticated');

			const endpoint = getEndpoint(deleteType);
			const response = await fetch(`${API_BASE}${endpoint}/${itemToDelete.id}`, {
				method: 'DELETE',
				headers: {
					Authorization: `Bearer ${token}`
				}
			});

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
		if (!confirm('Clear cache and refresh all data?')) return;

		loading = true;
		error = null;

		try {
			const token = $authStore.token;
			if (!token) throw new Error('Not authenticated');

			const response = await fetch(`${API_BASE}/cache/clear`, {
				method: 'POST',
				headers: {
					Authorization: `Bearer ${token}`,
					'Content-Type': 'application/json'
				}
			});

			if (!response.ok) throw new Error('Cache clear failed');

			successMessage = 'Cache cleared successfully.';
			await loadData(activeDataType);
		} catch (err: any) {
			error = `Failed to clear cache: ${err.message}`;
		} finally {
			loading = false;
		}
	}

	function formatDate(timestamp: any): string {
		if (!timestamp) return 'N/A';
		if (timestamp._seconds) {
			return new Date(timestamp._seconds * 1000).toLocaleDateString();
		}
		if (typeof timestamp === 'number') {
			return new Date(timestamp).toLocaleDateString();
		}
		return String(timestamp);
	}

	function getModalTitle(): string {
		const action = modalMode === 'create' ? 'Add New' : 'Edit';
		const type = modalType.charAt(0).toUpperCase() + modalType.slice(1);
		return `${action} ${type}`;
	}
</script>

<div class="data-editor">
	<div class="editor-header">
		<h2>Data Editor</h2>
		<p class="subtitle">View and manage application data</p>
	</div>

	<!-- Data Type Selection -->
	<div class="data-type-tabs">
		<button
			class="tab"
			class:active={activeDataType === 'curriculum'}
			onclick={() => (activeDataType = 'curriculum')}
		>
			Courses & Objectives
		</button>
		<button
			class="tab"
			class:active={activeDataType === 'standards'}
			onclick={() => (activeDataType = 'standards')}
		>
			CAPTE Standards
		</button>
	</div>

	<!-- Actions Bar -->
	<div class="actions-bar">
		<div class="left-actions">
			<button class="refresh-btn" onclick={() => loadData(activeDataType)} disabled={loading}>
				{loading ? 'Loading...' : 'Refresh Data'}
			</button>
			<button class="cache-btn" onclick={clearCache} disabled={loading}>Clear Cache</button>
		</div>
		<div class="right-actions">
			{#if activeDataType === 'curriculum'}
				<button class="add-btn" onclick={() => openCreateModal('course')}>+ Add Course</button>
			{:else}
				<button class="add-btn" onclick={() => openCreateModal('standard')}>+ Add Standard</button>
			{/if}
		</div>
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
			<button class="refresh-inline-btn" onclick={() => loadData(activeDataType)}>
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
		{:else if activeDataType === 'curriculum'}
			<!-- Courses with Expandable Objectives -->
			<div class="section">
				<h3 class="section-title">Courses ({courses.length})</h3>
				<p class="section-hint">Click on a course row to expand and view its objectives</p>
				{#if courses.length === 0}
					<div class="empty-state">
						<p>No courses found</p>
						<button class="add-btn small" onclick={() => openCreateModal('course')}
							>Add First Course</button
						>
					</div>
				{:else}
					<div class="data-table-wrapper">
						<table class="data-table">
							<thead>
								<tr>
									<th class="expand-col"></th>
									<th>Code</th>
									<th>Name</th>
									<th>Semester</th>
									<th>Year</th>
									<th>Objectives</th>
									<th class="actions-col">Actions</th>
								</tr>
							</thead>
							<tbody>
								{#each paginatedCourses as course}
									{@const courseObjectives = getCourseObjectives(course)}
									{@const isExpanded = expandedCourses.has(course.id)}
									<tr
										class="course-row"
										class:expanded={isExpanded}
										onclick={() => toggleCourse(course.id)}
									>
										<td class="expand-cell">
											<span class="expand-icon" class:rotated={isExpanded}>▶</span>
										</td>
										<td class="code-cell">{course.code || '—'}</td>
										<td>{course.name || '—'}</td>
										<td>{course.semester || '—'}</td>
										<td>{course.year || '—'}</td>
										<td>{courseObjectives.length}</td>
										<td class="actions-cell" onclick={(e) => e.stopPropagation()}>
											<button
												class="action-btn edit"
												onclick={() => openEditModal(course, 'course')}>Edit</button
											>
											<button
												class="action-btn delete"
												onclick={() => confirmDelete(course, 'course')}>Delete</button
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
														<p class="no-objectives">No objectives linked to this course</p>
													{:else}
														<table class="objectives-table">
															<thead>
																<tr>
																	<th>#</th>
																	<th>Objective Text</th>
																	<th class="actions-col">Actions</th>
																</tr>
															</thead>
															<tbody>
																{#each courseObjectives as objective, index}
																	<tr>
																		<td class="obj-number"
																			>{objective.objective_number || index + 1}</td
																		>
																		<td class="obj-text">{objective.objective_text || '—'}</td>
																		<td class="actions-cell">
																			<button
																				class="action-btn edit small"
																				onclick={() => openEditModal(objective, 'objective')}
																				>Edit</button
																			>
																			<button
																				class="action-btn delete small"
																				onclick={() => confirmDelete(objective, 'objective')}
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
						totalItems={courses.length}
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
		{:else}
			<!-- Standards Tab -->
			<div class="section">
				<h3 class="section-title">CAPTE Standards ({standards.length})</h3>
				{#if standards.length === 0}
					<div class="empty-state">
						<p>No standards found</p>
						<button class="add-btn small" onclick={() => openCreateModal('standard')}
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
									<th class="actions-col">Actions</th>
								</tr>
							</thead>
							<tbody>
								{#each paginatedStandards as standard}
									<tr>
										<td class="code-cell">{standard.objective_code || '—'}</td>
										<td class="description-cell">{standard.objective_text || '—'}</td>
										<td class="actions-cell">
											<button
												class="action-btn edit"
												onclick={() => openEditModal(standard, 'standard')}>Edit</button
											>
											<button
												class="action-btn delete"
												onclick={() => confirmDelete(standard, 'standard')}>Delete</button
											>
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
					<Pagination
						totalItems={standards.length}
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
		<div class="modal" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
			<div class="modal-header">
				<h3>{getModalTitle()}</h3>
				<button class="close-btn" onclick={closeModal}>×</button>
			</div>
			<div class="modal-body">
				{#if modalType === 'course'}
					<div class="form-group">
						<label for="code">Course Code *</label>
						<input
							type="text"
							id="code"
							bind:value={formData.code}
							placeholder="e.g., PT 601"
							required
						/>
					</div>
					<div class="form-group">
						<label for="name">Course Name *</label>
						<input
							type="text"
							id="name"
							bind:value={formData.name}
							placeholder="e.g., Surface Anatomy"
							required
						/>
					</div>
					<div class="form-row">
						<div class="form-group">
							<label for="semester">Semester</label>
							<select id="semester" bind:value={formData.semester}>
								<option value="">Select...</option>
								<option value="Semester I">Semester I</option>
								<option value="Semester II">Semester II</option>
								<option value="Summer">Summer</option>
							</select>
						</div>
						<div class="form-group">
							<label for="year">Year</label>
							<select id="year" bind:value={formData.year}>
								<option value="">Select...</option>
								<option value="1">1</option>
								<option value="2">2</option>
								<option value="3">3</option>
							</select>
						</div>
					</div>
				{:else if modalType === 'objective'}
					{#if modalMode === 'create' && formData.course_code}
						<div class="form-info">
							<p><strong>Course:</strong> {formData.course_code}</p>
						</div>
					{:else if modalMode === 'create'}
						<div class="form-group">
							<label for="course_id">Course *</label>
							<select
								id="course_id"
								bind:value={formData.course_id}
								required
								onchange={() => {
									const course = courses.find(c => c.id === formData.course_id);
									if (course) formData.course_code = course.code;
								}}
							>
								<option value="">Select a course...</option>
								{#each courses as course}
									<option value={course.id}>{course.code} - {course.name}</option>
								{/each}
							</select>
						</div>
					{/if}
					<div class="form-group">
						<label for="objective_number">Objective Number</label>
						<input
							type="text"
							id="objective_number"
							bind:value={formData.objective_number}
							placeholder="e.g., 1, 2, 3..."
						/>
					</div>
					<div class="form-group">
						<label for="objective_text">Objective Text *</label>
						<textarea
							id="objective_text"
							bind:value={formData.objective_text}
							placeholder="Enter objective text..."
							rows="4"
							required
						></textarea>
					</div>
				{:else if modalType === 'standard'}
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
						<label for="standard_year">Year</label>
						<input
							type="text"
							id="standard_year"
							bind:value={formData.year}
							placeholder="e.g., 2024"
						/>
					</div>
				{/if}
			</div>
			<div class="modal-footer">
				<button class="btn-cancel" onclick={closeModal} disabled={saving}>Cancel</button>
				<button class="btn-save" onclick={handleSave} disabled={saving}>
					{saving ? 'Saving...' : modalMode === 'create' ? 'Create' : 'Save Changes'}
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
		<div class="modal delete-modal" onclick={(e) => e.stopPropagation()} role="alertdialog" aria-modal="true">
			<div class="modal-header">
				<h3>Confirm Delete</h3>
				<button class="close-btn" onclick={cancelDelete}>×</button>
			</div>
			<div class="modal-body">
				<p class="delete-warning">
					Are you sure you want to delete this {deleteType}?
				</p>
				{#if deleteType === 'course' && itemToDelete}
					<p class="delete-item">
						<strong>{itemToDelete.code}</strong> - {itemToDelete.name}
					</p>
				{:else if deleteType === 'objective' && itemToDelete}
					<p class="delete-item">
						{itemToDelete.objective_text?.substring(0, 100)}...
					</p>
				{:else if deleteType === 'standard' && itemToDelete}
					<p class="delete-item">
						<strong>{itemToDelete.objective_code}</strong>
					</p>
				{/if}
				<p class="delete-note">This action cannot be undone.</p>
			</div>
			<div class="modal-footer">
				<button class="btn-cancel" onclick={cancelDelete} disabled={deleting}>Cancel</button>
				<button class="btn-delete" onclick={handleDelete} disabled={deleting}>
					{deleting ? 'Deleting...' : 'Delete'}
				</button>
			</div>
		</div>
	</div>
{/if}

<style>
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

	.subtitle {
		color: #6b7280;
		font-size: 0.875rem;
	}

	.data-type-tabs {
		display: flex;
		gap: 0.5rem;
		padding: 0 1.5rem;
		border-bottom: 1px solid #e5e7eb;
	}

	.tab {
		padding: 0.75rem 1rem;
		background: transparent;
		border: none;
		border-bottom: 2px solid transparent;
		cursor: pointer;
		font-weight: 500;
		color: #6b7280;
		transition: all 0.2s;
		font-size: 0.875rem;
	}

	.tab:hover {
		color: #374151;
	}

	.tab.active {
		color: #3b82f6;
		border-bottom-color: #3b82f6;
	}

	.actions-bar {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.75rem;
		padding: 1rem 1.5rem;
		background: #f9fafb;
		border-bottom: 1px solid #e5e7eb;
		flex-wrap: wrap;
	}

	.left-actions,
	.right-actions {
		display: flex;
		gap: 0.5rem;
	}

	.refresh-btn,
	.cache-btn,
	.add-btn {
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

	.refresh-btn:hover:not(:disabled),
	.cache-btn:hover:not(:disabled) {
		background: #f3f4f6;
		border-color: #9ca3af;
	}

	.refresh-btn:disabled,
	.cache-btn:disabled,
	.add-btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.cache-btn {
		background: #ef4444;
		color: white;
		border-color: #ef4444;
	}

	.cache-btn:hover:not(:disabled) {
		background: #dc2626;
		border-color: #dc2626;
	}

	.add-btn {
		background: #10b981;
		color: white;
		border-color: #10b981;
	}

	.add-btn:hover:not(:disabled) {
		background: #059669;
		border-color: #059669;
	}

	.add-btn.secondary {
		background: #6366f1;
		border-color: #6366f1;
	}

	.add-btn.secondary:hover:not(:disabled) {
		background: #4f46e5;
		border-color: #4f46e5;
	}

	.add-btn.small {
		padding: 0.375rem 0.75rem;
		font-size: 0.8125rem;
	}

	.message {
		padding: 0.75rem 1.5rem;
		font-size: 0.875rem;
		font-weight: 500;
	}

	.message.error {
		background: #fef2f2;
		color: #991b1b;
		border-bottom: 1px solid #fecaca;
	}

	.message.success {
		background: #f0fdf4;
		color: #166534;
		border-bottom: 1px solid #bbf7d0;
	}

	.message.warning {
		background: #fffbeb;
		color: #92400e;
		border-bottom: 1px solid #fde68a;
		display: flex;
		align-items: center;
		justify-content: space-between;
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

	.data-container {
		min-height: 300px;
	}

	.section {
		padding: 1.5rem 0;
	}

	.section:not(:last-child) {
		border-bottom: 2px solid #e5e7eb;
	}

	.section-title {
		font-size: 1.125rem;
		font-weight: 600;
		color: #111827;
		padding: 0 1.5rem;
		margin-bottom: 0.25rem;
	}

	.section-hint {
		font-size: 0.8125rem;
		color: #6b7280;
		padding: 0 1.5rem;
		margin-bottom: 1rem;
	}

	.loading-state,
	.empty-state {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		padding: 3rem 1.5rem;
		color: #6b7280;
	}

	.empty-state p {
		margin-bottom: 1rem;
	}

	.spinner {
		width: 2rem;
		height: 2rem;
		border: 3px solid #e5e7eb;
		border-top-color: #3b82f6;
		border-radius: 50%;
		animation: spin 0.8s linear infinite;
		margin-bottom: 1rem;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	.data-table-wrapper {
		overflow-x: auto;
		max-height: 600px;
		overflow-y: auto;
	}

	.data-table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.875rem;
	}

	.data-table thead {
		background: #f9fafb;
		position: sticky;
		top: 0;
		z-index: 10;
	}

	.data-table th {
		text-align: left;
		padding: 0.75rem 1rem;
		font-weight: 600;
		color: #374151;
		border-bottom: 1px solid #e5e7eb;
	}

	.data-table td {
		padding: 0.75rem 1rem;
		border-bottom: 1px solid #f3f4f6;
		color: #1f2937;
	}

	.data-table tbody tr:hover:not(.objectives-row) {
		background: #f9fafb;
	}

	.expand-col {
		width: 40px;
	}

	.expand-cell {
		text-align: center;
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

	.objectives-table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.8125rem;
		background: white;
		border-radius: 0.375rem;
		overflow: hidden;
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.05);
	}

	.objectives-table th {
		text-align: left;
		padding: 0.5rem 0.75rem;
		font-weight: 600;
		color: #374151;
		background: #f9fafb;
		border-bottom: 1px solid #e5e7eb;
	}

	.objectives-table td {
		padding: 0.5rem 0.75rem;
		border-bottom: 1px solid #f3f4f6;
		color: #1f2937;
	}

	.objectives-table tbody tr:hover {
		background: #fafafa;
	}

	.obj-number {
		width: 60px;
		font-weight: 600;
		color: #6366f1;
	}

	.obj-text {
		line-height: 1.5;
	}

	.code-cell {
		font-family: monospace;
		font-weight: 600;
		color: #3b82f6;
	}

	.description-cell {
		max-width: 500px;
		line-height: 1.5;
	}

	.text-cell {
		max-width: 300px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.actions-col {
		width: 140px;
		text-align: right;
	}

	.actions-cell {
		text-align: right;
		white-space: nowrap;
	}

	.action-btn {
		padding: 0.25rem 0.5rem;
		border-radius: 0.25rem;
		font-size: 0.75rem;
		font-weight: 500;
		cursor: pointer;
		border: none;
		margin-left: 0.25rem;
	}

	.action-btn.small {
		padding: 0.2rem 0.4rem;
		font-size: 0.7rem;
	}

	.action-btn.edit {
		background: #dbeafe;
		color: #1d4ed8;
	}

	.action-btn.edit:hover {
		background: #bfdbfe;
	}

	.action-btn.delete {
		background: #fee2e2;
		color: #dc2626;
	}

	.action-btn.delete:hover {
		background: #fecaca;
	}

	/* Modal Styles */
	.modal-overlay {
		position: fixed;
		inset: 0;
		background: rgba(0, 0, 0, 0.5);
		display: flex;
		align-items: center;
		justify-content: center;
		z-index: 1000;
		padding: 1rem;
	}

	.modal {
		background: white;
		border-radius: 0.5rem;
		box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.1);
		width: 100%;
		max-width: 500px;
		max-height: 90vh;
		overflow: hidden;
		display: flex;
		flex-direction: column;
	}

	.modal.delete-modal {
		max-width: 400px;
	}

	.modal-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 1rem 1.5rem;
		border-bottom: 1px solid #e5e7eb;
	}

	.modal-header h3 {
		font-size: 1.125rem;
		font-weight: 600;
		color: #111827;
	}

	.close-btn {
		background: none;
		border: none;
		font-size: 1.5rem;
		color: #6b7280;
		cursor: pointer;
		line-height: 1;
		padding: 0;
	}

	.close-btn:hover {
		color: #111827;
	}

	.modal-body {
		padding: 1.5rem;
		overflow-y: auto;
	}

	.form-group {
		margin-bottom: 1rem;
	}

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

	.form-group label {
		display: block;
		font-size: 0.875rem;
		font-weight: 500;
		color: #374151;
		margin-bottom: 0.375rem;
	}

	.form-group input,
	.form-group select,
	.form-group textarea {
		width: 100%;
		padding: 0.5rem 0.75rem;
		border: 1px solid #d1d5db;
		border-radius: 0.375rem;
		font-size: 0.875rem;
		transition: border-color 0.2s;
	}

	.form-group input:focus,
	.form-group select:focus,
	.form-group textarea:focus {
		outline: none;
		border-color: #3b82f6;
		box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.1);
	}

	.form-group textarea {
		resize: vertical;
		min-height: 80px;
	}

	.form-row {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 1rem;
	}

	.modal-footer {
		display: flex;
		justify-content: flex-end;
		gap: 0.75rem;
		padding: 1rem 1.5rem;
		border-top: 1px solid #e5e7eb;
		background: #f9fafb;
	}

	.btn-cancel,
	.btn-save,
	.btn-delete {
		padding: 0.5rem 1rem;
		border-radius: 0.375rem;
		font-weight: 500;
		font-size: 0.875rem;
		cursor: pointer;
		transition: all 0.2s;
	}

	.btn-cancel {
		background: white;
		border: 1px solid #d1d5db;
		color: #374151;
	}

	.btn-cancel:hover:not(:disabled) {
		background: #f3f4f6;
	}

	.btn-save {
		background: #3b82f6;
		border: 1px solid #3b82f6;
		color: white;
	}

	.btn-save:hover:not(:disabled) {
		background: #2563eb;
	}

	.btn-delete {
		background: #dc2626;
		border: 1px solid #dc2626;
		color: white;
	}

	.btn-delete:hover:not(:disabled) {
		background: #b91c1c;
	}

	.btn-cancel:disabled,
	.btn-save:disabled,
	.btn-delete:disabled {
		opacity: 0.5;
		cursor: not-allowed;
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

	@media (max-width: 640px) {
		.actions-bar {
			flex-direction: column;
			align-items: stretch;
		}

		.left-actions,
		.right-actions {
			justify-content: center;
		}

		.form-row {
			grid-template-columns: 1fr;
		}

		.objectives-container {
			padding: 0.75rem;
			margin-left: 0;
		}
	}
</style>
