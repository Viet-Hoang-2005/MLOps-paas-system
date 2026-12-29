import { screen } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import DeploymentPage from "./DeploymentPage";
import type { Build, Deployment } from "@/features/deployments/types";
import type { ModelProject } from "@/features/projects/types";

const {
  useBuildHistory,
  useDeployments,
  useModelProject,
  useBuildActions,
  useRenameDeployment,
  useStopDeployment,
  useDeleteDeployment,
} = vi.hoisted(() => ({
  useBuildHistory: vi.fn(),
  useDeployments: vi.fn(),
  useModelProject: vi.fn(),
  useBuildActions: vi.fn(),
  useRenameDeployment: vi.fn(),
  useStopDeployment: vi.fn(),
  useDeleteDeployment: vi.fn(),
}));

vi.mock("@/features/deployments/hooks/useBuildQueries", () => ({
  useBuildHistory,
}));
vi.mock("@/features/deployments/hooks/useDeploymentQueries", () => ({
  useDeployments,
}));
vi.mock("@/features/projects/hooks/useModelProject", () => ({
  useModelProject,
}));
vi.mock("@/features/projects/components/ProjectPageSelect", () => ({
  ProjectPageSelect: () => <div data-testid="project-page-select" />,
}));
vi.mock("@/features/deployments/hooks/useBuildActions", () => ({
  useBuildActions,
  useRenameDeployment,
}));
vi.mock("@/features/deployments/hooks/useStopDeployment", () => ({
  useStopDeployment,
}));
vi.mock("@/features/deployments/hooks/useDeleteDeployment", () => ({
  useDeleteDeployment,
}));

const project: ModelProject = {
  id: "proj-1",
  name: "Diabetes",
  description: "",
  flavor: "sklearn",
  access_mode: "private",
  lifecycle_status: "running",
  deletion_state: "active",
  latest_version_id: "ver-1",
  preview_revision: 1,
  preview_changed: false,
  is_active: true,
  active_endpoint: {
    id: "ep-1",
    deployment_id: "dep-2",
    version_id: "ver-1",
    version_number: "v1",
    url: "https://api.example.com/predict",
    health_url: "https://api.example.com/health",
    health_status: "healthy",
    deployment_status: "succeeded",
    registration_status: "registered",
    last_checked_at: "2026-12-22T00:00:00Z",
  },
  created_at: "2026-12-20T00:00:00Z",
  updated_at: "2026-12-20T00:00:00Z",
};

const build1: Build = {
  id: "build-1",
  project_id: "proj-1",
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
  image_uri: "registry/img:v1",
  image_digest: "sha256:abc",
  package_uri: "",
  input_assets: [],
  logs: "",
  error_message: "",
  created_at: "2026-12-20T00:00:00Z",
};

const attempts: Deployment[] = [
  {
    id: "dep-1",
    version_id: "ver-1",
    build_id: "build-1",
    backend: "argo",
    status: "failed",
    error_message: "OOM",
    deployed_at: "2026-12-20T01:00:00Z",
    stopped_at: "2026-12-20T01:03:00Z",
  },
  {
    id: "dep-2",
    version_id: "ver-1",
    build_id: "build-1",
    backend: "argo",
    status: "succeeded",
    error_message: "",
    deployed_at: "2026-12-20T02:00:00Z",
    stopped_at: null,
  },
];

beforeEach(() => {
  useModelProject.mockReturnValue({ data: project, isLoading: false });
  useBuildHistory.mockReturnValue({
    data: [build1],
    isLoading: false,
    error: null,
  });
  useDeployments.mockReturnValue({
    data: attempts,
    isLoading: false,
    isError: false,
    error: null,
  });
  useBuildActions.mockReturnValue({
    rebuild: {
      mutate: vi.fn(),
      isPending: false,
      error: null,
      reset: vi.fn(),
    },
    remove: {
      mutate: vi.fn(),
      isPending: false,
      error: null,
      reset: vi.fn(),
    },
    rename: {
      mutateAsync: vi.fn(),
      isPending: false,
      error: null,
      reset: vi.fn(),
    },
  });
  useRenameDeployment.mockReturnValue({
    mutateAsync: vi.fn(),
    isPending: false,
    error: null,
    reset: vi.fn(),
  });
  useStopDeployment.mockReturnValue({
    stopping: false,
    openDialog: vi.fn(),
    dialog: {
      open: false,
      title: "",
      description: "",
      onConfirm: vi.fn(),
      onCancel: vi.fn(),
    },
  });
  useDeleteDeployment.mockReturnValue({
    mutate: vi.fn(),
    isPending: false,
    error: null,
    reset: vi.fn(),
  });
});

describe("DeploymentPage", () => {
  it("separates Deployments attempts from Builds without Active deployment banner", async () => {
    const { user } = renderWithProviders(
      <Routes>
        <Route
          path="/dashboard/projects/:modelId/deployment"
          element={<DeploymentPage />}
        />
      </Routes>,
      { initialEntries: ["/dashboard/projects/proj-1/deployment"] },
    );

    expect(screen.queryByText("Active deployment")).not.toBeInTheDocument();
    expect(screen.getByText("dep-1")).toBeVisible();
    expect(screen.getByText("dep-2")).toBeVisible();
    expect(screen.getByRole("button", { name: "Stop" })).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Delete deployment dep-1" }),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Builds" }));
    expect(screen.getByText("build-1")).toBeVisible();
    expect(screen.queryByText("Deployment status")).not.toBeInTheDocument();
  });
});
