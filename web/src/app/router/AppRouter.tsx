import { lazy, Suspense } from "react";
import {
  createBrowserRouter,
  createRoutesFromElements,
  Navigate,
  Route,
  RouterProvider,
} from "react-router-dom";
import { RouteFallback } from "./RouteFallback";
import { ProjectScopeRedirect } from "./ProjectScopeRedirect";

const AuthLayout = lazy(() => import("@/features/auth/pages/AuthLayout"));
const LoginPage = lazy(() => import("@/features/auth/pages/LoginPage"));
const SignUpPage = lazy(() => import("@/features/auth/pages/SignUpPage"));
const ForgotPasswordPage = lazy(
  () => import("@/features/auth/pages/ForgotPasswordPage"),
);
const GitHubCallbackPage = lazy(
  () => import("@/features/auth/pages/GitHubCallbackPage"),
);
const ProtectedRoute = lazy(() =>
  import("./ProtectedRoute").then((module) => ({
    default: module.ProtectedRoute,
  })),
);
const DashboardLayout = lazy(() => import("@/app/layouts/DashboardLayout"));

const NotificationsPage = lazy(
  () => import("@/features/notifications/pages/NotificationsPage"),
);
const ModelProjectPage = lazy(
  () => import("@/features/projects/pages/ModelProjectPage"),
);
const NewModelProjectPage = lazy(
  () => import("@/features/projects/pages/NewModelProjectPage"),
);
const ProjectEditingPage = lazy(
  () => import("@/features/projects/pages/ProjectEditingPage"),
);
const ProjectOverviewPage = lazy(
  () => import("@/features/overview/pages/ProjectOverviewPage"),
);
const DeploymentPage = lazy(
  () => import("@/features/deployments/pages/DeploymentPage"),
);
const BuildDeploymentPage = lazy(
  () => import("@/features/deployments/pages/BuildDeploymentPage"),
);
const RunDeploymentPage = lazy(
  () => import("@/features/deployments/pages/RunDeploymentPage"),
);
const TrainingModelPage = lazy(
  () => import("@/features/training/pages/TrainingModelPage"),
);
const TrainingWorkspacePage = lazy(
  () => import("@/features/training/pages/TrainingWorkspacePage"),
);
const TrainingJobAssignProjectPage = lazy(
  () => import("@/features/training/pages/TrainingJobAssignProjectPage"),
);
const VersionPage = lazy(
  () => import("@/features/versions/pages/VersionPage"),
);
const ContinuousTrainingPage = lazy(
  () => import("@/features/ct/pages/ContinuousTrainingPage"),
);
const CtConfigurePage = lazy(
  () => import("@/features/ct/pages/CtConfigurePage"),
);
const CtReplayReportPage = lazy(
  () => import("@/features/ct/pages/CtReplayReportPage"),
);
const ExperimentsPage = lazy(
  () => import("@/features/experiments/pages/ExperimentsPage"),
);
const ReplayPage = lazy(
  () => import("@/features/experiments/pages/ReplayPage"),
);
const ResilienceRunPage = lazy(
  () => import("@/features/experiments/pages/ResilienceRunPage"),
);
const BenchmarkPage = lazy(
  () => import("@/features/experiments/pages/BenchmarkPage"),
);
const DriftMonitoringPage = lazy(
  () => import("@/features/monitoring/pages/DriftMonitoringPage"),
);
const DriftMonitoringDetailPage = lazy(
  () => import("@/features/monitoring/pages/DriftMonitoringDetailPage"),
);
const CreateDriftMonitoringPage = lazy(
  () => import("@/features/monitoring/pages/CreateDriftMonitoringPage"),
);
const DriftReportPage = lazy(
  () => import("@/features/monitoring/pages/DriftReportPage"),
);
const SettingPage = lazy(
  () => import("@/features/settings/pages/SettingPage"),
);
const ApiTokensPage = lazy(
  () => import("@/features/api-keys/pages/ApiKeyPage"),
);
const ApiKeyPage = lazy(
  () => import("@/features/api-keys/pages/CreateApiKeyPage"),
);
const AdminPage = lazy(() => import("@/features/admin/pages/AdminPage"));
const NotFoundPage = lazy(() => import("./NotFoundPage"));
const ProjectRouteBoundary = lazy(() => import("./ProjectRouteBoundary"));

