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
import { writable } from 'svelte/store';
import {
	onAuthStateChanged,
	signInWithPopup,
	signOut as firebaseSignOut,
	type User
} from 'firebase/auth';
import { auth, googleProvider } from '../firebase';
import { logger } from '../utils/logger';
import { clearAllCache } from '../Cache';

type UserRole = 'admin' | 'viewer' | null;

interface AuthState {
	user: User | null;
	token: string | null;
	role: UserRole;
	loading: boolean;
	error: string | null;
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
			// Start with the cached token so local previews do not fail on every network hiccup.
			let idTokenResult = await firebaseUser.getIdTokenResult();
			let token = idTokenResult.token;
			// Try custom claims first, then ask the backend (which checks Firestore Users)
			let role: UserRole = (idTokenResult.claims.role as UserRole) || null;

			if (!role) {
				try {
					const refreshedTokenResult = await firebaseUser.getIdTokenResult(true);
					if (refreshedTokenResult?.token) {
						idTokenResult = refreshedTokenResult;
						token = refreshedTokenResult.token;
						role = (refreshedTokenResult.claims.role as UserRole) || null;
					}
				} catch (refreshError) {
					logger.warn(
						'Unable to force-refresh Firebase token; falling back to cached token.',
						refreshError
					);
				}
			}

			if (!role) {
				try {
					const { fetchFromAPI } = await import('$lib/api');
					const me = await fetchFromAPI<{ role: string }>('/auth/me', {
						headers: { Authorization: `Bearer ${token}` }
					});
					role = (me.role as UserRole) || 'viewer';
				} catch {
					role = 'viewer';
				}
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
				user: firebaseUser,
				token: state.token,
				role: state.role,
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
			error: null
		}));
	}
});

/** Opens a Google sign-in popup. The onAuthStateChanged listener handles the result. */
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

/** Signs the user out of Firebase. Clears the SWR cache to prevent cross-user data leaks. */
export async function logout(): Promise<void> {
	try {
		clearAllCache();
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

// Auto-refresh token when tab becomes visible again (fixes stale role in other tabs)
if (typeof document !== 'undefined') {
	document.addEventListener('visibilitychange', async () => {
		if (document.visibilityState === 'visible') {
			const currentUser = auth.currentUser;
			if (currentUser) {
				const idTokenResult = await currentUser.getIdTokenResult(true);
				const role = (idTokenResult.claims.role as UserRole) || 'viewer';
				authStore.update((state) => ({
					...state,
					token: idTokenResult.token,
					role
				}));
			}
		}
	});
}
