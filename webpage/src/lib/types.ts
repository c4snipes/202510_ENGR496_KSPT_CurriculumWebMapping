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
