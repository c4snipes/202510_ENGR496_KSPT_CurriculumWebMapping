<!--
  @component Shell — App-wide layout wrapper

  Renders the persistent header (UIndy logo, auth controls, admin link),
  page content slot, toast notifications, and footer. Also manages:
  - Navigation progress bar (animated during SvelteKit page transitions)
  - 24-hour session expiry with countdown warning in the last hour
  - Google sign-in / sign-out buttons with loading states
-->
<script lang="ts">
	import { authStore, signInWithGoogle, logout } from '$lib/stores/auth';
	import { goto } from '$app/navigation';
	import { navigating } from '$app/stores';
	import { onMount } from 'svelte';
	import type { Snippet } from 'svelte';
	import { toast } from '$lib/stores/toast.svelte';
	import { ToastContainer } from '$lib/components/ui/toast';
	import { getUserManualUrl } from '$lib/services/userManualService';

	let { children }: { children: Snippet } = $props();

	// ── Navigation loader ──────────────────────────────────
	let navVisible = $derived(!!$navigating);
	let progress = $state(0);
	let navInterval: ReturnType<typeof setInterval> | null = null;

	$effect(() => {
		if ($navigating) {
			progress = 15;
			navInterval = setInterval(() => {
				progress = Math.min(progress + Math.random() * 10, 90);
			}, 200);
		} else {
			if (navInterval) {
				clearInterval(navInterval);
				navInterval = null;
			}
			if (progress > 0) {
				progress = 100;
				setTimeout(() => { progress = 0; }, 300);
			}
		}

		return () => {
			if (navInterval) clearInterval(navInterval);
		};
	});

	// ── Auth / session ─────────────────────────────────────
	let isSigningIn = $state(false);
	let sessionTimeRemaining = $state<string>('');

	const SESSION_DURATION_MS = 24 * 60 * 60 * 1000;

	onMount(() => {
		const checkSessionInterval = setInterval(() => {
			if (!$authStore.user) return;

			const authTime = $authStore.user.metadata.lastSignInTime;
			if (!authTime) return;

			const signInTimestamp = new Date(authTime).getTime();
			const timeRemaining = SESSION_DURATION_MS - (Date.now() - signInTimestamp);

			if (timeRemaining <= 0) {
				toast.warning('Your session has expired (24 hours). Please sign in again.');
				logout();
			} else if (timeRemaining < 60 * 60 * 1000) {
				const minutesRemaining = Math.floor(timeRemaining / 60000);
				sessionTimeRemaining = `Session expires in ${minutesRemaining} min`;
			} else {
				sessionTimeRemaining = '';
			}
		}, 60000);

		return () => clearInterval(checkSessionInterval);
	});

	async function handleSignIn() {
		isSigningIn = true;
		try {
			await signInWithGoogle();
		} catch (error) {
			console.error('Sign in error:', error);
		} finally {
			isSigningIn = false;
		}
	}

	async function handleSignOut() {
		try {
			await logout();
		} catch (error) {
			console.error('Sign out error:', error);
		}
	}

	function navigateToAdmin() {
		goto('/admin');
	}

	function getRoleDisplayName(role: string | null): string {
		if (role === 'admin') return 'Admin';
		if (role === 'viewer') return 'Viewer';
		return 'User';
	}

	const currentYear = new Date().getFullYear();

	// ── Help / User Manual ─────────────────────────────────
	let helpLoading = $state(false);

	async function openUserManual() {
		helpLoading = true;
		try {
			const url = await getUserManualUrl();
			if (url) {
				window.open(url, '_blank', 'noopener,noreferrer');
			} else {
				toast.warning('No user manual has been uploaded yet. Contact an admin.');
			}
		} catch {
			toast.error('Could not load the user manual. Please try again.');
		} finally {
			helpLoading = false;
		}
	}
</script>

