FROM python:3.12-slim-bookworm AS builder

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    libpq-dev \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN --mount=type=cache,target=/root/.cache/pip \
    python -m pip install --prefix=/install -r requirements.txt

FROM python:3.12-slim-bookworm

WORKDIR /app

ENV LOG_FORMAT=console \
    LOG_SUMMARY_INTERVAL_SECONDS=60

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    libpq5 libgomp1 \
    && rm -rf /var/lib/apt/lists/*

COPY --from=builder /install /usr/local
COPY src/ ./src/

RUN mkdir -p /models /app/libs

ENV PYTHONPATH=/app/libs:/app
ENV MLOPS_TRANSFORMER_RUNTIME=1
ENV MLOPS_CALIBRATION_RUNTIME=1
ENV MLOPS_INPUT_RULES_RUNTIME=1
# Single-row requests on many-core hosts are about 1000x slower with OpenMP fan-out.
ENV OMP_NUM_THREADS=1
EXPOSE 5001

CMD ["python", "-m", "src.uvicorn_entrypoint", "src.main:app", "--service", "machine-learning-serving", "--port", "5001", "--workers", "2"]
