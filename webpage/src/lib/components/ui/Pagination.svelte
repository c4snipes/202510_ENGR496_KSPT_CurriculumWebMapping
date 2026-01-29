<!--
 * Pagination Component
 *
 * Reusable pagination controls for admin tables.
 * Supports page navigation, items per page selection, and displays item range.
 -->

<script lang="ts">
	interface Props {
		totalItems: number;
		currentPage: number;
		itemsPerPage: number;
		onPageChange: (page: number) => void;
		onItemsPerPageChange?: (itemsPerPage: number) => void;
		pageSizeOptions?: number[];
		showPageSizeSelector?: boolean;
	}

	let {
		totalItems,
		currentPage,
		itemsPerPage,
		onPageChange,
		onItemsPerPageChange,
		pageSizeOptions = [10, 25, 50, 100],
		showPageSizeSelector = true
	}: Props = $props();

	const totalPages = $derived(Math.ceil(totalItems / itemsPerPage));
	const startItem = $derived((currentPage - 1) * itemsPerPage + 1);
	const endItem = $derived(Math.min(currentPage * itemsPerPage, totalItems));

	// Generate page numbers to display
	const pageNumbers = $derived.by(() => {
		const pages: (number | '...')[] = [];
		const maxVisible = 5;

		if (totalPages <= maxVisible + 2) {
			// Show all pages if there aren't many
			for (let i = 1; i <= totalPages; i++) {
				pages.push(i);
			}
		} else {
			// Always show first page
			pages.push(1);

			if (currentPage > 3) {
				pages.push('...');
			}

			// Show pages around current page
			const start = Math.max(2, currentPage - 1);
			const end = Math.min(totalPages - 1, currentPage + 1);

			for (let i = start; i <= end; i++) {
				pages.push(i);
			}

			if (currentPage < totalPages - 2) {
				pages.push('...');
			}

			// Always show last page
			if (totalPages > 1) {
				pages.push(totalPages);
			}
		}

		return pages;
	});

	function goToPage(page: number) {
		if (page >= 1 && page <= totalPages && page !== currentPage) {
			onPageChange(page);
		}
	}

	function handleItemsPerPageChange(event: Event) {
		const select = event.target as HTMLSelectElement;
		const newSize = parseInt(select.value, 10);
		if (onItemsPerPageChange) {
			onItemsPerPageChange(newSize);
		}
	}
</script>

{#if totalItems > 0}
	<div class="pagination">
		<div class="pagination-info">
			{#if showPageSizeSelector && onItemsPerPageChange}
				<div class="page-size-selector">
					<label for="page-size">Show</label>
					<select id="page-size" value={itemsPerPage} onchange={handleItemsPerPageChange}>
						{#each pageSizeOptions as size}
							<option value={size}>{size}</option>
						{/each}
					</select>
					<span>per page</span>
				</div>
			{/if}
			<span class="item-range">
				Showing <strong>{startItem}</strong> - <strong>{endItem}</strong> of
				<strong>{totalItems}</strong>
			</span>
		</div>

		{#if totalPages > 1}
			<div class="pagination-controls">
				<button
					class="page-btn nav-btn"
					onclick={() => goToPage(1)}
					disabled={currentPage === 1}
					title="First page"
				>
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M11 19l-7-7 7-7m8 14l-7-7 7-7"
						/>
					</svg>
				</button>

				<button
					class="page-btn nav-btn"
					onclick={() => goToPage(currentPage - 1)}
					disabled={currentPage === 1}
					title="Previous page"
				>
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M15 19l-7-7 7-7"
						/>
					</svg>
				</button>

				<div class="page-numbers">
					{#each pageNumbers as pageNum}
						{#if pageNum === '...'}
							<span class="ellipsis">...</span>
						{:else}
							<button
								class="page-btn"
								class:active={pageNum === currentPage}
								onclick={() => goToPage(pageNum)}
							>
								{pageNum}
							</button>
						{/if}
					{/each}
				</div>

				<button
					class="page-btn nav-btn"
					onclick={() => goToPage(currentPage + 1)}
					disabled={currentPage === totalPages}
					title="Next page"
				>
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M9 5l7 7-7 7"
						/>
					</svg>
				</button>

				<button
					class="page-btn nav-btn"
					onclick={() => goToPage(totalPages)}
					disabled={currentPage === totalPages}
					title="Last page"
				>
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M13 5l7 7-7 7M5 5l7 7-7 7"
						/>
					</svg>
				</button>
			</div>
		{/if}
	</div>
{/if}

<style>
	.pagination {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 1rem;
		padding: 1rem 0;
		border-top: 1px solid #e5e7eb;
		margin-top: 1rem;
	}

	.pagination-info {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 1rem;
		font-size: 0.875rem;
		color: #6b7280;
	}

	.page-size-selector {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	.page-size-selector label {
		color: #6b7280;
	}

	.page-size-selector select {
		padding: 0.25rem 0.5rem;
		border: 1px solid #d1d5db;
		border-radius: 0.25rem;
		font-size: 0.875rem;
		background: white;
		cursor: pointer;
	}

	.page-size-selector select:focus {
		outline: none;
		border-color: #3b82f6;
		box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.1);
	}

	.item-range strong {
		color: #111827;
	}

	.pagination-controls {
		display: flex;
		align-items: center;
		gap: 0.25rem;
	}

	.page-numbers {
		display: flex;
		align-items: center;
		gap: 0.25rem;
	}

	.page-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		min-width: 2rem;
		height: 2rem;
		padding: 0 0.5rem;
		border: 1px solid #d1d5db;
		border-radius: 0.25rem;
		background: white;
		font-size: 0.875rem;
		font-weight: 500;
		color: #374151;
		cursor: pointer;
		transition: all 0.15s;
	}

	.page-btn:hover:not(:disabled):not(.active) {
		background: #f3f4f6;
		border-color: #9ca3af;
	}

	.page-btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.page-btn.active {
		background: #3b82f6;
		border-color: #3b82f6;
		color: white;
	}

	.page-btn.nav-btn {
		padding: 0;
		width: 2rem;
	}

	.page-btn svg {
		width: 1rem;
		height: 1rem;
	}

	.ellipsis {
		padding: 0 0.5rem;
		color: #6b7280;
	}

	@media (max-width: 640px) {
		.pagination {
			flex-direction: column;
			align-items: flex-start;
		}

		.pagination-info {
			flex-direction: column;
			align-items: flex-start;
			width: 100%;
		}

		.pagination-controls {
			width: 100%;
			justify-content: center;
		}
	}
</style>
