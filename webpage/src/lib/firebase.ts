/**
 * Firebase Initialization
 *
 * Configures the Firebase app, Auth provider, and Google sign-in.
 * Reads credentials from SvelteKit public env vars (PUBLIC_FIREBASE_*).
 * In development mode, connects to the Auth emulator for local testing.
 *
 * @module firebase
 */
import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
	getAuth,
	type Auth,
	GoogleAuthProvider,
	connectAuthEmulator,
	signInWithEmailAndPassword
} from 'firebase/auth';
import { getStorage, connectStorageEmulator, type FirebaseStorage } from 'firebase/storage';
import { getFirestore, connectFirestoreEmulator, type Firestore } from 'firebase/firestore';
import { env } from '$env/dynamic/public';

const USE_FIREBASE_EMULATORS =
	String(env.PUBLIC_USE_FIREBASE_EMULATORS || '')
		.trim()
		.toLowerCase() === 'true' || env.PUBLIC_USE_FIREBASE_EMULATORS === '1';

// Public Firebase config — these are NOT secrets; they ship to every browser.
// Env vars override when set (e.g. in CI or for a custom Firebase project).
const firebaseConfig = {
	apiKey: env.PUBLIC_FIREBASE_API_KEY || 'AIzaSyCOnj38Tt7gOjSfNxtCfJ5PKi4SZdTKDo8',
	authDomain: USE_FIREBASE_EMULATORS
		? 'localhost'
		: env.PUBLIC_FIREBASE_AUTH_DOMAIN || 'engr49x-kspt.firebaseapp.com',
	projectId: env.PUBLIC_FIREBASE_PROJECT_ID || 'engr49x-kspt',
	storageBucket: env.PUBLIC_FIREBASE_STORAGE_BUCKET || 'engr49x-kspt.firebasestorage.app'
};

// Validate configuration
if (!firebaseConfig.apiKey || !firebaseConfig.authDomain || !firebaseConfig.projectId) {
	throw new Error(
		'Missing Firebase configuration. Set webpage/.env.local with PUBLIC_FIREBASE_API_KEY, PUBLIC_FIREBASE_AUTH_DOMAIN, and PUBLIC_FIREBASE_PROJECT_ID.'
	);
}
// Log configuration in development
if (import.meta.env.DEV) {
	console.log('[Firebase] Project ID:', firebaseConfig.projectId);
	console.log('[Firebase] Emulator mode:', USE_FIREBASE_EMULATORS ? 'enabled' : 'disabled');
}

// Reuse the existing app during local HMR to avoid duplicate-app crashes.
export const app: FirebaseApp = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth: Auth = getAuth(app);
export const storage: FirebaseStorage = getStorage(app);
export const db: Firestore = getFirestore(app);
export const googleProvider = new GoogleAuthProvider();

if (USE_FIREBASE_EMULATORS) {
	connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
	connectFirestoreEmulator(db, '127.0.0.1', 8082);
	connectStorageEmulator(storage, '127.0.0.1', 9199);
} else if (env.PUBLIC_AUTH_EMULATOR_URL) {
	connectAuthEmulator(auth, env.PUBLIC_AUTH_EMULATOR_URL, { disableWarnings: true });
}

// Expose email/password sign-in for E2E tests when running against emulator
if (typeof window !== 'undefined' && (import.meta.env.DEV || env.PUBLIC_AUTH_EMULATOR_URL)) {
	(window as any).__e2e_signIn = (email: string, password: string) =>
		signInWithEmailAndPassword(auth, email, password);
}
