<script lang="ts">
  import { untrack } from 'svelte';
  import {
    DEFAULT_THRESHOLDS,
    loadCustomThresholds,
    saveCustomThresholds,
    resetCustomThresholds,
    type Thresholds
  } from '$lib/utils/metricsEngine';

  // let courseHigh = $state(DEFAULT_THRESHOLDS.COURSE_HIGH_PERCENT);
  // let courseLow = $state(DEFAULT_THRESHOLDS.COURSE_LOW_PERCENT);
  // let standardHigh = $state(DEFAULT_THRESHOLDS.STANDARD_HIGH_PERCENT);
  // let standardLow = $state(DEFAULT_THRESHOLDS.STANDARD_LOW_PERCENT);
  // let saved = $state(false);
  let courseHigh = $state<number>(DEFAULT_THRESHOLDS.COURSE_HIGH_PERCENT);
  let courseLow = $state<number>(DEFAULT_THRESHOLDS.COURSE_LOW_PERCENT);
  let standardHigh = $state<number>(DEFAULT_THRESHOLDS.STANDARD_HIGH_PERCENT);
  let standardLow = $state<number>(DEFAULT_THRESHOLDS.STANDARD_LOW_PERCENT);
  let saved = $state(false);

  // Load saved thresholds on mount (untrack prevents re-triggering from $state writes)
  $effect(() => {
    void untrack(() => {
      const custom = loadCustomThresholds();
      if (custom) {
        courseHigh = custom.courseHighPercent ?? DEFAULT_THRESHOLDS.COURSE_HIGH_PERCENT;
        courseLow = custom.courseLowPercent ?? DEFAULT_THRESHOLDS.COURSE_LOW_PERCENT;
        standardHigh = custom.standardHighPercent ?? DEFAULT_THRESHOLDS.STANDARD_HIGH_PERCENT;
        standardLow = custom.standardLowPercent ?? DEFAULT_THRESHOLDS.STANDARD_LOW_PERCENT;
      }
    });
  });

  function handleSave() {
    saveCustomThresholds({
      courseHighPercent: courseHigh,
      courseLowPercent: courseLow,
      standardHighPercent: standardHigh,
      standardLowPercent: standardLow
    });
    saved = true;
    setTimeout(() => saved = false, 2000);
  }

  function handleReset() {
    resetCustomThresholds();
    courseHigh = DEFAULT_THRESHOLDS.COURSE_HIGH_PERCENT;
    courseLow = DEFAULT_THRESHOLDS.COURSE_LOW_PERCENT;
    standardHigh = DEFAULT_THRESHOLDS.STANDARD_HIGH_PERCENT;
    standardLow = DEFAULT_THRESHOLDS.STANDARD_LOW_PERCENT;
    saved = true;
    setTimeout(() => saved = false, 2000);
  }
</script>

