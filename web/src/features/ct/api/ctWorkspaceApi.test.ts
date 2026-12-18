import { expect, it, vi } from "vitest";
import { ctWorkspaceApi } from "./ctWorkspaceApi";

const { post, upload } = vi.hoisted(() => ({ post: vi.fn(), upload: vi.fn() }));
vi.mock("@/shared/api/client", () => ({ apiClient: { post } }));
vi.mock("@/shared/api/s3Upload", () => ({ uploadFileToPresignedUrl: upload }));

it("hashes the original CSV, uploads it directly, and completes its server session", async () => {
  const file = new File(["x"], "data.csv", { type: "text/csv" });
  vi.spyOn(file, "arrayBuffer").mockResolvedValue(
    new TextEncoder().encode("x").buffer,
  );
  const sha256 =
    "2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881";
  const uploading = {
    id: "session",
    state: "uploading",
    upload: { url: "https://storage.example.test/staging" },
  };
  const frozen = { id: "session", state: "validating", version: 2 };
  post
    .mockResolvedValueOnce({ data: uploading })
    .mockResolvedValueOnce({ data: frozen });
  const progress = vi.fn();

  expect(
    await ctWorkspaceApi.upload("project", "version", file, "intent", progress),
  ).toEqual(frozen);
  expect(post).toHaveBeenNthCalledWith(
    1,
    expect.stringMatching(/\/projects\/project\/datasets\/uploads\/$/),
    { file_name: "data.csv", size_bytes: 1, sha256 },
    {
      params: { version_id: "version" },
      headers: { "Idempotency-Key": "intent-create" },
    },
  );
  expect(upload).toHaveBeenCalledWith(
    uploading.upload.url,
    file,
    undefined,
    progress,
  );
  expect(post).toHaveBeenNthCalledWith(
    2,
    expect.stringMatching(/\/datasets\/session\/complete\/$/),
    { sha256 },
    { headers: { "Idempotency-Key": "intent-complete" } },
  );

  post.mockResolvedValueOnce({ data: frozen });
  expect(
    await ctWorkspaceApi.upload("project", "version", file, "intent"),
  ).toEqual(frozen);
  expect(upload).toHaveBeenCalledTimes(1);
});
