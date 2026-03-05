<!--
  @component KeyMetrics — Tone-colored metric card with detail drawer

  Displays a single accreditation metric (title, value, subtitle) with
  tone-based styling (good=green, warn=amber, bad=red, neutral=gray).
  Clicking the card opens a Drawer with a searchable/filterable detail table.

  -->
<script lang="ts">
	import { onMount } from 'svelte';
	import Drawer from './Drawer.svelte';
	import { swrFetch } from '$lib/Cache';


	type Tone = 'good' | 'warn' | 'bad' | 'neutral';
	type SummaryItem = { label: string; value: any };
	type Column = { key: string; label: string; render?: (row: any) => string };

	// Base display props (still supported)
	export let title = '';
	export let value: any = 0;
	export let subtitle = '';
	export let tone: Tone = 'neutral';
	export let summaryItems: SummaryItem[] = [];
	export let description = '';

	// Detail config (still supported)
	export let rows: any[] = [];
	export let columns: Column[] = [];
	export let emptyStateText = 'No items to show.';

	// Optional actions
	export let onOpen: null | (() => void) = null;
	export let onRowClick: null | ((row: any) => void) = null;

	// Optional filters
	export let filters: { search: boolean; status: boolean } = {
		search: true,
		status: true
	};

	/**
	 * NEW: cache-driven mode (lets the tile load data from localStorage cache + SWR refresh)
	 *
	 * Example usage:
	 *  <KeyMetrics
	 *    title="..."
	 *    cacheKey="overview:all"
	 *    ttlMs={10*60*1000}
	 *    fetcher={fetchAll}
	 *    compute={(data) => ({ value: ..., rows: ..., tone: ... })}
	 *    columns={[...]}
	 *  />
	 */
	export let cacheKey: string | null = null;
	export let ttlMs: number = 10 * 60 * 1000;
	export let fetcher: null | (() => Promise<any>) = null;

	// If you want rows to just be "data" (array), you can leave compute null.
	// If "data" is an object, use compute to decide value/rows/summary/etc.
	export let compute:
		| null
		| ((data: any) => {
				value?: any;
				subtitle?: string;
				tone?: Tone;
				summaryItems?: SummaryItem[];
				rows?: any[];
		  }) = null;

	// If true, revalidate when the user opens the drawer
	export let forceRefreshOnOpen = false;

	let open = false;
	let q = '';
	let status = 'all';

	let cachedData: any = null;
	let swrStatus: any = null;

	function toneClass(t: Tone) {
		if (t === 'good') return 'toneGood';
		if (t === 'warn') return 'toneWarn';
		if (t === 'bad') return 'toneBad';
		return 'toneNeutral';
	}

	function cellText(col: Column, row: any) {
		if (typeof col.render === 'function') return col.render(row);
		const v = row?.[col.key];
		return v === undefined || v === null ? '' : String(v);
	}

	function clickRow(row: any) {
		if (typeof onRowClick === 'function') onRowClick(row);
	}

	async function loadFromCache(forceRefresh = false) {
		if (!cacheKey || typeof fetcher !== 'function') return;

		await swrFetch<any>({
			key: cacheKey,
			ttlMs,
			fetcher,
			setData: (v) => (cachedData = v),
			setStatus: (v) => (swrStatus = typeof v === 'function' ? v(swrStatus) : v),
			forceRefresh
		});
	}

	onMount(() => {
		loadFromCache(false);
	});

	// If cacheKey changes, refetch
	$: if (cacheKey) {
		// don’t spam: only refetch if we haven't loaded yet for this key
		// (simple guard)
		if (cachedData === null) loadFromCache(false);
	}

	// Final “effective” values (computed from cachedData if provided)
	$: computed = compute ? compute(cachedData) : null;

	$: effectiveValue = computed?.value ?? value;
	$: effectiveSubtitle = computed?.subtitle ?? subtitle;
	$: effectiveTone = computed?.tone ?? tone;
	$: effectiveSummaryItems = computed?.summaryItems ?? summaryItems;

	// If compute returns rows, use that. Otherwise if cachedData is an array, use it.
	$: effectiveRows = computed?.rows ?? (Array.isArray(cachedData) ? cachedData : rows);

	$: filtered = (effectiveRows || []).filter((r: any) => {
		const matchesSearch = !q || JSON.stringify(r).toLowerCase().includes(q.trim().toLowerCase());

		const matchesStatus =
			status === 'all' || (r?.status && String(r.status).toLowerCase() === status);

		return matchesSearch && matchesStatus;
	});

	function openDrawer() {
		open = true;
		if (typeof onOpen === 'function') onOpen();

		if (forceRefreshOnOpen) {
			loadFromCache(true);
		}
	}

	function handleCardKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			openDrawer();
		}
	}