const router = createBrowserRouter(
  createRoutesFromElements(
    <>
      <Route element={<AuthLayout />}>
        <Route
          path="/login"
          element={<LoginPage />}
          handle={{ titleKey: "pageTitles.login" }}
        />
        <Route
          path="/signup"
          element={<SignUpPage />}
          handle={{ titleKey: "pageTitles.signup" }}
        />
        <Route
          path="/forgot-password"
          element={<ForgotPasswordPage />}
          handle={{ titleKey: "pageTitles.forgotPassword" }}
        />
        <Route
          path="/oauth/github/callback"
          element={<GitHubCallbackPage />}
          handle={{ titleKey: "pageTitles.oauthCallback" }}
        />
      </Route>
      <Route path="/" element={<Navigate to="/dashboard/projects" replace />} />
      <Route
        path="/projects"
        element={<Navigate to="/dashboard/projects" replace />}
      />
      <Route
        path="/dashboard"
        element={
          <ProtectedRoute>
            <DashboardLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="projects" replace />} />
        <Route
          path="projects"
          element={<ModelProjectPage />}
          handle={{ titleKey: "pageTitles.projects" }}
        />
        <Route
          path="projects/new"
          element={<NewModelProjectPage />}
          handle={{ titleKey: "pageTitles.newProject" }}
        />
        <Route path="projects/:modelId" element={<ProjectRouteBoundary />}>
          <Route
            path="edit"
            element={<Navigate to="../editing?tab=preview" replace />}
          />
          <Route
            path="editing"
            element={<ProjectEditingPage />}
            handle={{ titleKey: "pageTitles.projectEditing" }}
          />
          <Route
            path="overview"
            element={<ProjectOverviewPage />}
            handle={{ titleKey: "pageTitles.overview" }}
          />
          <Route
            path="deployment"
            element={<DeploymentPage />}
            handle={{ titleKey: "pageTitles.deployments" }}
          />
          <Route
            path="deployments"
            element={<Navigate to="deployment" replace />}
          />
          <Route
            path="monitoring"
            element={<DriftMonitoringPage />}
            handle={{ titleKey: "pageTitles.monitoring" }}
          />
          <Route
            path="monitoring/:monitorId"
            element={<DriftMonitoringDetailPage />}
            handle={{ titleKey: "pageTitles.monitorDetail" }}
          />
          <Route
            path="monitoring/report/:runId"
            element={<DriftReportPage />}
            handle={{ titleKey: "pageTitles.driftReport" }}
          />
          <Route
            path="training"
            element={<TrainingModelPage />}
            handle={{ titleKey: "pageTitles.training" }}
          />
          <Route
            path="versions"
            element={<VersionPage />}
            handle={{ titleKey: "pageTitles.versions" }}
          />
          <Route
            path="ct"
            element={<ContinuousTrainingPage />}
            handle={{ titleKey: "pageTitles.ct" }}
          />
          <Route
            path="ct/configure"
            element={<CtConfigurePage />}
            handle={{ titleKey: "pageTitles.ctConfigure" }}
          />
          <Route
            path="ct/replay/:sessionId/report"
            element={<CtReplayReportPage />}
            handle={{ titleKey: "pageTitles.ctReplayReport" }}
          />
        </Route>
        <Route
          path="overview"
          element={<ProjectScopeRedirect section="overview" />}
          handle={{ titleKey: "pageTitles.overview" }}
        />
        <Route
          path="deployment"
          element={<ProjectScopeRedirect section="deployment" />}
          handle={{ titleKey: "pageTitles.deployments" }}
        />
        <Route
          path="deployments"
          element={<Navigate to="/dashboard/deployment" replace />}
        />
        <Route
          path="monitoring"
          element={<ProjectScopeRedirect section="monitoring" />}
          handle={{ titleKey: "pageTitles.monitoring" }}
        />
        <Route
          path="training"
          element={<TrainingModelPage />}
          handle={{ titleKey: "pageTitles.training" }}
        />
        <Route
          path="versions"
          element={<ProjectScopeRedirect section="versions" />}
          handle={{ titleKey: "pageTitles.versions" }}
        />
        <Route
          path="ct"
          element={<ProjectScopeRedirect section="ct" />}
          handle={{ titleKey: "pageTitles.ct" }}
        />
        <Route
          path="editing"
          element={<ProjectScopeRedirect section="editing" />}
          handle={{ titleKey: "pageTitles.projectEditing" }}
        />
        <Route
          path="experiments"
          element={<ExperimentsPage />}
          handle={{ titleKey: "pageTitles.experiments" }}
        />
        <Route
          path="experiments/resilience/:runId"
          element={<ResilienceRunPage />}
          handle={{ titleKey: "pageTitles.resilienceRun" }}
        />
        <Route
          path="experiments/replays/:replayId"
          element={<ReplayPage />}
          handle={{ titleKey: "pageTitles.replay" }}
        />
        <Route
          path="experiments/benchmarks/:benchmarkId"
          element={<BenchmarkPage />}
          handle={{ titleKey: "pageTitles.benchmark" }}
        />
        <Route
          path="deployment/build/new"
          element={<BuildDeploymentPage />}
          handle={{ titleKey: "pageTitles.buildImage" }}
        />
        <Route
          path="deployment/run/:projectId/:buildId"
          element={<RunDeploymentPage />}
          handle={{ titleKey: "pageTitles.runDeployment" }}
        />
        <Route
          path="monitoring/new"
          element={<CreateDriftMonitoringPage />}
          handle={{ titleKey: "pageTitles.newMonitor" }}
        />
        <Route
          path="monitoring/:monitorId/edit"
          element={<CreateDriftMonitoringPage />}
          handle={{ titleKey: "pageTitles.editMonitor" }}
        />
        <Route
          path="monitoring/:monitorId"
          element={<DriftMonitoringDetailPage />}
          handle={{ titleKey: "pageTitles.monitorDetail" }}
        />
        <Route
          path="training/workspaces/:workspaceId"
          element={<TrainingWorkspacePage />}
          handle={{ titleKey: "pageTitles.trainingWorkspace" }}
        />
        <Route
          path="training/workspaces/:workspaceId/job/:jobId"
          element={<TrainingWorkspacePage />}
          handle={{ titleKey: "pageTitles.trainingWorkspace" }}
        />
        <Route
          path="training/workspaces/:workspaceId/job/:jobId/project"
          element={<TrainingJobAssignProjectPage />}
          handle={{ titleKey: "pageTitles.assignProject" }}
        />
        <Route
          path="notifications"
          element={<NotificationsPage />}
          handle={{ titleKey: "pageTitles.notifications" }}
        />
        <Route
          path="settings"
          element={<SettingPage />}
          handle={{ titleKey: "pageTitles.settings" }}
        />
        <Route
          path="api-keys"
          element={<ApiTokensPage />}
          handle={{ titleKey: "pageTitles.apiKeys" }}
        />
        <Route
          path="api-keys/new"
          element={<ApiKeyPage />}
          handle={{ titleKey: "pageTitles.newApiKey" }}
        />
        <Route
          path="api-keys/:keyId"
          element={<ApiKeyPage />}
          handle={{ titleKey: "pageTitles.apiKeyDetail" }}
        />
        <Route
          path="admin"
          element={<AdminPage />}
          handle={{ titleKey: "pageTitles.admin" }}
        />
        <Route
          path="*"
          element={<NotFoundPage />}
          handle={{ titleKey: "pageTitles.notFound" }}
        />
      </Route>
      <Route path="*" element={<Navigate to="/login" replace />} />
    </>,
  ),
);
export function AppRouter() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <RouterProvider router={router} />
    </Suspense>
  );
}
