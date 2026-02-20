Necessary vars:

AWS_REGION="eu-central-1"
OPENSEARCH_URL=http://localhost:9200
OPENSEARCH_INDEX=knowledge_chunks
BDA_PROJECT_ARN=arn:aws:bedrock:eu-central-1:471112877650:data-automation-project/58cbabc75b33
BDA_PROFILE_ARN=arn:aws:bedrock:eu-central-1:471112877650:data-automation-profile/eu.data-automation-v1
BDA_RESULTS_TMP_DIR=s3://test-retrieval-env/parsed-output


Optional vars:
PARSED_MD_S3_BUCKET (default: source bucket)
PARSED_MD_S3_PREFIX (default: empty)
BEDROCK_EMBEDDING_MODEL_ID (default: amazon.titan-embed-text-v2)
EMBEDDING_CONCURRENCY (default: 30)
REDIS_URL (default: redis://127.0.0.1:6379)
INGEST_QUEUE_NAME (default: ingest-jobs)
INGEST_WORKER_CONCURRENCY (default: 2)
INGEST_JOB_ATTEMPTS (default: 3)
INGEST_JOB_BACKOFF_MS (default: 5000)
KNOWLEDGE_BASE_ID (default: main)