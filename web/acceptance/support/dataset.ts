import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect } from "@playwright/test";
import type { Api } from "./api";
import { MODEL_DIR } from "./env";
import { bankSample } from "./model";

interface Dataset {
  id: string;
  version: number;
  state: string;
  upload: { url: string };
}

export async function uploadDataset(
  api: Api,
  project: string,
  version: string,
  run: string,
  account: "A" | "B",
) {
  const csv = Buffer.from(bankSample(account, ";"));
  const sha256 = createHash("sha256").update(csv).digest("hex");
  const path = `/api/projects/${project}/datasets/`;
  const headers = () => ({ "Idempotency-Key": randomUUID() });
  const created = await api.call(
    "POST",
    `${path}uploads/?version_id=${version}`,
    {
      file_name: `bank-${run}-${project.slice(0, 8)}.csv`,
      size_bytes: csv.length,
      sha256,
    },
    headers(),
  );
  if (
    created.status === 403 &&
    (created.json as { code?: string })?.code === "feature_blocked"
  )
    return;
  expect(created.status, "Start dataset upload").toBe(201);
  const dataset = created.json as Dataset;
  const target = new URL(dataset.upload.url);
  expect(
    ["localhost", "127.0.0.1"].includes(target.hostname),
    "MinIO upload stays local",
  ).toBe(true);
  const stored = await fetch(target, {
    method: "PUT",
    body: new Uint8Array(csv),
    redirect: "error",
  });
  expect(stored.ok, `MinIO upload HTTP ${stored.status}`).toBe(true);
  const detail = `${path}${dataset.id}/`;
  const completed = await api.call(
    "POST",
    `${detail}complete/`,
    { sha256 },
    headers(),
  );
  expect(completed.status, "Freeze dataset").toBe(200);
  expect((completed.json as Dataset).state).toBe("validating");
  const document = JSON.parse(
    readFileSync(
      resolve(
        MODEL_DIR,
        "../../services/control-plane/src/common/contracts/examples/v1/valid/dataset.bank-marketing-hgb.json",
      ),
      "utf8",
    ),
  );
  document.source.upload_session_id = dataset.id;
  // These seeds put both labels in each account's small calibration split.
  for (const split of document.splits)
    split.rule.hash_split.seed = account === "A" ? 446 : 447;
  const mapped = await api.call(
    "PUT",
    `${detail}mapping/`,
    {
      expected_version: (completed.json as Dataset).version,
      document,
    },
    headers(),
  );
  expect(mapped.status, "Apply dataset mapping").toBe(200);
  await expect
    .poll(
      async () => {
        const result = await api.call("GET", detail);
        return (result.json as Dataset)?.state ?? result.status;
      },
      { timeout: 90_000 },
    )
    .toBe("ready");
  return dataset.id;
}
