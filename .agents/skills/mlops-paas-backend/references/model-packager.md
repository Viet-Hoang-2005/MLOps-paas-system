# Model Packager

The Model Packager (`services/model-packager/`) packages raw model files into MLflow-compatible container images. It is executed as an on-demand task worker (via Docker SDK locally or an Argo Workflow in production) and does not expose a public HTTP API.

## Core Responsibilities

1. **Identity Invariant:** Operates strictly with `BUILD_ID`.
2. **Model Normalization:**
   - Detects model files: `.pkl`, `.joblib`, `.xgb`, `.pt`, `.pth`, `.h5`, `.keras`.
   - Identifies flavor (`sklearn`, `xgboost`, `pytorch`, `tensorflow`, `keras`) and standardizes into MLflow PyFunc format (`MLmodel`).
3. **Automated Dockerfile Generation:**
   - Automatically selects optimal base image:
     - Scikit-Learn / XGBoost $\rightarrow$ `machine-learning-serving` (FastAPI).
     - PyTorch / TensorFlow $\rightarrow$ `deep-learning-serving` (BentoML).
   - For ZIP packages, reads `requirements.txt` if present and otherwise extracts pip dependencies from `conda.yaml`.
4. **Dual Build Engine:**
   - *Local (`BUILD_ENGINE=docker`):* Uses Docker SDK (`docker-py`) to build image into local Docker daemon.
   - *Production K3s*: Prepares Dockerfile/context, then hands off to the build, push, optional result persistence and notification stages in [Argo execution](../../mlops-paas-deployment/references/argo-execution.md).
5. **Security & Archive Extraction:**
   - Enforces strict Zip/Tar Slip protection (`safe_extract_tar` rejects `..`, absolute paths, and dangerous symlinks).
   - Operates with Presigned S3 URLs; zero AWS credentials inside container.
   - Dependency installation failures must fail the build; never hide pip errors behind shell `|| echo`.
6. **Real-time Log Streaming:** Docker uses the local build log stream; production Workflow pod logs are collected through Alloy/Loki.

Check [security validation](../../../../services/model-packager/src/security.py), [build entry](../../../../services/model-packager/src/tasks.py) and [Transformer dependencies](../../../../services/model-packager/src/mlops_transformer.py). The model and Transformer share a serving environment. Verify accepted version syntax, platform-controlled PyTorch CPU wheel selection and conflicting pins in the final image. Preserve package restrictions on custom code, arbitrary indexes and direct URLs.
