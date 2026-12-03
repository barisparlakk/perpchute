# Ripcord risk API — Hugging Face Spaces (Docker SDK, free CPU) or any container host.
# Build from the repo root so the shared fixtures can be copied in:
#   docker build -f risk/Dockerfile -t ripcord-risk .
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    PORT=7860 \
    RIPCORD_FIXTURES_DIR=/app/fixtures

WORKDIR /app
# requirements.txt is generated from uv.lock: uv export --frozen --no-dev --no-emit-project --no-hashes -o requirements.txt
COPY risk/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY risk/ripcord_risk ./ripcord_risk
COPY packages/shared/fixtures ./fixtures
COPY risk/data/sample ./data/sample

# HF Spaces runs as uid 1000 and expects port 7860.
RUN useradd -m -u 1000 app && mkdir -p /app/data/raw && chown -R app /app
USER app
EXPOSE 7860
CMD ["sh", "-c", "uvicorn ripcord_risk.api:app --host 0.0.0.0 --port ${PORT}"]
