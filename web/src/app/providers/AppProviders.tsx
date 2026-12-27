import { GoogleOAuthProvider } from "@react-oauth/google";
import { QueryClientProvider } from "@tanstack/react-query";
import * as Tooltip from "@radix-ui/react-tooltip";
import type { ReactNode } from "react";
import "@/app/i18n/i18n";
import { ThemeProvider } from "@/app/theme/ThemeProvider";
import { queryClient } from "@/shared/api/queryClient";

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        {/* Google's script throws on an empty ID and takes the login page down. The pages check the real value before use. */}
        <GoogleOAuthProvider
          clientId={import.meta.env.VITE_GOOGLE_CLIENT_ID || "not-configured"}
        >
          <Tooltip.Provider delayDuration={250}>{children}</Tooltip.Provider>
        </GoogleOAuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
