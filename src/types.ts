export type S3Location = {
  bucketName: string;
  keyPrefix: string;
};

export type AccessControl = {
  isPublic: boolean;
  allowedGroups: string[];
  allowedUsers: string[];
};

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
