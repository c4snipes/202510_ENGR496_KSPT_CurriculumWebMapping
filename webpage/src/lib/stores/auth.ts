// webpage/src/lib/stores/auth.ts
import { writable, derived } from 'svelte/store';
import {
	onAuthStateChanged,
	signInWithPopup,
	signOut as firebaseSignOut,
	type User
} from 'firebase/auth';
import { auth, googleProvider } from '../firebase';
import { logger } from '../utils/logger';

export type UserRole = 'admin' | 'viewer' | null;

export interface AuthState {
	user: User | null;
	token: string | null;
	role: UserRole;      // comes from backend (Firestore Users)
	loading: boolean;
	error: string | null;
}

const API_BASE = 'https://us-central1-engr49x-kspt.cloudfunctions.net/api';

const initialState: AuthState = {
	user: null,
	token: null,
	role: null,
	loading: true,
	error: null
};

export const authStore = writable<AuthState>(initialState);

async function fetchRoleFromBackend(token: string): Promise<UserRole> {
	const res = await fetch(`${API_BASE}/auth/me`, {
		method: 'GET',
		headers: { Authorization: `Bearer ${token}` }
	});

	if (res.status === 403) return null;
	if (!res.ok) throw new Error(`Failed to fetch role: ${res.status}`);

	const data = (await res.json()) as { role?: UserRole };
	return data.role === 'admin' || data.role === 'viewer' ? data.role : null;
}

onAuthStateChanged(auth, async (firebaseUser) => {
	if (!firebaseUser) {
		authStore.set({ user: null, token: null, role: null, loading: false, error: null });
		return;
	}

	try {
		const token = await firebaseUser.getIdToken(true);
		const role = await fetchRoleFromBackend(token);

		// Closed site: if user not in Firestore Users collection, deny access
		if (!role) {
			await firebaseSignOut(auth);
			authStore.set({
				user: null,
				token: null,
				role: null,
				loading: false,
				error: 'Access not permitted. Contact an administrator.'
			});
			return;
		}

		authStore.set({ user: firebaseUser, token, role, loading: false, error: null });
	} catch (error) {
		logger.error('Auth init error:', error);
		authStore.set({
			user: null,
			token: null,
			role: null,
			loading: false,
			error: 'Failed to retrieve authentication / role.'
		});
	}
});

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
				errorMessage = 'Network error. Check your connection.';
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

export async function logout(): Promise<void> {
	try {
		await firebaseSignOut(auth);
	} catch (error) {
		logger.error('Sign out error:', error);
		authStore.update((state) => ({ ...state, error: 'Failed to sign out' }));
	}
}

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

export const isAuthenticated = derived(authStore, ($a) => $a.user !== null);
export const canEdit = derived(authStore, ($a) => $a.role === 'admin');
export const canDelete = derived(authStore, ($a) => $a.role === 'admin');
