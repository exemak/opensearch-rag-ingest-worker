# Knowledge base microservice (using opensearch + redis + bullMQ for queues)

This service parses files from S3, stores canonical parsed Markdown back to S3, chunks and embeds content, and indexes chunks into OpenSearch.

For document-style inputs, the parser backend is selected by `DOCUMENT_PARSE_STRATEGY`:
- `bda` uses Amazon Bedrock Data Automation.
- `moterra-marker-server` uses the external Marker HTTP service and replaces Marker markdown image references with Claude-generated text descriptions inline.

For standalone image inputs (`png`, `jpg`, `jpeg`, `gif`, `webp`), ingest bypasses both BDA and Marker and generates the markdown directly from the multimodal image-description model.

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
DOCUMENT_PARSE_STRATEGY=bda
```

Required when `DOCUMENT_PARSE_STRATEGY=bda`:

```env
BDA_PROJECT_ARN=arn:aws:bedrock:...
BDA_PROFILE_ARN=arn:aws:bedrock:...
BDA_RESULTS_TMP_DIR=s3://your-bucket/tmp/bda
```

Required when `DOCUMENT_PARSE_STRATEGY=moterra-marker-server`:

```env
MOTERRA_MARKER_SERVER_URL=http://localhost:8000
BEDROCK_IMAGE_DESCRIPTION_MODEL_ID=eu.amazon.nova-2-lite-v1:0
```

Always required for local OpenSearch docker setup:

```env
OPENSEARCH_INITIAL_ADMIN_PASSWORD=change-me-strong-password
```

Optional:

```env
PARSED_MD_S3_BUCKET=              # default: source bucket
PARSED_MD_S3_PREFIX=              # default: empty
BEDROCK_EMBEDDING_MODEL_ID=       # default: amazon.titan-embed-text-v2:0
EMBEDDING_CONCURRENCY=30          # default: 30
MOTERRA_MARKER_SERVER_POLL_INTERVAL_MS=3000
MOTERRA_MARKER_SERVER_TIMEOUT_MS=1800000
DEV_FORCE_INGEST_EXISTING_MD=false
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

## Marker Strategy Notes

When `DOCUMENT_PARSE_STRATEGY=moterra-marker-server`, ingest does the following:
- uploads the source file to `POST /jobs`
- polls `GET /jobs/{job_id}` until completion
- downloads `GET /jobs/{job_id}/markdown`
- downloads extracted images locally into a temporary directory
- sends those images to the configured multimodal model in Bedrock for text descriptions
- replaces markdown image links like `![](_page_0_Picture_1.jpeg)` inline with `[Image description: ...]`
- deletes the temporary local image files

Direct standalone image uploads do not use this flow; they are described directly with the configured multimodal model.

If a parsed markdown file already exists at `<source-key>.md`, ingest reuses it when it is not older than the source object. Setting `DEV_FORCE_INGEST_EXISTING_MD=true` forces reuse even when that markdown is older than the source file.