<div class="threshold-settings">
  <div class="settings-header">
    <h2>Alert Thresholds</h2>
    <p class="description">
      Configure the percentage thresholds used to flag courses and standards in alerts and metrics.
      Changes are saved to your browser and apply across the dashboard.
    </p>
  </div>

  <div class="settings-grid">
    <fieldset class="setting-group">
      <legend>Course Thresholds</legend>

      <label class="setting-row">
        <span class="setting-label">
          Over-linked (high %)
          <span class="setting-hint">Courses linked to more than this % of standards are flagged</span>
        </span>
        <div class="input-group">
          <input type="number" bind:value={courseHigh} min={0} max={100} step={1} />
          <span class="unit">%</span>
        </div>
      </label>

      <label class="setting-row">
        <span class="setting-label">
          Under-linked (low %)
          <span class="setting-hint">Courses linked to fewer than this % of standards are flagged</span>
        </span>
        <div class="input-group">
          <input type="number" bind:value={courseLow} min={0} max={100} step={1} />
          <span class="unit">%</span>
        </div>
      </label>
    </fieldset>

    <fieldset class="setting-group">
      <legend>Standard Thresholds</legend>

      <label class="setting-row">
        <span class="setting-label">
          Over-used (high %)
          <span class="setting-hint">Standards used by more than this % of courses are flagged</span>
        </span>
        <div class="input-group">
          <input type="number" bind:value={standardHigh} min={0} max={100} step={1} />
          <span class="unit">%</span>
        </div>
      </label>

      <label class="setting-row">
        <span class="setting-label">
          Unused (low %)
          <span class="setting-hint">Standards used by fewer than this % of courses are flagged</span>
        </span>
        <div class="input-group">
          <input type="number" bind:value={standardLow} min={0} max={100} step={1} />
          <span class="unit">%</span>
        </div>
      </label>
    </fieldset>
  </div>

  <div class="settings-actions">
    <button class="btn-save" onclick={handleSave}>
      {saved ? 'Saved!' : 'Save Thresholds'}
    </button>
    <button class="btn-reset" onclick={handleReset}>
      Reset to Defaults
    </button>
  </div>

  <div class="defaults-note">
    <strong>Defaults:</strong>
    Course High: {DEFAULT_THRESHOLDS.COURSE_HIGH_PERCENT}% |
    Course Low: {DEFAULT_THRESHOLDS.COURSE_LOW_PERCENT}% |
    Standard High: {DEFAULT_THRESHOLDS.STANDARD_HIGH_PERCENT}% |
    Standard Low: {DEFAULT_THRESHOLDS.STANDARD_LOW_PERCENT}%
  </div>
</div>

<style>
  .threshold-settings {
    max-width: 700px;
  }

  .settings-header h2 {
    font-size: 1.25rem;
    font-weight: 600;
    color: #1e293b;
    margin: 0 0 0.5rem;
  }

  .description {
    color: #64748b;
    font-size: 0.875rem;
    line-height: 1.5;
    margin: 0 0 1.5rem;
  }

  .settings-grid {
    display: flex;
    flex-direction: column;
    gap: 1.5rem;
  }

  .setting-group {
    border: 1px solid #e2e8f0;
    border-radius: 8px;
    padding: 1.25rem;
    margin: 0;
  }

  .setting-group legend {
    font-weight: 600;
    font-size: 0.9rem;
    color: #334155;
    padding: 0 0.5rem;
  }

  .setting-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 0.75rem 0;
    border-bottom: 1px solid #f1f5f9;
    cursor: pointer;
  }

  .setting-row:last-child {
    border-bottom: none;
    padding-bottom: 0;
  }

  .setting-label {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    font-size: 0.875rem;
    font-weight: 500;
    color: #1e293b;
  }

  .setting-hint {
    font-size: 0.75rem;
    font-weight: 400;
    color: #94a3b8;
  }

  .input-group {
    display: flex;
    align-items: center;
    gap: 0.25rem;
  }

  .input-group input {
    width: 70px;
    padding: 0.4rem 0.5rem;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    font-size: 0.875rem;
    text-align: right;
    color: #1e293b;
  }

  .input-group input:focus {
    outline: none;
    border-color: #3b82f6;
    box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.15);
  }

  .unit {
    color: #64748b;
    font-size: 0.875rem;
  }

  .settings-actions {
    display: flex;
    gap: 0.75rem;
    margin-top: 1.5rem;
  }

  .btn-save {
    padding: 0.5rem 1.25rem;
    background: #3b82f6;
    color: white;
    border: none;
    border-radius: 6px;
    font-size: 0.875rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s;
  }

  .btn-save:hover {
    background: #2563eb;
  }

  .btn-reset {
    padding: 0.5rem 1.25rem;
    background: #f1f5f9;
    color: #64748b;
    border: 1px solid #e2e8f0;
    border-radius: 6px;
    font-size: 0.875rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s;
  }

  .btn-reset:hover {
    background: #e2e8f0;
    color: #475569;
  }

  .defaults-note {
    margin-top: 1rem;
    padding: 0.75rem 1rem;
    background: #f8fafc;
    border-radius: 6px;
    font-size: 0.75rem;
    color: #64748b;
  }
</style>
