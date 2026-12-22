import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import { ProjectServingAction } from "./ProjectServingAction";
import { DeploymentOverviewPage } from "@/features/overview/pages/DeploymentOverviewPage";
import type { ModelProject } from "@/features/projects/types";
import type { Build } from "@/features/deployments/types";

const { useBuildHistory, useStopDeployment } = vi.hoisted(() => ({
  useBuildHistory: vi.fn(),
  useStopDeployment: vi.fn(),
}));

vi.mock("@/features/deployments/hooks/useBuildQueries", () => ({
  useBuildHistory,
}));

vi.mock("@/features/deployments/hooks/useStopDeployment", () => ({
  useStopDeployment,
}));

const baseModel: ModelProject = {
  id: "proj-a",
  name: "Diabetes",
  description: "",
  flavor: "sklearn",
  access_mode: "private",
  deletion_state: "active",
  preview_revision: 1,
  preview_changed: false,
  is_active: true,
  created_at: "2026-12-20T00:00:00Z",
  updated_at: "2026-12-20T00:00:00Z",
  latest_version_id: "ver-1",
};

const deployableBuild: Build = {
  id: "build-1",
  project_id: "proj-a",
  version_id: "ver-1",
  version_number: "1",
  preview_revision: 1,
  flavor: "sklearn",
  artifact_format: "raw",
  requirements_snapshot: "",
  backend: "argo",
  status: "ready",
  deletion_state: "active",
  deletion_error: "",
  registration_status: "registered",
  registration_error: "",
  image_uri: "registry/image:v1",
  image_digest: "sha256:abc",
  package_uri: "",
  input_assets: [],
  logs: "",
  error_message: "",
  created_at: "2026-12-20T00:00:00Z",
};

beforeEach(() => {
  useBuildHistory.mockReset();
  useStopDeployment.mockReturnValue({
    stopping: false,
    deployment: undefined,
    openDialog: vi.fn(),
    dialog: {
      open: false,
      title: "",
      description: "",
      onConfirm: vi.fn(),
      onCancel: vi.fn(),
    },
  });
});

describe("ProjectServingAction and DeploymentOverviewPage empty state", () => {
  it("both link to Run Deployment for a project with a deployable build", () => {
    useBuildHistory.mockReturnValue({
      data: [deployableBuild],
      isLoading: false,
    });

    renderWithProviders(
      <>
        <ProjectServingAction model={baseModel} />
        <DeploymentOverviewPage
          model={baseModel}
          modelId={baseModel.id}
          hasRunning={false}
        />
      </>,
    );

    const links = screen.getAllByRole("link", { name: "Deploy" });
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute(
      "href",
      "/dashboard/deployment/run/proj-a/build-1",
    );
    expect(links[1]).toHaveAttribute(
      "href",
      "/dashboard/deployment/run/proj-a/build-1",
    );
  });

  it("both link to Build Image for a project without a deployable build", () => {
    const projectB: ModelProject = { ...baseModel, id: "proj-b" };
    useBuildHistory.mockReturnValue({ data: [], isLoading: false });

    renderWithProviders(
      <>
        <ProjectServingAction model={projectB} />
        <DeploymentOverviewPage
          model={projectB}
          modelId={projectB.id}
          hasRunning={false}
        />
      </>,
    );

    const links = screen.getAllByRole("link", { name: "Build image" });
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute(
      "href",
      "/dashboard/deployment/build/new?projectId=proj-b",
    );
    expect(links[1]).toHaveAttribute(
      "href",
      "/dashboard/deployment/build/new?projectId=proj-b",
    );
  });
});
