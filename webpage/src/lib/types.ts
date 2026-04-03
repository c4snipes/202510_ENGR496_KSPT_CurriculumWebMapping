/**
 * Shared Type Definitions — Firestore document shapes and API responses
 *
 * These interfaces mirror the Cloud Functions API responses.
 * Keep in sync with functions/index.js and functions/auth.js.
 *
 * Data endpoints (functions/index.js):
 *   GET /capte_standards_v2  → Capte_Standards
 *   GET /courses             → Courses_Objectives
 *   GET /client_mappings     → Client_Mappings
 *
 * Auth & admin endpoints (functions/auth.js):
 *   GET  /auth/me                → current user profile
 *   GET  /admin/users            → Firebase Auth + Users
 *   PUT  /users/:uid/role        → update user role
 *   PUT  /users/:uid/status      → update user status
 *   DELETE /users/:uid           → delete user
 *   GET  /admin/audit-logs       → audit_log
 *   GET  /admin/audit-logs/stats → audit log statistics
 *
 * @module types
 */

// ── Data Types ──

/** A single CAPTE accreditation standard (e.g., "7D1", "7D2") */
export interface CAPTEStandard {
	id: string;
	/** Short code like "7D1" — used as the primary key for mapping lookups */
	objective_code: string;
	/** Full text of the standard requirement */
	objective_text: string;
	description?: string;
	/** Accreditation standards year (e.g., "2024") */
	year?: string;
}

/** A course objective with its linked CAPTE standard codes */
export interface CourseObjective {
	Description: string;
	/** Array of objective_code strings (e.g., ["7D1", "7D2"]) */
	CAPTEStandards: string[];
	BloomsLevel?: string;
}

/** A DPT program course with its objectives and CAPTE mappings */
export interface Course {
	/** Firestore document ID */
	id: string;
	/** Human-readable course code (e.g., "PT 601") */
	CourseID: string;
	CourseName: string;
	Timeline?: string;
	year?: number;
	Objectives: CourseObjective[];
}

/** Admin-curated course-to-standard mapping that overrides Course.Objectives */
export interface ClientMapping {
	id: string;
	CourseID?: string;
	CourseName?: string;
	Objectives: CourseObjective[];
}

// ── Auth Types ──

/** User role enum */
export type UserRole = 'admin' | 'viewer' | null;

/** Auth store state (Svelte writable store) */
export interface AuthState {
	user: unknown;
	token: string | null;
	role: UserRole;
	loading: boolean;
	error: string | null;
}

/** Response from GET /auth/me */
export interface AuthMeResponse {
	uid: string;
	email: string;
	displayName: string;
	role: 'admin' | 'viewer';
	emailVerified: boolean;
}

/** Valid user statuses from PUT /users/:uid/status */
export type UserStatus = 'active' | 'inactive' | 'suspended' | 'pending';

// ── Audit Types ──

/** Audit log entry from GET /admin/audit-logs */
export interface AuditEntry {
	id: string;
	timestamp: string | null;
	userId: string;
	userEmail: string;
	action: 'create' | 'update' | 'delete' | 'role_change' | 'status_change' | 'upload';
	collection: string;
	documentId: string;
	changes?: {
		before: Record<string, unknown>;
		after: Record<string, unknown>;
	};
}

/** Response from GET /admin/audit-logs */
export interface AuditLogsResponse {
	logs: AuditEntry[];
	count: number;
	hasMore: boolean;
}

/** Response from GET /admin/audit-logs/stats */
export interface AuditStatsResponse {
	total: number;
	byAction: Record<string, number>;
	byCollection: Record<string, number>;
	byUser: Record<string, number>;
	recentActivity: {
		id: string;
		action: string;
		collection: string;
		userEmail: string;
		timestamp: string | null;
	}[];
}

/** Compatibility audit response */
export type AuditLogEntry = AuditEntry;

export interface AuditLogResponse {
	success: boolean;
	logs: AuditLogEntry[];
}

// ── AI Mapping Types ──

export interface AiMappingEvidence {
	chunk_id: string;
	quote: string;
}

export interface AiMappingMatchedStandard {
	code: string;
	description: string;
	confidence: 'low' | 'medium' | 'high' | string;
	evidence: AiMappingEvidence[];
	rationale: string;
}

export interface AiMappingReport {
	course: string;
	matched_standards: AiMappingMatchedStandard[];
}

export interface AdminAiMappingUpload {
	id: string;
	fileName: string;
	fileExtension?: string | null;
	mimeType?: string | null;
	sizeBytes?: number | null;
	uploadedAt?: string | null;
	uploadedByEmail?: string | null;
	uploadedByUid?: string | null;
	storagePath?: string | null;
	uploadBucketName?: string | null;
	analysisStatus: string;
	analysisOperationName?: string | null;
	analysisError?: string | null;
	analysisUpdatedAt?: string | null;
	outputPath?: string | null;
	outputUpdatedAt?: string | null;
	reportError?: string | null;
	matchedCount: number;
	report?: AiMappingReport | null;
}

export interface AdminAiMappingResponse {
	success: boolean;
	latestReportId: string | null;
	outputBucketName: string | null;
	outputPrefix: string;
	outputWarning?: string | null;
	uploads: AdminAiMappingUpload[];
}

export interface AdminAiMappingDeleteRerunResult {
	attempted: boolean;
	status: string;
	operationName?: string | null;
	error?: string | null;
	remainingUploads: number;
}

export interface AdminAiMappingDeleteResponse {
	success: boolean;
	id: string;
	deletedSourceObject: boolean;
	deletedSourcePath?: string | null;
	deletedOutputCount: number;
	deletedOutputPaths: string[];
	rerun: AdminAiMappingDeleteRerunResult;
	message: string;
}

export interface AdminAiMappingBatchDeleteResponse {
	success: boolean;
	deletedCount: number;
	deletedIds: string[];
	deletedFiles: Array<{
		id: string;
		fileName: string;
		deletedSourcePath?: string | null;
		deletedOutputCount: number;
	}>;
	deletedOutputCount: number;
	deletedOutputPaths: string[];
	notFoundIds: string[];
	rerun: AdminAiMappingDeleteRerunResult;
	message: string;
}
