export const registrationPath = "/register";

export type RegistrationInvite = { code: string | null };

export function registrationLink(origin: string, code: string): string {
  const url = new URL(registrationPath, origin);
  // the fragment stays in the browser; it is not part of the navigation request or its referrer
  url.hash = new URLSearchParams({ invite: code }).toString();
  return url.href;
}

export function readRegistrationInvite(hash: string): RegistrationInvite | undefined {
  const codes = new URLSearchParams(hash.replace(/^#/, "")).getAll("invite");
  if (codes.length === 0) return undefined;
  if (codes.length !== 1) return { code: null };

  // the current InviteStore format: 12 unambiguous characters, whether grouped or not.
  // this recognizes a link, not a valid invitation. Only the server can decide that on submit.
  const code = (codes[0] ?? "").replace(/[ \t-]/g, "");
  if (!/^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{12}$/i.test(code)) return { code: null };
  return { code: `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`.toUpperCase() };
}
