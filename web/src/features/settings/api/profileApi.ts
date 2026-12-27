import { apiClient } from "@/shared/api/client";
import { controlPlaneURL } from "@/shared/api/config";
import type { MessageResponse } from "@/shared/types";
import type {
  PasswordChangeVerifyResponse,
  UpdateProfileAvatarRequest,
  UpdateProfileRequest,
  UserProfile,
} from "@/features/settings/types";

export const getProfile = async (): Promise<UserProfile> =>
  (await apiClient.get<UserProfile>("/auth/profile/")).data;

export const updateProfile = async (
  payload: UpdateProfileRequest,
): Promise<MessageResponse> =>
  (await apiClient.put<MessageResponse>("/auth/profile/", payload)).data;

export const updateProfileAvatar = async (
  payload: UpdateProfileAvatarRequest,
): Promise<MessageResponse> => {
  const formData = new FormData();
  if (payload.avatar) formData.append("avatar", payload.avatar);
  if (payload.remove_avatar) formData.append("remove_avatar", "true");
  return (
    await apiClient.put<MessageResponse>("/auth/profile/", formData, {
      headers: { "Content-Type": "multipart/form-data" },
    })
  ).data;
};

export const updateProjectEmails = async (
  enabled: boolean,
): Promise<MessageResponse> =>
  (
    await apiClient.put<MessageResponse>("/auth/profile/", {
      project_emails_enabled: enabled,
    })
  ).data;

export const deleteAccount = async (): Promise<MessageResponse> =>
  (await apiClient.delete<MessageResponse>("/auth/profile/")).data;

export const requestPasswordChangeOTP = async (): Promise<MessageResponse> =>
  (await apiClient.post<MessageResponse>("/auth/password-change/request-otp/")).data;

export const verifyPasswordChangeOTP = async (
  otpCode: string,
): Promise<PasswordChangeVerifyResponse> =>
  (
    await apiClient.post<PasswordChangeVerifyResponse>(
      "/auth/password-change/verify-otp/",
      { otp_code: otpCode },
    )
  ).data;

type PasswordChangeResponse = MessageResponse & {
  access: string;
  tenant_id: string;
};

export const completePasswordChange = async (
  passwordChangeToken: string,
  newPassword: string,
): Promise<PasswordChangeResponse> =>
  (
    await apiClient.post<PasswordChangeResponse>(
      "/auth/password-change/complete/",
      {
        password_change_token: passwordChangeToken,
        new_password: newPassword,
      },
    )
  ).data;

export interface AccountUsageResource {
  resource: string;
  limit_seconds: number | null;
  used_seconds: number;
  reserved_seconds: number;
  remaining_seconds: number | null;
}

export interface AccountUsageSummary {
  backend: string;
  week_start: string;
  reset_at: string;
  active_jobs_count: number | null;
  max_active_jobs: number | null;
  resources: AccountUsageResource[];
}

export const getAccountUsage = async (
  signal?: AbortSignal,
): Promise<AccountUsageSummary> =>
  (
    await apiClient.get<AccountUsageSummary>(
      controlPlaneURL("/training-jobs/usage/"),
      { signal },
    )
  ).data;
