/**
 * Authentication Store — Firebase Auth state management
 *
 * Manages the full auth lifecycle: sign-in (Google popup), sign-out,
 * token refresh, and role determination. The store is the single source
 * of truth for user identity across the app. 
 *
 * The `onAuthStateChanged` listener auto-updates the store whenever
 * the Firebase auth state changes (login, logout, token refresh).
 *
 * @module stores/auth
 */
import { writable, derived } from 'svelte/store';
import {
	onAuthStateChanged,
	signInWithPopup,
	signOut as firebaseSignOut,
	type User
} from 'firebase/auth';
import { auth, googleProvider } from '../firebase';
import { logger } from '../utils/logger';
import { clearAllCache } from '../Cache';

export type UserRole = 'admin' | 'viewer' | null;

export interface AuthState {
	user: User | null;
	token: string | null;
	role: UserRole;
	loading: boolean;
	error: string | null;
}

/** Permanent admin emails — these users always receive 'admin' role regardless of custom claims */
export const ADMIN_ALLOWLIST = [
	'portert@uindy.edu',
	'snipesc@uindy.edu',
	'lkim@uindy.edu',
	'daltonam@uindy.edu'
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

const initialState: AuthState = {
	user: null,
	token: null,
	role: null,
	loading: true,
	error: null
};

export const authStore = writable<AuthState>(initialState);

// Firebase auth state listener — fires on login, logout, and token refresh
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

			// Update store with authenticated state
			authStore.update((state) => ({
				...state,
				user: firebaseUser,
				token,
				role,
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
		authStore.update((state) => ({
			...state,
			user: null,
			token: null,
			role: null,
			loading: false,
			error: 'Failed to retrieve authentication / role.'
		});
	}
});

/** Opens a Google sign-in popup. The onAuthStateChanged listener handles the result. */
export async function signInWithGoogle(): Promise<void> {
	authStore.update((state) => ({ ...state, loading: true, error: null }));

	try {
		await signInWithPopup(auth, googleProvider);
	} catch (error: unknown) {
		let errorMessage = 'Sign in failed';
		const code = error instanceof Error && 'code' in error ? (error as { code: string }).code : '';

		switch (code) {
			case 'auth/popup-closed-by-user':
				authStore.update((state) => ({ ...state, loading: false }));
				return;
			case 'auth/popup-blocked':
				errorMessage = 'Popup blocked. Please allow popups for this site.';
				break;
			case 'auth/network-request-failed':
				errorMessage = 'Network error. Check your connection and try again.';
				break;
			case 'auth/too-many-requests':
				errorMessage = 'Too many sign-in attempts. Please wait a few minutes and try again.';
				break;
			case 'auth/internal-error':
				errorMessage = 'Authentication service temporarily unavailable. Please try again.';
				break;
			case 'auth/account-exists-with-different-credential':
				errorMessage = 'Account exists with different sign-in method';
				break;
			case 'auth/cancelled-popup-request':
				authStore.update((state) => ({ ...state, loading: false }));
				return;
			default:
				errorMessage = error instanceof Error ? error.message : 'Sign in failed';
		}

		authStore.update((state) => ({ ...state, loading: false, error: errorMessage }));
		throw new Error(errorMessage);
	}
}

/** Signs the user out of Firebase. Clears the SWR cache to prevent cross-user data leaks. */
export async function logout(): Promise<void> {
	try {
		clearAllCache();
		await firebaseSignOut(auth);
	} catch (error) {
		logger.error('Sign out error:', error);
		authStore.update((state) => ({ ...state, error: 'Failed to sign out' }));
	}
}

/** Force-refreshes the Firebase ID token and updates the store */
export async function refreshToken(): Promise<string | null> {
	const currentUser = auth.currentUser;
	if (!currentUser) return null;

	try {
		const token = await currentUser.getIdToken(true);
		const role = await fetchRoleFromBackend(token);

		if (!role) {
			await firebaseSignOut(auth);
			authStore.set({
				user: null,
				token: null,
				role: null,
				loading: false,
				error: 'Access not permitted. Contact an administrator.'
			});
			return null;
		}

		authStore.update((state) => ({ ...state, token, role }));
		return token;
	} catch (error) {
		logger.error('Token refresh error:', error);
		authStore.update((state) => ({ ...state, error: 'Failed to refresh token' }));
		return null;
	}
}

/** Derived boolean store — true when a user is signed in */
export const isAuthenticated = derived(authStore, ($authStore) => $authStore.user !== null);
