/**
 * User Manual Service
 *
 * Manages the user manual PDF stored in Firebase Storage at:
 *   admin_uploads/user_manual/<timestamp>_<filename>.pdf
 *
 * Version history is fully preserved — all uploaded files are kept.
 * The "active" manual is tracked via a Firestore document:
 *   Admin_Uploads / user_manual_config  →  { activeFile, updatedAt }
 *
 * Public API:
 *  - getUserManualUrl()        — download URL of the currently active manual
 *  - listUserManualFiles()     — all uploaded files + which is active
 *  - uploadUserManual()        — upload new PDF (becomes active automatically)
 *  - setActiveManual()         — promote any existing file to active
 *  - deleteUserManualFile()    — permanently remove a file from Storage
 *
 * @module services/userManualService
 */

import {
	ref,
	listAll,
	getDownloadURL,
	uploadBytesResumable,
	deleteObject,
	type StorageReference,
	type UploadTask
} from 'firebase/storage';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { storage, db } from '$lib/firebase';

// ── Constants ──────────────────────────────────────────────────────────────
const USER_MANUAL_FOLDER = 'admin_uploads/user_manual';
const CONFIG_COLLECTION = 'Admin_Uploads';
const CONFIG_DOC_ID = 'user_manual_config';

// ── Types ──────────────────────────────────────────────────────────────────
export interface UserManualFile {
	/** Display filename (without the timestamp prefix) */
	name: string;
	/** Full Storage path including timestamp prefix */
	storageName: string;
	ref: StorageReference;
	downloadUrl: string;
	/** ISO string extracted from the timestamp prefix, or null if unavailable */
	uploadedAt: string | null;
	isActive: boolean;
}

// ── Internal helpers ───────────────────────────────────────────────────────

/** Read the active file name from Firestore. Returns null when none is set. */
async function getActiveFileName(): Promise<string | null> {
	try {
		const configRef = doc(db, CONFIG_COLLECTION, CONFIG_DOC_ID);
		const snap = await getDoc(configRef);
		if (!snap.exists()) return null;
		return (snap.data()?.activeFile as string) ?? null;
	} catch (err) {
		console.error('[UserManualService] Failed to read config doc:', err);
		return null;
	}
}

/** Persist the active file name to Firestore. */
async function saveActiveFileName(storageName: string): Promise<void> {
	const configRef = doc(db, CONFIG_COLLECTION, CONFIG_DOC_ID);
	await setDoc(configRef, { activeFile: storageName, updatedAt: serverTimestamp() }, { merge: true });
}

/**
 * Build a Storage file name that embeds an ISO timestamp prefix so files sort
 * chronologically and original names are preserved.
 *
 *   "2026-04-03T16-45-00Z_user_manual_v2.pdf"
 */
function buildStorageName(originalName: string): string {
	const ts = new Date().toISOString().replace(/[:.]/g, '-').replace('Z', 'Z');
	return `${ts}_${originalName}`;
}

/**
 * Extract an ISO timestamp string from a storage file name that was created
 * by `buildStorageName`.  Returns null if the name doesn't match.
 */
function extractUploadedAt(storageName: string): string | null {
	// Pattern: "2026-04-03T16-45-00-000Z_<rest>"
	const m = storageName.match(/^(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d+Z)_/);
	if (!m) return null;
	// Convert back to a valid ISO string: replace hyphens in the time part
	return m[1].replace(/T(\d{2})-(\d{2})-(\d{2})-(\d+)Z/, 'T$1:$2:$3.$4Z');
}

/** Strip the timestamp prefix to get a human-readable display name. */
function displayName(storageName: string): string {
	const m = storageName.match(/^\d{4}-\d{2}-\d{2}T[\d\-]+Z_(.+)$/);
	return m ? m[1] : storageName;
}

// ── Public API ─────────────────────────────────────────────────────────────

/**
 * Retrieve the HTTPS download URL of the currently active user manual.
 * Returns null when no manual has been uploaded / activated yet.
 */
