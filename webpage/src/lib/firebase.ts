/**
 * Firebase Initialization
 *
 * Configures the Firebase app, Auth provider, and Google sign-in.
 * Reads credentials from SvelteKit public env vars (PUBLIC_FIREBASE_*).
 * In development mode, connects to the Auth emulator for local testing.
 *
 * @module firebase
 */
import { initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth, GoogleAuthProvider, connectAuthEmulator } from 'firebase/auth';
import { env } from '$env/dynamic/public';

const firebaseConfig = {
	apiKey: env.PUBLIC_FIREBASE_API_KEY,
	authDomain: env.PUBLIC_FIREBASE_AUTH_DOMAIN,
	projectId: env.PUBLIC_FIREBASE_PROJECT_ID
};

// Validate configuration
if (!firebaseConfig.apiKey || !firebaseConfig.authDomain || !firebaseConfig.projectId) {
	throw new Error('Missing Firebase configuration. Run: npm run fetch-secrets');
}

// Log configuration in development
if (import.meta.env.DEV) {
	console.log('[Firebase] Project ID:', firebaseConfig.projectId);
}

// Initialize Firebase
export const app: FirebaseApp = initializeApp(firebaseConfig);
export const auth: Auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

if (import.meta.env.DEV) {
	connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
}
