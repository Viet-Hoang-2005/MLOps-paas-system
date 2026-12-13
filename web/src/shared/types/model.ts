export type ModelFlavor = "sklearn" | "xgboost" | "pytorch" | "tensorflow";
export type ModelArtifactFormat = "raw" | "mlflow_zip";
export type BuildStatus =
  "pending" | "queued" | "building" | "ready" | "failed" | "cancelled";
export type BuildRegistrationStatus =
  "unregistered" | "registering" | "registered" | "failed";
export type DeploymentStatus =
  "pending" | "deploying" | "succeeded" | "failed" | "stopped" | "unconfirmed";
