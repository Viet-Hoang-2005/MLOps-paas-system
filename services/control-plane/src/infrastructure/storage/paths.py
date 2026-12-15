from pathlib import PurePosixPath


def _clean(value):
    return str(value).strip().strip("/")


def project_prefix(tenant_id, project_id):
    return f"users/{_clean(tenant_id)}/models/{_clean(project_id)}"


def dataset_prefix(tenant_id, project_id, dataset_id):
    return f"{project_prefix(tenant_id, project_id)}/datasets/{_clean(dataset_id)}/"


def preview_staging_prefix(tenant_id, project_id, upload_batch_id=None):
    base = f"staging/{project_prefix(tenant_id, project_id)}/preview"
    return f"{base}/{_clean(upload_batch_id)}/" if upload_batch_id else f"{base}/"


def preview_committed_prefix(tenant_id, project_id, commit_token=None):
    base = f"{project_prefix(tenant_id, project_id)}/preview/committed"
    return f"{base}/{_clean(commit_token)}/" if commit_token else f"{base}/"


def build_input_prefix(tenant_id, project_id, build_id, kind):
    if kind not in {
        "source_artifact",
        "source_code",
        "reference_data",
        "training_output",
        "label_mapping",
        "metrics",
        "params",
        "model_insights",
        "feature_importance",
        "input_schema",
        "transformer",
        "calibration",
    }:
        raise ValueError("Unsupported build input kind")
    return f"{project_prefix(tenant_id, project_id)}/builds/{_clean(build_id)}/inputs/{kind}/"


def build_prefix(tenant_id, project_id, build_id):
    return f"{project_prefix(tenant_id, project_id)}/builds/{_clean(build_id)}"


def build_result_key(tenant_id, project_id, build_id):
    return f"{build_prefix(tenant_id, project_id, build_id)}/artifacts/build-result.json"


def training_job_prefix(tenant_id, project_id, job_id):
    return f"{project_prefix(tenant_id, project_id)}/training/jobs/{_clean(job_id)}"


def tenant_training_job_prefix(tenant_id, job_id):
    return f"users/{_clean(tenant_id)}/training/jobs/{_clean(job_id)}"


def training_input_key(tenant_id, project_id, job_id, kind, relative_path):
    if kind not in {"code", "data"}:
        raise ValueError("Training input kind must be code or data")
    path = PurePosixPath(relative_path)
    if path.is_absolute() or ".." in path.parts:
        raise ValueError("Unsafe relative path")
    return f"{training_job_prefix(tenant_id, project_id, job_id)}/input/{kind}/{path.as_posix()}"


def training_output_prefix(tenant_id, project_id, job_id):
    return f"{training_job_prefix(tenant_id, project_id, job_id)}/output/"


def training_mlflow_prefix(tenant_id, project_id, job_id):
    return f"{training_job_prefix(tenant_id, project_id, job_id)}/mlflow/"


def training_mlflow_artifacts_prefix(tenant_id, project_id, job_id):
    return f"{training_mlflow_prefix(tenant_id, project_id, job_id)}artifacts/"


def version_prefix(tenant_id, project_id, version_id):
    return f"{project_prefix(tenant_id, project_id)}/versions/{_clean(version_id)}"


def drift_run_prefix(tenant_id, project_id, monitor_id, run_id):
    return f"{project_prefix(tenant_id, project_id)}/drift/{_clean(monitor_id)}/{_clean(run_id)}/"
