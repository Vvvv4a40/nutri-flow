import type { components } from "./schema";
import { apiRequest } from "./http";

export type Account = components["schemas"]["AccountResponse"];
export type AccountSettings = components["schemas"]["AccountSettingsResponse"];
export type OperatorInfo = components["schemas"]["OperatorResponse"];

// the sign-in is an HttpOnly cookie the browser keeps and sends by itself: no script here ever sees it

export async function me(signal?: AbortSignal): Promise<Account> {
  return await apiRequest("get", "/api/auth/me", { signal });
}

// open to everyone: the privacy policy is read before there is an account
export async function getOperator(signal?: AbortSignal): Promise<OperatorInfo> {
  return await apiRequest("get", "/api/auth/operator", { signal });
}

export async function login(email: string, password: string): Promise<Account> {
  return await apiRequest("post", "/api/auth/login", { body: { email, password } });
}

export async function logout(): Promise<void> {
  await apiRequest("post", "/api/auth/logout", {});
}

export async function register(email: string, password: string, inviteCode: string, acceptedPrivacyPolicy: boolean): Promise<void> {
  await apiRequest("post", "/api/auth/register", {
    body: { email, password, inviteCode: inviteCode.trim() === "" ? null : inviteCode, acceptedPrivacyPolicy },
  });
}

export async function confirmEmail(userId: string, token: string): Promise<void> {
  await apiRequest("post", "/api/auth/confirm-email", { body: { userId, token } });
}

export async function resendConfirmation(email: string): Promise<void> {
  await apiRequest("post", "/api/auth/resend-confirmation", { body: { email } });
}

export async function forgotPassword(email: string): Promise<void> {
  await apiRequest("post", "/api/auth/forgot-password", { body: { email } });
}

export async function resetPassword(userId: string, token: string, newPassword: string): Promise<void> {
  await apiRequest("post", "/api/auth/reset-password", { body: { userId, token, newPassword } });
}

export async function deleteAccount(password: string): Promise<void> {
  await apiRequest("delete", "/api/account", { body: { password } });
}

export async function getSettings(): Promise<AccountSettings> {
  return await apiRequest("get", "/api/account/settings", {});
}

export async function setTheme(theme: string | null): Promise<void> {
  await apiRequest("put", "/api/account/settings/theme", { body: { theme } });
}

export async function setPendingMealSession(mealSessionId: string | null): Promise<void> {
  await apiRequest("put", "/api/account/settings/pending-meal-session", { body: { mealSessionId } });
}
