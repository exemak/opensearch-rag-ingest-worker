# Knowledge base microservice (using opensearch + redis + bullMQ for queues)

This service parses files from S3, stores canonical parsed Markdown back to S3, chunks and embeds content, and indexes chunks into OpenSearch.

The repository also includes a standalone Python `marker-worker` service under [`marker-worker`](./marker-worker) that can parse documents with the `marker` project and cache parse artifacts in S3.

It supports queue operations:
- `ingest`
- `delete`
- `updateAcl`
- `moveKnowledgeBase`

## Run

Build:

```bash
npm run build
```

Start worker:

```bash
npm run queue:server
```

Enqueue jobs (examples):

```bash
node dist/queue-cli.js ingest s3://bucket/key.pdf main true
node dist/queue-cli.js delete s3://bucket/key.pdf main
node dist/queue-cli.js updateAcl s3://bucket/key.pdf main false user1,user2 groupA,groupB
node dist/queue-cli.js moveKnowledgeBase s3://bucket/key.pdf main finance
```

Docker Compose:

```bash
docker compose up --build -d
```

`marker-worker` will be available on `http://localhost:8001`.

## Environment Variables

Required:

```env
AWS_REGION=eu-central-1
OPENSEARCH_URL=http://localhost:9200
OPENSEARCH_INDEX=knowledge_chunks
BDA_PROJECT_ARN=arn:aws:bedrock:...
BDA_PROFILE_ARN=arn:aws:bedrock:...
BDA_RESULTS_TMP_DIR=s3://your-bucket/tmp/bda
OPENSEARCH_INITIAL_ADMIN_PASSWORD=change-me-strong-password
```

Optional:

```env
PARSED_MD_S3_BUCKET=              # default: source bucket
PARSED_MD_S3_PREFIX=              # default: empty
BEDROCK_EMBEDDING_MODEL_ID=       # default: amazon.titan-embed-text-v2:0
EMBEDDING_CONCURRENCY=30          # default: 30
REDIS_URL=redis://127.0.0.1:6379  # default
INGEST_QUEUE_NAME=ingest-jobs     # default
INGEST_WORKER_CONCURRENCY=2       # default
INGEST_JOB_ATTEMPTS=3             # default
INGEST_JOB_BACKOFF_MS=5000        # default
KNOWLEDGE_BASE_ID=main            # default for CLI if not passed as arg
MARKER_QUEUE_WORKERS=1
MARKER_JOB_TTL_SECONDS=86400
MARKER_TIMEOUT_SECONDS=3600
TORCH_DEVICE=cpu
```
