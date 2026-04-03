/**
 * API Client — Authenticated HTTP wrapper for Cloud Functions
 *
 * All backend communication flows through `fetchFromAPI()`, which:
 * - Automatically attaches the Firebase ID token from authStore
 * - Retries transient failures (429, 5xx, network errors) with exponential backoff
 * - Provides a typed generic return for JSON responses
 *
 * @module api
 */
import { get } from 'svelte/store';
import { env } from '$env/dynamic/public';
import { authStore } from '$lib/stores/auth';
import { auth } from '$lib/firebase';

const USE_FIREBASE_EMULATORS =
	String(env.PUBLIC_USE_FIREBASE_EMULATORS || '')
		.trim()
		.toLowerCase() === 'true' || env.PUBLIC_USE_FIREBASE_EMULATORS === '1';

const DEFAULT_API_BASE = USE_FIREBASE_EMULATORS
	? 'http://127.0.0.1:5001/engr49x-kspt/us-central1/api'
	: 'https://us-central1-engr49x-kspt.cloudfunctions.net/api';

/** Cloud Functions API base URL — env override for CI, emulator in dev, production in builds */
export const API_BASE = (env.PUBLIC_API_BASE || DEFAULT_API_BASE).replace(/\/+$/, '');

const CUSTOM_GEMINI_API_KEY_STORAGE_KEY = 'kspt.customGeminiApiKey';
const CUSTOM_GEMINI_API_KEY_MODE_STORAGE_KEY = 'kspt.customGeminiApiKeyMode';
const CUSTOM_GEMINI_API_KEY_HEADER = 'X-Gemini-Api-Key';

export type GeminiApiKeyMode = 'project' | 'custom';

/** Maximum retry attempts for transient failures */
const MAX_RETRIES = 3;

/** HTTP status codes that trigger automatic retry */
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

