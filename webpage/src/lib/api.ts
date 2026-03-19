// src/lib/api.ts
import { get } from 'svelte/store';
import { env } from '$env/dynamic/public';
import { authStore } from '$lib/stores/auth';

const DEFAULT_API_BASE = 'https://us-central1-engr49x-kspt.cloudfunctions.net/api';

export const API_BASE = (env.PUBLIC_API_BASE || DEFAULT_API_BASE).replace(/\/+$/, '');

export async function fetchFromAPI<T>(endpoint: string, options?: RequestInit): Promise<T> {
	try {
		const url = `${API_BASE}${endpoint}`;
		const token = get(authStore).token;
		const defaultOptions: RequestInit = {
			headers: {
				'Content-Type': 'application/json',
				...(token ? { Authorization: `Bearer ${token}` } : {}),
				...options?.headers
			},
			...options
		};

		const response = await fetch(url, defaultOptions);
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		return await response.json();
	} catch (error: unknown) {
		const message = error instanceof Error ? error.message : String(error);
		console.error('API Fetch Error:', message);
		throw new Error(`Failed to fetch from API: ${message}`);
	}
}
