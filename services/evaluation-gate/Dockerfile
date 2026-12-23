FROM python:3.12-slim-bookworm

WORKDIR /app
COPY runner.py /app/runner.py

USER 65532:65532

ENTRYPOINT ["python", "/app/runner.py"]
