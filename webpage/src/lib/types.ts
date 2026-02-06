// Shared type definitions for the KSPT application
// These match the Firestore document shapes returned by the API

export interface CAPTEStandard {
	id: string;
	objective_code: string;
	objective_text: string;
	description?: string;
}

export interface CourseObjective {
	Description: string;
	CAPTEStandards: string[];
}

export interface Course {
	id?: string;
	CourseID: string;
	CourseName: string;
	Timeline: string;
	year: number;
	Objectives: CourseObjective[];
}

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
