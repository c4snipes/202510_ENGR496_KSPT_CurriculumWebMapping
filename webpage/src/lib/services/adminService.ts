/**
 * Admin Service — User management API calls
 *
 * Wraps the `/admin/users` and `/Users/:uid/role` Cloud Functions endpoints
 * for listing users, promoting to admin, and demoting to viewer.
 * Used by the AdminManagement and UserManagement components.
 *
 * @module services/adminService
 */
import { fetchFromAPI } from '../api';
import { auth } from '../firebase';

/** A user record as returned by the admin users endpoint */
export interface AdminUser {
	uid: string;
	email: string;
	displayName?: string;
	role: 'admin' | 'viewer';
	status: 'active' | 'inactive';
	emailVerified: boolean;
	disabled: boolean;
	createdAt: string;
	lastSignIn: string | null;
}

export interface UserListResponse {
	success: boolean;
	count: number;
	users: AdminUser[];
}

export interface RoleUpdateResponse {
	success: boolean;
	message: string;
	user: {
		uid: string;
		email: string;
		oldRole: string;
		newRole: string;
	};
}

/**
 * Get all users with admin role
 * @returns Promise resolving to array of admin users
 */
export async function getAdmins(): Promise<AdminUser[]> {
	const response = await fetchFromAPI<UserListResponse>('/admin/users');

	if (!response.success) {
		throw new Error('Failed to fetch users');
	}

	// Filter to only admin users
	return response.users.filter((user) => user.role === 'admin');
}

/**
 * Promote a user to admin role
 * @param uid - User ID to promote
 * @returns Promise resolving to updated user info
 */
export async function promoteToAdmin(uid: string): Promise<RoleUpdateResponse> {
	const response = await fetchFromAPI<RoleUpdateResponse>(`/users/${uid}/role`, {
		method: 'PUT',
		body: JSON.stringify({ role: 'admin' })
	});
	if (!response.success) {
		throw new Error(response.message || 'Failed to promote user');
	}
	await auth.currentUser?.getIdToken(true);
	return response;
}

/**
 * Demote an admin to viewer role
 * @param uid - User ID to demote
 * @returns Promise resolving to updated user info
 */
export async function demoteToViewer(uid: string): Promise<RoleUpdateResponse> {
	const response = await fetchFromAPI<RoleUpdateResponse>(`/users/${uid}/role`, {
		method: 'PUT',
		body: JSON.stringify({ role: 'viewer' })
	});
	if (!response.success) {
		throw new Error(response.message || 'Failed to demote user');
	}
	// Force refresh token so new role takes effect immediately
	await auth.currentUser?.getIdToken(true);
	return response;
}

/**
 * Get all users (not just admins)
 * @returns Promise resolving to array of all users
 */
export async function getAllUsers(): Promise<AdminUser[]> {
	const response = await fetchFromAPI<UserListResponse>('/admin/users');

	if (!response.success) {
		throw new Error('Failed to fetch users');
	}

	return response.users;
}