export async function getUserManualUrl(): Promise<string | null> {
	try {
		const activeFile = await getActiveFileName();

		if (!activeFile) {
			// Fallback: if config doc missing but files exist, use the most recent file
			const folderRef = ref(storage, USER_MANUAL_FOLDER);
			const result = await listAll(folderRef);
			if (result.items.length === 0) return null;
			// Sort by name (timestamp prefix ensures chronological order)
			const sorted = [...result.items].sort((a, b) => b.name.localeCompare(a.name));
			return getDownloadURL(sorted[0]);
		}

		const fileRef = ref(storage, `${USER_MANUAL_FOLDER}/${activeFile}`);
		return await getDownloadURL(fileRef);
	} catch (err: any) {
		if (err?.code === 'storage/object-not-found') return null;
		console.error('[UserManualService] Failed to fetch user manual URL:', err);
		throw err;
	}
}

/**
 * List every file in the user manual folder, newest first.
 * Each item includes an `isActive` flag based on the Firestore config.
 */
export async function listUserManualFiles(): Promise<UserManualFile[]> {
	try {
		const [activeFile, listResult] = await Promise.all([
			getActiveFileName(),
			listAll(ref(storage, USER_MANUAL_FOLDER))
		]);

		if (listResult.items.length === 0) return [];

		const files = await Promise.all(
			listResult.items.map(async (item) => ({
				storageName: item.name,
				name: displayName(item.name),
				ref: item,
				downloadUrl: await getDownloadURL(item),
				uploadedAt: extractUploadedAt(item.name),
				isActive: item.name === activeFile
			}))
		);

		// Sort newest first (timestamp prefix ensures this)
		return files.sort((a, b) => b.storageName.localeCompare(a.storageName));
	} catch (err: any) {
		if (err?.code === 'storage/object-not-found') return [];
		console.error('[UserManualService] Failed to list manual files:', err);
		throw err;
	}
}

/**
 * Upload a new user manual PDF.
 * - Stores at `admin_uploads/user_manual/<timestamp>_<filename>`
 * - Automatically sets the uploaded file as the active manual
 *
 * @param file       — File object (must be a PDF)
 * @param onProgress — Optional 0–100 progress callback
 * @returns Download URL of the newly uploaded file
 */
export async function uploadUserManual(
	file: File,
	onProgress?: (progress: number) => void
): Promise<string> {
	const storageName = buildStorageName(file.name);
	const fileRef = ref(storage, `${USER_MANUAL_FOLDER}/${storageName}`);

	const uploadTask: UploadTask = uploadBytesResumable(fileRef, file, {
		contentType: file.type || 'application/pdf',
		customMetadata: { uploadedAt: new Date().toISOString() }
	});

	return new Promise((resolve, reject) => {
		uploadTask.on(
			'state_changed',
			(snapshot) => {
				const pct = (snapshot.bytesTransferred / snapshot.totalBytes) * 100;
				onProgress?.(Math.round(pct));
			},
			(error) => {
				console.error('[UserManualService] Upload failed:', error);
				reject(error);
			},
			async () => {
				try {
					const url = await getDownloadURL(uploadTask.snapshot.ref);
					// Persist this file as the new active manual
					await saveActiveFileName(storageName);
					resolve(url);
				} catch (err) {
					reject(err);
				}
			}
		);
	});
}

/**
 * Promote an existing file to be the active user manual.
 * Updates the Firestore config doc without touching Storage.
 *
 * @param storageName — The full storage filename (e.g. "2026-04-03T…Z_manual.pdf")
 */
export async function setActiveManual(storageName: string): Promise<void> {
	await saveActiveFileName(storageName);
}

/**
 * Permanently delete a user manual file from Storage.
 * If the deleted file was the active one, the config doc is cleared.
 *
 * @param file — A UserManualFile returned by listUserManualFiles()
 */
export async function deleteUserManualFile(file: UserManualFile): Promise<void> {
	await deleteObject(file.ref);

	if (file.isActive) {
		// Clear the active pointer in Firestore so the fallback logic takes over
		const configRef = doc(db, CONFIG_COLLECTION, CONFIG_DOC_ID);
		await setDoc(configRef, { activeFile: null, updatedAt: serverTimestamp() }, { merge: true });
	}
}
