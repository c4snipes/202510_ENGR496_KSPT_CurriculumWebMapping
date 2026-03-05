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

/** A single entry in the admin audit log */
export interface AuditLogEntry {
	id: string;
	timestamp: string;
	/** Email of the admin who performed the action */
	user: string;
	action: 'create' | 'update' | 'delete' | 'role_change';
	/** Firestore collection that was modified */
	collection: string;
	documentId: string;
	before?: Record<string, unknown>;
	after?: Record<string, unknown>;
}

/** API response wrapper for audit log queries */
export interface AuditLogResponse {
	success: boolean;
	logs: AuditLogEntry[];
}
