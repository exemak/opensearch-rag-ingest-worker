export type S3Location = {
  bucketName: string;
  keyPrefix: string;
};

export type AccessControl = {
  isPublic: boolean;
  allowedGroups: string[];
  allowedUsers: string[];
};

export type DocumentParseStrategy = 'bda' | 'moterra-marker-server';

export type BdaJobMetadata = {
  job_id?: string;
  job_status?: string;
  output_metadata?: Array<{
    asset_id?: number;
    asset_input_path?: { s3_bucket?: string; s3_key?: string };
    segment_metadata?: Array<{
      standard_output_path?: string;
    }>;
  }>;
};

export type BdaStandardOutput = {
  metadata?: {
    semantic_modality?: string;
    s3_bucket?: string;
    s3_key?: string;
    file_type?: string;
    number_of_pages?: number;
  };
  document?: {
    representation?: {
      markdown?: string;
      text?: string;
    };
    summary?: string;
    description?: string;
  };
  pages?: Array<{
    page_index?: number;
    representation?: { markdown?: string; text?: string };
  }>;
  image?: {
    summary?: string;
    text_lines?: Array<{
      id?: string;
      text?: string;
      confidence?: number;
    }>;
  };
};

export type MarkerServerJobStatus =
  | 'queued'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'expired';

export type MarkerServerArtifact = {
  artifact_name: string;
  path: string;
  size_bytes?: number;
};

export type MarkerServerImageArtifact = MarkerServerArtifact & {
  name: string;
};

export type MarkerServerManifest = {
  source?: {
    filename?: string;
    size_bytes?: number;
  };
  markdown?: MarkerServerArtifact;
  images?: MarkerServerImageArtifact[];
  device?: {
    device_mode?: string;
    cuda_available?: boolean;
    device_name?: string;
  };
};

export type MarkerServerJobView = {
  job_id: string;
  status: MarkerServerJobStatus;
  created_at?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  expires_at?: string | null;
  error?: string | null;
  manifest?: MarkerServerManifest | null;
};

export type IngestedChunkDocument = {
  chunkId: string;
  documentId: string;
  chunkIndex: number;
  contentText: string;
  startChar: number;
  endChar: number;
  embedding: number[];
  sourceBucket?: string;
  sourceKey?: string;
  knowledgeBaseId?: string;
  parsedKey?: string;
  accessControl?: AccessControl;
};

export type BedrockDataAutomationFinalStatus =
  | 'Success'
  | 'ServiceError'
  | 'ClientError';
export type BedrockDataAutomationNonFinalStatus = 'Created' | 'InProgress';
export type BedrockDataAutomationStatus =
  | BedrockDataAutomationFinalStatus
  | BedrockDataAutomationNonFinalStatus;
