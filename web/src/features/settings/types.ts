export interface UserProfile {
  email: string;
  full_name: string | null;
  description: string | null;
  pronouns: string | null;
  company: string | null;
  avatar: string | null;
  field_of_work: string | null;
  country: string | null;
  project_emails_enabled: boolean;
  tenant_id: string;
  auth_provider: string;
  date_joined: string;
  is_staff?: boolean;
  can_run_resilience?: boolean;
  can_view_resilience?: boolean;
}

export interface UpdateProfileRequest {
  full_name: string;
  description: string;
  pronouns: string;
  company: string;
  field_of_work: string;
  country: string;
}

export interface UpdateProfileAvatarRequest {
  avatar?: File | null;
  remove_avatar?: boolean;
}

export interface PasswordChangeVerifyResponse {
  message: string;
  password_change_token: string;
}

export interface ProfileFormValues {
  fullName: string;
  description: string;
  pronouns: string;
  company: string;
  fieldOfWork: string;
  country: string;
}

export type PasswordModalStep = "closed" | "otp" | "password";
