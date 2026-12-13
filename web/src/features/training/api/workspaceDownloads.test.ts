import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "@/shared/api/client";
import { controlPlaneURL } from "@/shared/api/config";
import { downloadOriginal } from "@/shared/api/files";
import {
  completeCsvPreview,
  CSV_PREVIEW_BYTES,
  readCsvPreview,
} from "@/shared/api/csvPreview";
import { downloadWorkspaceSelection } from "./workspaceApi";

describe("workspace download API", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("discards a partial multiline CSV record", () => {
    const sample = 'id,notes\r\n1,"first\nsecond"\r\n2,"incomplete\n';
    expect(completeCsvPreview(sample)).toBe(
      'id,notes\r\n1,"first\nsecond"\r\n',
    );
  });

  it("requests only the sample range from the presigned URL", async () => {
    const url = "https://storage.test/data.csv";
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("id,name\n1,A\n2,B", { status: 206 }));
    expect(await readCsvPreview(url, CSV_PREVIEW_BYTES + 1)).toBe(
      "id,name\n1,A\n",
    );
    expect(fetch).toHaveBeenCalledWith(
      url,
      expect.objectContaining({
        credentials: "omit",
        headers: { Range: `bytes=0-${CSV_PREVIEW_BYTES - 1}` },
      }),
    );
  });

  it("opens the signed attachment URL as a browser download", async () => {
    const url = "http://localhost:9000/artifacts/data.csv?X-Amz-Signature=test";
    const get = vi.spyOn(apiClient, "get").mockResolvedValue({
      data: { download_url: url },
    });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        expect(this.href).toBe(url);
        expect(this.referrerPolicy).toBe("no-referrer");
      });
    const params = { delivery: "direct", path: "data/data.csv", revision: 4 };
    await downloadOriginal("/training-workspaces/job/input/download/", params);
    expect(get).toHaveBeenCalledExactlyOnceWith(
      controlPlaneURL("/training-workspaces/job/input/download/"),
      { params },
    );
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("downloads the exact selected Input path and keeps its filename", async () => {
    const blob = new Blob([new Uint8Array([0, 255, 128])]);
    const get = vi.spyOn(apiClient, "get").mockResolvedValue({
      data: blob,
      headers: {
        "content-disposition": "attachment; filename*=utf-8''hu%E1%BA%A5n.zip",
        "content-type": "application/zip",
      },
    });
    const result = await downloadWorkspaceSelection(
      "job",
      "input",
      "data/huấn",
      4,
    );
    expect(get).toHaveBeenCalledWith(
      controlPlaneURL("/training-workspaces/job/input/download/"),
      {
        params: { path: "data/huấn", revision: 4 },
        responseType: "blob",
        timeout: 120000,
      },
    );
    expect(result.blob).toBe(blob);
    expect(result.filename).toBe("huấn.zip");
  });

  it("omits path when downloading all Output", async () => {
    const get = vi.spyOn(apiClient, "get").mockResolvedValue({
      data: new Blob(),
      headers: {
        "content-disposition": 'attachment; filename="output.zip"',
        "content-type": "application/zip",
      },
    });
    const result = await downloadWorkspaceSelection("job", "outputs");
    expect(get).toHaveBeenCalledWith(
      controlPlaneURL("/training-jobs/job/outputs/download/"),
      expect.objectContaining({ params: {} }),
    );
    expect(result.filename).toBe("output.zip");
  });
});
