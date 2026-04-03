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
	set_id?: string | null;
	set_name?: string | null;
	set_year?: string | null;
}

export interface CAPTEStandardsSet {
	id: string;
	set_name?: string | null;
	set_year?: string | null;
	source_type?: string | null;
	source_file_name?: string | null;
	standard_count?: number | null;
	is_active?: boolean;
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
	Year?: number | null;
	year?: number | null;
	Objectives: CourseObjective[];
}

/** Admin-curated course→standard mapping that overrides Course.Objectives */
export interface ClientMapping {
	id: string;
	CourseID?: string;
	CourseName?: string;
	Year?: number | null;
	year?: number | null;
	Objectives: CourseObjective[];
}

export interface ClientSyllabyObjective extends CourseObjective {
	matched_standard?: AiMappingMatchedStandard;
}

export interface ClientSyllabyMapping {
	id: string;
	CourseID?: string;
	SectionID?: string | null;
	CourseName?: string | null;
	Timeline?: string | null;
	Year?: number | null;
	year?: number | null;
	semester?: string | null;
	Objectives: ClientSyllabyObjective[];
	matched_standards?: AiMappingMatchedStandard[];
	review_status?: string;
	mapping_source?: string;
	source_approval_id?: string;
	source_upload_id?: string;
	source_course?: string | null;
	source_output_path?: string | null;
	source_output_updated_at?: string | null;
	uploaded_by_email?: string | null;
	uploaded_by_uid?: string | null;
	uploaded_at?: string | null;
	created_at?: string | null;
	created_by?: string | null;
	updated_at?: string | null;
	updated_by?: string | null;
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

export interface AdminAiMappingChunkDetail {
	chunkId: string;
	page: number | null;
	pageLabel: string;
	text: string | null;
}

export interface AdminAiMappingChunkResponse {
	success: boolean;
	uploadId: string;
	supported: boolean;
	message?: string | null;
	chunks: AdminAiMappingChunkDetail[];
}

export type AdminAiMappingSourcePreviewViewerType =
	| 'pdf'
	| 'html'
	| 'text'
	| 'csv'
	| 'unsupported';

export interface AdminAiMappingSourcePreviewResponse {
	success: boolean;
	uploadId: string;
	fileName: string;
	extension: string;
	mimeType: string;
	viewerType: AdminAiMappingSourcePreviewViewerType;
	html?: string | null;
	text?: string | null;
	message?: string | null;
}

export type AdminAiMappingEditableEditorType = 'text' | 'unsupported';

export interface AdminAiMappingEditableResponse {
	success: boolean;
	uploadId: string;
	fileName: string;
	sourceExtension: string;
	editable: boolean;
	editorType: AdminAiMappingEditableEditorType;
	text?: string | null;
	message?: string | null;
	hasSavedCopy: boolean;
	updatedAt?: string | null;
	updatedBy?: string | null;
	analysisSourceMode?: string | null;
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
	year?: number | null;
	matched_standards: AiMappingMatchedStandard[];
}

export interface AdminAiMappingApproval {
	id: string;
	uploadId: string;
	course: string | null;
	courseId?: string | null;
	sectionId?: string | null;
	courseName?: string | null;
	year?: number | null;
	semester?: string | null;
	reviewStatus: 'pending' | 'approved' | 'denied' | string;
	matchedStandards: AiMappingMatchedStandard[];
	originalMatchedStandards: AiMappingMatchedStandard[];
	sourceOutputPath?: string | null;
	sourceOutputUpdatedAt?: string | null;
	createdAt?: string | null;
	createdBy?: string | null;
	updatedAt?: string | null;
	updatedBy?: string | null;
	reviewedAt?: string | null;
	reviewedBy?: string | null;
	approvedAt?: string | null;
	approvedBy?: string | null;
	deniedAt?: string | null;
	deniedBy?: string | null;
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
	approval?: AdminAiMappingApproval | null;
	approvalError?: string | null;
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

export interface AdminAiMappingAnalysisResult {
	status: string;
	operationName?: string | null;
	error?: string | null;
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

export interface AdminAiMappingApprovalMutationResponse {
	success: boolean;
	message: string;
	approval: AdminAiMappingApproval;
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

export interface AdminAiMappingReplaceResponse {
	success: boolean;
	id: string;
	storagePath: string;
	bucket: string;
	sizeBytes: number;
	deletedOutputCount: number;
	deletedOutputPaths: string[];
	analysis: AdminAiMappingAnalysisResult;
	message: string;
}

export interface AdminAiMappingRerunResponse {
	success: boolean;
	id: string;
	deletedOutputCount: number;
	deletedOutputPaths: string[];
	analysis: AdminAiMappingAnalysisResult;
	message: string;
}

export interface AdminAiMappingRerunEditedResponse {
	success: boolean;
	id: string;
	analysisStoragePath: string;
	deletedOutputCount: number;
	deletedOutputPaths: string[];
	analysis: AdminAiMappingAnalysisResult;
	message: string;
}

export interface AdminAiMappingPromoteEditedResponse {
	success: boolean;
	id: string;
	fileName: string;
	storagePath: string;
	bucket: string;
	sizeBytes: number;
	deletedOutputCount: number;
	deletedOutputPaths: string[];
	analysis: AdminAiMappingAnalysisResult;
	message: string;
}

export interface AdminAiMappingPreviewMapping {
	source: string;
	reviewStatus?: string | null;
	course: string | null;
	matchedStandards: AiMappingMatchedStandard[];
	updatedAt?: string | null;
	outputPath?: string | null;
}

export interface AdminAiMappingPreviewDifference {
	code: string;
	status: 'added' | 'removed' | 'changed' | 'unchanged' | string;
	current?: AiMappingMatchedStandard | null;
	draft?: AiMappingMatchedStandard | null;
}

export interface AdminAiMappingPreviewSummary {
	added: number;
	removed: number;
	changed: number;
	unchanged: number;
}

export interface AdminAiMappingPreviewEditedResponse {
	success: boolean;
	id: string;
	previewAnalysisStoragePath: string;
	deletedPreviewOutputCount: number;
	deletedPreviewOutputPaths: string[];
	analysis: AdminAiMappingAnalysisResult;
	message: string;
}

export interface AdminAiMappingPreviewStateResponse {
	success: boolean;
	uploadId: string;
	status: string;
	operationName?: string | null;
	error?: string | null;
	updatedAt?: string | null;
	previewOutputPath?: string | null;
	currentMapping: AdminAiMappingPreviewMapping | null;
	draftMapping: AdminAiMappingPreviewMapping | null;
	differences: AdminAiMappingPreviewDifference[];
	summary: AdminAiMappingPreviewSummary;
	message?: string | null;
}
