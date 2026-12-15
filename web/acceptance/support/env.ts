import { resolve } from "node:path";

// Playwright runs from web/, so paths hang off the working directory.
const REPO = resolve(process.cwd(), "..");

export const API = "http://localhost:8000";
export const WEB = "http://localhost:5173";
export const CONTROL_PLANE = "encantado-control-plane-1";
export const DATA_DIR = resolve(
  process.env.ACCEPTANCE_OUTPUT ?? resolve(REPO, "data/acceptance"),
);
export const MODEL_DIR = resolve(REPO, "models/bank-marketing-hgb");
export const MODEL_SERVER = "http://localhost:5001";
