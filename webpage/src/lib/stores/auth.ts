// webpage/src/lib/stores/auth.ts
import { writable, derived, get } from 'svelte/store';
import {
	onAuthStateChanged,
	signInWithPopup,
	signOut as firebaseSignOut,
	type User
} from 'firebase/auth';
import { auth, googleProvider } from '../firebase';
import { logger } from '../utils/logger';

// Type definitions
export type UserRole = 'admin' | 'viewer' | null;

export interface AuthState {
	user: User | null;
	token: string | null;
	role: UserRole; // Actual role from Firebase custom claims
	viewingAs: UserRole; // Current view mode (for role impersonation)
	loading: boolean;
	error: string | null;
}

// Admin allowlist - permanent admins who cannot be demoted
export const ADMIN_ALLOWLIST = [
	'portert@uindy.edu',
	'snipesc@uindy.edu',
	'lkim@uindy.edu',
	'daltonam@uindy.edu',
	'vizcainom@uindy.edu'
];

/**
 * Check if a user is an allowlisted admin
 * @param email - User email to check
 * @returns true if user is in the admin allowlist
 */
export function isAllowlistedAdmin(email: string | null | undefined): boolean {
	if (!email) return false;
	return ADMIN_ALLOWLIST.includes(email.toLowerCase());
}

// Load viewingAs from localStorage on init (for persistence across page reloads)
const savedViewingAs =
	typeof window !== 'undefined' ? (localStorage.getItem('viewingAs') as UserRole) : null;

// Initial state
const initialState: AuthState = {
	user: null,
	token: null,
	role: null,
	viewingAs: savedViewingAs || null,
	loading: true,
	error: null
};

// Create writable store
export const authStore = writable<AuthState>(initialState);

// Initialize auth state listener
onAuthStateChanged(auth, async (firebaseUser) => {
	if (firebaseUser) {
		try {
			// Force refresh token to get latest custom claims
			const idTokenResult = await firebaseUser.getIdTokenResult(true);
			const token = idTokenResult.token;

			// Extract role from custom claims, but allowlisted admins always get admin role
			let role: UserRole = (idTokenResult.claims.role as UserRole) || 'viewer';
			if (isAllowlistedAdmin(firebaseUser.email)) {
				role = 'admin';
			}

			// Initialize viewingAs to match actual role if not set
			const currentState = get(authStore);
			const viewingAs = currentState.viewingAs || role;

			// Update store with authenticated state
			authStore.update((state) => ({
				...state,
				user: firebaseUser,
				token,
				role,
				viewingAs,
				loading: false,
				error: null
			}));
		} catch (error) {
			logger.error('Error getting ID token:', error);
			authStore.update((state) => ({
				...state,
				user: null,
				token: null,
				role: null,
				loading: false,
				error: 'Failed to retrieve authentication token'
			}));
		}
	} else {
		// User signed out - clear viewingAs from localStorage
		if (typeof window !== 'undefined') {
			localStorage.removeItem('viewingAs');
		}

		authStore.update((state) => ({
			...state,
			user: null,
			token: null,
			role: null,
			viewingAs: null,
			loading: false,
			error: null
		}));
	}
});

// Sign in with Google
export async function signInWithGoogle(): Promise<void> {
	authStore.update((state) => ({ ...state, loading: true, error: null }));

	try {
		await signInWithPopup(auth, googleProvider);
		// onAuthStateChanged listener will update the store
	} catch (error: unknown) {
		let errorMessage = 'Sign in failed';
		const code = error instanceof Error && 'code' in error ? (error as { code: string }).code : '';

		// Handle specific Firebase error codes
		switch (code) {
			case 'auth/popup-closed-by-user':
				// User intentionally cancelled, don't show error
				authStore.update((state) => ({ ...state, loading: false }));
				return;
			case 'auth/popup-blocked':
				errorMessage = 'Popup blocked. Please allow popups for this site.';
				break;
			case 'auth/network-request-failed':
				errorMessage = 'Network error. Check your connection.';
				break;
			case 'auth/account-exists-with-different-credential':
				errorMessage = 'Account exists with different sign-in method';
				break;
			case 'auth/cancelled-popup-request':
				// Another popup was opened, silent failure
				authStore.update((state) => ({ ...state, loading: false }));
				return;
			default:
				errorMessage = error instanceof Error ? error.message : 'Sign in failed';
		}

		authStore.update((state) => ({
			...state,
			loading: false,
			error: errorMessage
		}));

		throw new Error(errorMessage);
	}
}

// Sign out
export async function logout(): Promise<void> {
	try {
		await firebaseSignOut(auth);
		// onAuthStateChanged listener will update the store
	} catch (error) {
		logger.error('Sign out error:', error);
		authStore.update((state) => ({
			...state,
			error: 'Failed to sign out'
		}));
	}
}

// Refresh token
export async function refreshToken(): Promise<string | null> {
	const currentUser = auth.currentUser;

	if (!currentUser) {
		return null;
	}

	try {
		const token = await currentUser.getIdToken(true); // Force refresh
		authStore.update((state) => ({ ...state, token }));
		return token;
	} catch (error) {
		logger.error('Token refresh error:', error);
		authStore.update((state) => ({
			...state,
			error: 'Failed to refresh token'
		}));
		return null;
	}
}

/**
 * Set the viewing role (for admin role impersonation)
 * Admins can switch between admin and viewer views to test permissions
 * @param role - Role to view as ('admin' or 'viewer')
 */
export function setViewingAs(role: UserRole): void {
	authStore.update((state) => {
		// Only allow admins to impersonate
		if (state.role !== 'admin') {
			logger.warn('Only admins can switch viewing roles');
			return state;
		}

		// Persist to localStorage
		if (typeof window !== 'undefined' && role) {
			localStorage.setItem('viewingAs', role);
		}

		return { ...state, viewingAs: role };
	});
}

// Derived stores for permissions (use viewingAs for role impersonation support)
export const isAuthenticated = derived(authStore, ($authStore) => $authStore.user !== null);

export const canEdit = derived(authStore, ($authStore) => $authStore.viewingAs === 'admin');

export const canDelete = derived(authStore, ($authStore) => $authStore.viewingAs === 'admin');