<!-- Navigation progress bar -->
{#if navVisible || progress > 0}
	<div
		class="fixed top-0 left-0 h-[3px] bg-[#a51d36] z-50 transition-all duration-200 ease-out"
		style="width: {progress}%; opacity: {progress >= 100 ? 0 : 1}"
	></div>
{/if}

<!-- Header -->
<header class="flex items-center justify-between gap-6 bg-neutral-900 border-b-2 border-black px-6 py-3">
	<div class="flex items-center gap-3">
		<a href="/">
			<img src="/PrimaryLogoUIndy_Stacked_Red.png" alt="UIndy Logo" class="h-12" />
		</a>
		<button
			class="help-btn"
			onclick={openUserManual}
			disabled={helpLoading}
			title="Open User Manual"
			aria-label="Help — open user manual"
		>
			{#if helpLoading}
				<svg class="help-spinner" viewBox="0 0 24 24" fill="none">
					<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
					<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
				</svg>
			{:else}
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" class="help-icon">
					<circle cx="12" cy="12" r="10" stroke-width="2"/>
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9.09 9a3 3 0 015.83 1c0 2-3 3-3 3"/>
					<line x1="12" y1="17" x2="12.01" y2="17" stroke-width="2" stroke-linecap="round"/>
				</svg>
			{/if}
			Help
		</button>
	</div>

	<div class="auth-section">
		{#if $authStore.loading}
			<div class="loading-text">
				<svg class="spinner-icon" viewBox="0 0 24 24" fill="none">
					<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
					<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
				</svg>
				Loading...
			</div>
		{:else if $authStore.user}
			<div class="user-info">
				<div class="user-details">
					<span class="user-email">{$authStore.user.email}</span>
					<span class="role-badge" class:admin={$authStore.role === 'admin'}>
						{getRoleDisplayName($authStore.role)}
					</span>
				</div>
				{#if sessionTimeRemaining}
					<span class="session-warning">{sessionTimeRemaining}</span>
				{/if}
				{#if $authStore.role === 'admin'}
					<button class="admin-btn" onclick={navigateToAdmin}>
						<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
							<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
							<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
						</svg>
						Admin
					</button>
				{/if}
				<button class="sign-out-btn" onclick={handleSignOut}>
					<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
						<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
					</svg>
					Sign Out
				</button>
			</div>
		{:else}
			<button class="sign-in-btn" onclick={handleSignIn} disabled={isSigningIn}>
				<svg class="icon" viewBox="0 0 24 24" fill="currentColor">
					<path d="M12.545,10.239v3.821h5.445c-0.712,2.315-2.647,3.972-5.445,3.972c-3.332,0-6.033-2.701-6.033-6.032s2.701-6.032,6.033-6.032c1.498,0,2.866,0.549,3.921,1.453l2.814-2.814C17.503,2.988,15.139,2,12.545,2C7.021,2,2.543,6.477,2.543,12s4.478,10,10.002,10c8.396,0,10.249-7.85,9.426-11.748L12.545,10.239z" />
				</svg>
				{isSigningIn ? 'Signing in...' : 'Sign in with Google'}
			</button>
		{/if}

		{#if $authStore.error}
			<div class="error-message">{$authStore.error}</div>
		{/if}
	</div>
</header>

<!-- Page content -->
{@render children?.()}
<ToastContainer />

<!-- Footer -->
<footer class="bg-gray-100 border-t border-gray-300 mt-12 py-8">
	<div class="w-11/12 mx-auto text-center">
		<div class="text-gray-700">
			<p class="font-semibold text-base mb-2">
			  Krannert School of Physical Therapy | CAPTE Curriculum Mapping and Evaluation Tool
			</p>
			<p class="text-sm text-gray-600 mb-2">
				Website for KSPT Faculty and Commission on Accreditation in Physical Therapy Education  
			</p>
			<p class="text-sm text-gray-500">
				&copy; {currentYear} University of Indianapolis. All rights reserved.
			</p>
			<p class="text-xs text-gray-400">
				Built by the RB Annis School of Engineering — 2025/2026 Senior Design Spine Program (496/498)
			</p>
		</div>
	</div>
</footer>

<style>
	header {
		position: relative;
	}

	.auth-section {
		display: flex;
		align-items: center;
		gap: 1rem;
	}

	.loading-text {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		color: #9ca3af;
		font-size: 0.875rem;
	}

	.spinner-icon {
		width: 1.25rem;
		height: 1.25rem;
		animation: spin 1s linear infinite;
	}

	@keyframes spin {
		from { transform: rotate(0deg); }
		to { transform: rotate(360deg); }
	}

	.user-info {
		display: flex;
		align-items: center;
		gap: 0.625rem;
		flex-wrap: wrap;
		justify-content: flex-end;
	}

	.user-details {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		align-items: flex-end;
	}

	.user-email {
		color: #e5e7eb;
		font-size: 0.875rem;
	}

	.role-badge {
		display: inline-block;
		padding: 0.125rem 0.5rem;
		background-color: #4b5563;
		color: #d1d5db;
		font-size: 0.75rem;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.025em;
		border-radius: 0.25rem;
	}

	.role-badge.admin {
		background-color: #3b82f6;
		color: #ffffff;
	}

	.session-warning {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		padding: 0.25rem 0.5rem;
		background-color: #f59e0b;
		color: #ffffff;
		font-size: 0.75rem;
		font-weight: 600;
		border-radius: 0.25rem;
		animation: pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite;
	}

	@keyframes pulse {
		0%, 100% { opacity: 1; }
		50% { opacity: 0.7; }
	}

	.icon {
		width: 1.125rem;
		height: 1.125rem;
		display: inline-block;
		vertical-align: middle;
	}

	.sign-in-btn,
	.sign-out-btn,
	.admin-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.5rem 1rem;
		border-radius: 0.375rem;
		font-weight: 500;
		font-size: 0.875rem;
		cursor: pointer;
		transition: all 0.2s;
		border: none;
	}

	.sign-in-btn {
		background-color: #ffffff;
		color: #1f2937;
	}

	.sign-in-btn:hover:not(:disabled) {
		background-color: #f3f4f6;
		transform: translateY(-1px);
		box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);
	}

	.sign-in-btn:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}

	.admin-btn {
		background-color: #3b82f6;
		color: #ffffff;
	}

	.admin-btn:hover {
		background-color: #2563eb;
		transform: translateY(-1px);
		box-shadow: 0 2px 8px rgba(59, 130, 246, 0.4);
	}

	.sign-out-btn {
		background-color: transparent;
		color: #e5e7eb;
		border: 1px solid #4b5563;
	}

	.sign-out-btn:hover {
		background-color: #374151;
		border-color: #6b7280;
		transform: translateY(-1px);
	}

	.error-message {
		position: absolute;
		top: 100%;
		right: 1rem;
		margin-top: 0.5rem;
		padding: 0.5rem 0.75rem;
		background-color: #ef4444;
		color: #ffffff;
		font-size: 0.875rem;
		border-radius: 0.375rem;
		box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);
	}

	/* ── Help button ──────────────────────────────────────── */
	.help-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.35rem 0.75rem;
		border-radius: 0.375rem;
		font-size: 0.95rem;
		font-weight: 600;
		cursor: pointer;
		background-color: #a51d36;
		color: #ffffff;
		border: 1.5px solid rgba(255,255,255,.25);
		transition: background-color 0.18s, transform 0.15s, box-shadow 0.15s;
		white-space: nowrap;
	}

	.help-btn:hover:not(:disabled) {
		background-color: #c0253f;
		transform: translateY(-1px);
		box-shadow: 0 3px 8px rgba(165, 29, 54, 0.45);
	}

	.help-btn:active:not(:disabled) {
		transform: translateY(0);
	}

	.help-btn:disabled {
		opacity: 0.65;
		cursor: not-allowed;
	}

	.help-icon {
		width: 1rem;
		height: 1rem;
		vertical-align: middle;
	}

	.help-spinner {
		width: 1rem;
		height: 1rem;
		animation: spin 0.9s linear infinite;
	}
</style>
