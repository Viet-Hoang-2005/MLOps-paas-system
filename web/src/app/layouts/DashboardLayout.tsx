import { useState } from "react";
import { Outlet, useParams } from "react-router-dom";
import Header from "./Header";
import Sidebar from "./Sidebar";
import { RouteTitleSync } from "@/app/router/RouteTitleSync";
import { ModelSelectionProvider } from "@/features/projects/components/ModelSelectionProvider";
import { useModelSelection } from "@/features/projects/hooks/useModelSelection";

function DashboardTitleSync() {
  const { modelId } = useParams();
  const { selectedModel } = useModelSelection();
  return <RouteTitleSync modelName={modelId ? selectedModel?.name : null} />;
}

export default function DashboardLayout() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  return (
    <ModelSelectionProvider>
      <DashboardTitleSync />
      <div className="flex h-screen flex-col bg-background text-color-foreground">
        <Header onOpenNavigation={() => setMobileSidebarOpen(true)} />
        <div className="flex min-h-0 flex-1">
          <Sidebar
            collapsed={sidebarCollapsed}
            mobileOpen={mobileSidebarOpen}
            onToggle={() => setSidebarCollapsed((collapsed) => !collapsed)}
            onCloseMobile={() => setMobileSidebarOpen(false)}
          />
          <main id="main-content" className="min-w-0 flex-1 overflow-y-auto">
            <div className="flex min-h-full flex-col p-section md:p-page">
              <Outlet />
            </div>
          </main>
        </div>
      </div>
    </ModelSelectionProvider>
  );
}