function canUseBrowserStorage(): boolean {
	return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

export function getStoredGeminiApiKey(): string {
	if (!canUseBrowserStorage()) {
		return '';
	}

	try {
		return String(window.localStorage.getItem(CUSTOM_GEMINI_API_KEY_STORAGE_KEY) || '').trim();
	} catch (storageError) {
		console.warn('Unable to read the stored Gemini API key from local storage.', storageError);
		return '';
	}
}

export function getStoredGeminiApiKeyMode(): GeminiApiKeyMode {
	if (!canUseBrowserStorage()) {
		return 'project';
	}

	try {
		const rawMode = String(
			window.localStorage.getItem(CUSTOM_GEMINI_API_KEY_MODE_STORAGE_KEY) || 'project'
		)
			.trim()
			.toLowerCase();

		return rawMode === 'custom' ? 'custom' : 'project';
	} catch (storageError) {
		console.warn('Unable to read the Gemini API key mode from local storage.', storageError);
		return 'project';
	}
}

export function setStoredGeminiApiKeyMode(mode: GeminiApiKeyMode): void {
	if (!canUseBrowserStorage()) {
		return;
	}

	try {
		window.localStorage.setItem(CUSTOM_GEMINI_API_KEY_MODE_STORAGE_KEY, mode === 'custom' ? 'custom' : 'project');
	} catch (storageError) {
		console.warn('Unable to save the Gemini API key mode to local storage.', storageError);
	}
}

export function setStoredGeminiApiKey(value: string): void {
	if (!canUseBrowserStorage()) {
		return;
	}

	try {
		const trimmedValue = String(value || '').trim();
		if (trimmedValue) {
			window.localStorage.setItem(CUSTOM_GEMINI_API_KEY_STORAGE_KEY, trimmedValue);
			return;
		}

		window.localStorage.removeItem(CUSTOM_GEMINI_API_KEY_STORAGE_KEY);
	} catch (storageError) {
		console.warn('Unable to save the Gemini API key to local storage.', storageError);
	}
}

export function clearStoredGeminiApiKey(): void {
	if (!canUseBrowserStorage()) {
		return;
	}

	try {
		window.localStorage.removeItem(CUSTOM_GEMINI_API_KEY_STORAGE_KEY);
		window.localStorage.setItem(CUSTOM_GEMINI_API_KEY_MODE_STORAGE_KEY, 'project');
	} catch (storageError) {
		console.warn('Unable to clear the Gemini API key from local storage.', storageError);
	}
}

function shouldAttachCustomGeminiApiKey(endpoint: string, method?: string): boolean {
	const normalizedMethod = String(method || 'GET').trim().toUpperCase();
	const normalizedEndpoint = String(endpoint || '').trim();

	if (normalizedMethod === 'POST' && normalizedEndpoint === '/courses/import-csv') {
		return true;
	}

	if (
		normalizedMethod === 'POST' &&
		/^\/courses\/[^/]+\/rerun-analysis$/.test(normalizedEndpoint)
	) {
		return true;
	}

	if (
		(normalizedMethod === 'POST' || normalizedMethod === 'PUT') &&
		(normalizedEndpoint === '/objectives' || /^\/objectives\/[^/]+$/.test(normalizedEndpoint))
	) {
		return true;
	}

	if (!normalizedEndpoint.startsWith('/admin/uploads')) {
		return false;
	}

	if (normalizedMethod === 'POST' && normalizedEndpoint === '/admin/uploads') {
		return true;
	}

	if (normalizedMethod === 'POST' && normalizedEndpoint === '/admin/uploads/batch-delete') {
		return true;
	}

	if (normalizedMethod === 'DELETE' && /^\/admin\/uploads\/[^/]+$/.test(normalizedEndpoint)) {
		return true;
	}

	if (
		normalizedMethod === 'POST' &&
		/^\/admin\/uploads\/[^/]+\/(replace|rerun|rerun-edited|promote-edited|preview-edited-analysis)$/.test(
			normalizedEndpoint
		)
	) {
		return true;
	}

	return false;
}

async function resolveAuthToken(): Promise<string> {
	let token = get(authStore).token;
	if (!token && typeof window !== 'undefined' && auth.currentUser) {
		try {
			token = await auth.currentUser.getIdToken();
		} catch (tokenError) {
			console.warn('Unable to retrieve Firebase token from current user.', tokenError);
		}
	}

	return token || '';
}

export async function buildAuthenticatedApiHeaders(
	endpoint: string,
	options?: RequestInit
): Promise<Headers> {
	const token = await resolveAuthToken();
	const headers = new Headers(options?.headers ?? {});

	if (!headers.has('Content-Type')) {
		headers.set('Content-Type', 'application/json');
	}

	if (token && !headers.has('Authorization')) {
		headers.set('Authorization', `Bearer ${token}`);
	}

	const customGeminiApiKey = getStoredGeminiApiKey();
	const customGeminiApiKeyMode = getStoredGeminiApiKeyMode();
	if (
		customGeminiApiKeyMode === 'custom' &&
		customGeminiApiKey &&
		shouldAttachCustomGeminiApiKey(endpoint, options?.method) &&
		!headers.has(CUSTOM_GEMINI_API_KEY_HEADER)
	) {
		headers.set(CUSTOM_GEMINI_API_KEY_HEADER, customGeminiApiKey);
	}

	return headers;
}

/**
 * Performs an authenticated API request and returns the raw response.
 *
 * @param endpoint - API path (e.g., '/courses', '/admin/users')
 * @param options  - Standard RequestInit overrides (method, body, headers, etc.)
 * @returns The raw Fetch API Response
 * @throws Error if all retry attempts are exhausted
 */
export async function fetchResponseFromAPI(endpoint: string, options?: RequestInit): Promise<Response> {
	const url = `${API_BASE}${endpoint}`;
	const { ...restOptions } = options ?? {};
	const headers = await buildAuthenticatedApiHeaders(endpoint, options);
	const defaultOptions: RequestInit = {
		...restOptions,
		headers,
		cache: restOptions.cache ?? 'no-store'
	};

	for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
		try {
			const response = await fetch(url, defaultOptions);

			if (response.ok) {
				return response;
			}

			if (RETRYABLE_STATUS.has(response.status) && attempt < MAX_RETRIES) {
				const delay = 1000 * Math.pow(2, attempt); // 1s, 2s, 4s
				console.warn(
					`API ${response.status} on ${endpoint}, retrying in ${delay}ms (attempt ${attempt + 1}/${MAX_RETRIES})`
				);
				await new Promise((resolve) => setTimeout(resolve, delay));
				continue;
			}

			throw new Error(`HTTP ${response.status}`);
		} catch (error: unknown) {
			const message = error instanceof Error ? error.message : String(error);
			const isNetworkError =
				message.includes('fetch') ||
				message.includes('network') ||
				message.includes('Failed to fetch');

			if (isNetworkError && attempt < MAX_RETRIES) {
				const delay = 1000 * Math.pow(2, attempt);
				console.warn(
					`Network error on ${endpoint}, retrying in ${delay}ms (attempt ${attempt + 1}/${MAX_RETRIES})`
				);
				await new Promise((resolve) => setTimeout(resolve, delay));
				continue;
			}

			console.error('API Fetch Error:', message);
			throw new Error(`Failed to fetch from API: ${message}`);
		}
	}

	throw new Error(`Failed to fetch from API after ${MAX_RETRIES} retries`);
}

/**
 * Fetches JSON from the backend API with auth and retry logic.
 *
 * @param endpoint - API path (e.g., '/courses', '/admin/users')
 * @param options  - Standard RequestInit overrides (method, body, headers, etc.)
 * @returns Parsed JSON response typed as T
 * @throws Error if all retry attempts are exhausted
 */
export async function fetchFromAPI<T>(endpoint: string, options?: RequestInit): Promise<T> {
	const response = await fetchResponseFromAPI(endpoint, options);
	return await response.json();
}
