/**
 * Shared Type Definitions — Firestore document shapes
 *
 * These interfaces mirror the Firestore collections returned by the
 * Cloud Functions API. Keep them in sync with functions/index.js.
 *
 * Collections:
 *   capte_standards  → Capte_Standards
 *   courses & objectives        → Courses_Objectives
 *   client_mappings  → ClientMapping
 *   audit_logs       → audit_log
 *
 * @module types
 */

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
}

/** A DPT program course with its objectives and CAPTE mappings */
export interface Course {
	/** Firestore document ID (auto-generated) */
	id?: string;
	/** Human-readable course code (e.g., "PT 601") */
	CourseID: string;
	CourseName: string;
	Timeline: string;
	year: number;
	Objectives: CourseObjective[];
}

/** Admin-curated course→standard mapping that overrides Course.Objectives */
export interface ClientMapping {
	id: string;
	CourseID?: string;
	CourseName?: string;
	Objectives: CourseObjective[];
}
export interface AuditLogEntry {
	id: string;
	timestamp: string;
	user: string;
	action: 'create' | 'update' | 'delete' | 'role_change';
	collection: string;
	documentId: string;
	before?: Record<string, unknown>;
	after?: Record<string, unknown>;
}

export interface AuditLogResponse {
	success: boolean;
	logs: AuditLogEntry[];
}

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
