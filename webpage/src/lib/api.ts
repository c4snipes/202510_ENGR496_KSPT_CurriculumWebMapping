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

const DEFAULT_API_BASE = import.meta.env.DEV
	? 'http://127.0.0.1:5001/engr49x-kspt/us-central1/api'
	: 'https://us-central1-engr49x-kspt.cloudfunctions.net/api';

/** Cloud Functions API base URL — env override for CI, emulator in dev, production in builds */
export const API_BASE = (env.PUBLIC_API_BASE || DEFAULT_API_BASE).replace(/\/+$/, '');

/** Maximum retry attempts for transient failures */
const MAX_RETRIES = 3;

/** HTTP status codes that trigger automatic retry */
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

/**
 * Fetches JSON from the backend API with auth and retry logic.
 *
 * @param endpoint - API path (e.g., '/courses', '/admin/users')
 * @param options  - Standard RequestInit overrides (method, body, headers, etc.)
 * @returns Parsed JSON response typed as T
 * @throws Error if all retry attempts are exhausted
 */
export async function fetchFromAPI<T>(endpoint: string, options?: RequestInit): Promise<T> {
	const url = `${API_BASE}${endpoint}`;
	const token = get(authStore).token;
	const { headers: customHeaders, ...restOptions } = options ?? {};
	const defaultOptions: RequestInit = {
		...restOptions,
		headers: {
			'Content-Type': 'application/json',
			...(token ? { Authorization: `Bearer ${token}` } : {}),
			...customHeaders
		}
	};

	for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
		try {
			const response = await fetch(url, defaultOptions);

			if (response.ok) {
				return await response.json();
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