</script>

<div
	class="card {toneClass(effectiveTone)}"
	role="button"
	tabindex="0"
	onclick={openDrawer}
	onkeydown={handleCardKeydown}
	aria-label={'Open details for ' + title}
>
	<div class="topRow">
		<div class="title">{title}</div>
		{#if effectiveTone !== 'neutral'}
			<span class="pill">{effectiveTone}</span>
		{/if}
	</div>

	<div class="value">{effectiveValue}</div>

	{#if effectiveSubtitle}
		<div class="subtitle">{effectiveSubtitle}</div>
	{/if}

	{#if effectiveSummaryItems && effectiveSummaryItems.length}
		<div class="summary">
			{#each effectiveSummaryItems as item (item.label)}
				<div class="summaryItem">
					<span class="summaryLabel">{item.label}</span>
					<span class="summaryValue">{item.value}</span>
				</div>
			{/each}
		</div>
	{/if}

	<div class="hint">
		Click for details
		{#if swrStatus?.refreshing}
			<span style="margin-left:8px; font-size:11px; color:#777;">(refreshing)</span>
		{/if}
	</div>
</div>

{#snippet drawerFooter()}
	<div class="footerLeft">
		<span class="count">{filtered.length} item(s)</span>
	</div>
	<button class="btn" type="button" onclick={() => (open = false)}>Close</button>
{/snippet}

<Drawer bind:open {title} {description} width="560px" footer={drawerFooter}>
	<div class="controls">
		{#if filters.search}
			<input class="input" placeholder="Search…" bind:value={q} />
		{/if}

		{#if filters.status}
			<select class="select" bind:value={status}>
				<option value="all">All statuses</option>
				<option value="met">Met</option>
				<option value="not met">Not met</option>
				<option value="partial">Partial</option>
			</select>
		{/if}
	</div>

	{#if filtered.length === 0}
		<p class="py-8 text-center text-gray-400">{emptyStateText}</p>
	{:else}
		<div class="tableWrap">
			<table class="table">
				<thead>
					<tr>
						{#each columns as col (col.key)}
							<th>{col.label}</th>
						{/each}
					</tr>
				</thead>
				<tbody>
					{#each filtered as row, idx (row.id ?? row.standardId ?? idx)}
						<tr class="row" onclick={() => clickRow(row)}>
							{#each columns as col (col.key)}
								<td>{cellText(col, row)}</td>
							{/each}
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</Drawer>

<style>
	.card {
		border: 1px solid #ececec;
		border-radius: 18px;
		padding: 14px 14px 12px 14px;
		background: white;
		cursor: pointer;
		box-shadow: 0 6px 18px rgba(0, 0, 0, 0.06);
		transition:
			transform 120ms ease,
			box-shadow 120ms ease;
		outline: none;
	}
	.card:hover {
		transform: translateY(-1px);
		box-shadow: 0 10px 24px rgba(0, 0, 0, 0.09);
	}
	.card:focus {
		box-shadow:
			0 0 0 3px rgba(60, 120, 255, 0.25),
			0 10px 24px rgba(0, 0, 0, 0.09);
	}

	.topRow {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
	}
	.title {
		font-size: 13px;
		font-weight: 700;
		color: #333;
	}
	.pill {
		font-size: 11px;
		padding: 4px 8px;
		border-radius: 999px;
		border: 1px solid #e6e6e6;
		background: #fafafa;
		color: #444;
		text-transform: capitalize;
	}
	.value {
		font-size: 34px;
		font-weight: 800;
		margin-top: 8px;
		line-height: 1.1;
	}
	.subtitle {
		font-size: 12px;
		color: #666;
		margin-top: 4px;
	}
	.summary {
		margin-top: 10px;
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 8px;
	}
	.summaryItem {
		border: 1px solid #f0f0f0;
		border-radius: 14px;
		padding: 8px 10px;
		display: flex;
		justify-content: space-between;
		gap: 10px;
		background: #fcfcfc;
	}
	.summaryLabel {
		font-size: 12px;
		color: #666;
	}
	.summaryValue {
		font-size: 12px;
		font-weight: 800;
		color: #222;
	}
	.hint {
		margin-top: 10px;
		font-size: 12px;
		color: #666;
	}

	/* Tone-based styling: border, background tint, and pill colors */
	.toneGood {
		border-color: #86efac;
		background: linear-gradient(135deg, #f0fdf4 0%, #ffffff 100%);
	}
	.toneGood .pill {
		background: #dcfce7;
		border-color: #86efac;
		color: #166534;
	}
	.toneGood .value {
		color: #15803d;
	}

	.toneWarn {
		border-color: #fcd34d;
		background: linear-gradient(135deg, #fffbeb 0%, #ffffff 100%);
	}
	.toneWarn .pill {
		background: #fef3c7;
		border-color: #fcd34d;
		color: #92400e;
	}
	.toneWarn .value {
		color: #b45309;
	}

	.toneBad {
		border-color: #fca5a5;
		background: linear-gradient(135deg, #fef2f2 0%, #ffffff 100%);
	}
	.toneBad .pill {
		background: #fee2e2;
		border-color: #fca5a5;
		color: #991b1b;
	}
	.toneBad .value {
		color: #dc2626;
	}

	.toneNeutral {
		border-color: #e5e7eb;
		background: linear-gradient(135deg, #f9fafb 0%, #ffffff 100%);
	}
	.toneNeutral .pill {
		background: #f3f4f6;
		border-color: #d1d5db;
		color: #4b5563;
	}

	.controls {
		display: flex;
		gap: 10px;
		margin-bottom: 12px;
	}
	.input,
	.select {
		border: 1px solid #ddd;
		border-radius: 12px;
		padding: 10px 12px;
		font-size: 13px;
		width: 100%;
		background: white;
	}
	.select {
		max-width: 180px;
	}
	.empty {
		border: 1px dashed #ddd;
		border-radius: 14px;
		padding: 18px;
		color: #666;
		font-size: 13px;
	}
	.tableWrap {
		border: 1px solid #eee;
		border-radius: 14px;
		overflow: hidden;
	}
	.table {
		width: 100%;
		border-collapse: collapse;
		font-size: 13px;
	}
	th {
		text-align: left;
		padding: 10px 10px;
		border-bottom: 1px solid #eee;
		background: #fafafa;
		font-weight: 800;
	}
	td {
		padding: 10px 10px;
		border-bottom: 1px solid #f3f3f3;
		vertical-align: top;
	}
	.row {
		cursor: pointer;
	}
	.row:hover td {
		background: #fcfcff;
	}
	.footerLeft {
		margin-right: auto;
		display: flex;
		align-items: center;
	}
	.count {
		font-size: 12px;
		color: #666;
	}
	.btn {
		border: 1px solid #ddd;
		background: #fafafa;
		border-radius: 12px;
		padding: 10px 12px;
		cursor: pointer;
		font-weight: 700;
	}
</style>
