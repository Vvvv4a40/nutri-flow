import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ApiException } from "../api/errors";
import { AccountSession, type AccountApi } from "../lib/accountSession";
import * as authText from "../lib/authText";
import { UiRoot } from "../ui/UiRoot";
import { ConfirmEmailScreen, PrivacyScreen, RegisterScreen, SignInScreen, type AuthRoute } from "./AuthScreens";

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false;
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const account = { id: "user-1", email: "owner@example.test", isAdmin: false };
const unauthorized = new ApiException(401, "unauthorized", null, null, {}, null);

function json(status: number, body: object | null): Response {
  return body === null
    ? new Response(null, { status })
    : new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/problem+json" } });
}

function sessionWith(login: AccountApi["login"]): AccountSession {
  return new AccountSession({
    me: () => Promise.reject(unauthorized),
    login,
    logout: () => Promise.resolve(),
    getSettings: () => Promise.resolve({ theme: null, pendingMealSessionId: null }),
  });
}

function type(testId: string, value: string) {
  fireEvent.change(screen.getByTestId(testId), { target: { value } });
}

describe("SignInScreen", () => {
  test("lets a password manager fill and save the sign-in", () => {
    render(
      <UiRoot>
        <SignInScreen session={sessionWith(vi.fn<AccountApi["login"]>())} navigate={vi.fn()} />
      </UiRoot>,
    );

    const email = screen.getByTestId("auth-email");
    expect(email.getAttribute("autocomplete")).toBe("username");
    expect(email.getAttribute("inputmode")).toBe("email");
    expect(screen.getByTestId("auth-password").getAttribute("autocomplete")).toBe("current-password");
  });

  test("asks for both fields before any request", async () => {
    const login = vi.fn<AccountApi["login"]>();
    render(
      <UiRoot>
        <SignInScreen session={sessionWith(login)} navigate={vi.fn()} />
      </UiRoot>,
    );

    fireEvent.click(screen.getByTestId("auth-submit"));

    expect(await screen.findByText(authText.emailMissing)).not.toBeNull();
    expect(screen.getByText(authText.passwordMissing)).not.toBeNull();
    expect(login).not.toHaveBeenCalled();
  });

  test("a wrong password stays at the password field", async () => {
    const login = vi.fn<AccountApi["login"]>().mockRejectedValue(new ApiException(401, "invalid_credentials", null, null, {}, null));
    render(
      <UiRoot>
        <SignInScreen session={sessionWith(login)} navigate={vi.fn()} />
      </UiRoot>,
    );
    type("auth-email", " owner@example.test ");
    type("auth-password", "not the password");

    fireEvent.click(screen.getByTestId("auth-submit"));

    expect(await screen.findByText(authText.invalidCredentials)).not.toBeNull();
    expect(login).toHaveBeenCalledWith("owner@example.test", "not the password");
    expect(document.activeElement).toBe(screen.getByTestId("auth-password"));
  });

  test("an unconfirmed address can get the email again", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(json(202, null));
    vi.stubGlobal("fetch", fetchMock);
    const login = vi.fn<AccountApi["login"]>().mockRejectedValue(new ApiException(403, "email_not_confirmed", null, null, {}, null));
    render(
      <UiRoot>
        <SignInScreen session={sessionWith(login)} navigate={vi.fn()} />
      </UiRoot>,
    );
    type("auth-email", "new@example.test");
    type("auth-password", "a long password");
    fireEvent.click(screen.getByTestId("auth-submit"));

    expect((await screen.findByTestId("auth-unconfirmed")).textContent).toContain(authText.notConfirmed("new@example.test"));
    // the focus stays on the button, so the notice is also announced
    await waitFor(() => {
      expect(screen.getByTestId("announcement").textContent).toContain(authText.notConfirmed("new@example.test"));
    });
    fireEvent.click(screen.getByTestId("auth-resend"));

    await waitFor(() => {
      expect(screen.getByTestId("auth-unconfirmed").textContent).toContain(authText.emailSent);
    });
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/auth/resend-confirmation");
  });

  test("an expired sign-in says the typed text is kept", async () => {
    const session = sessionWith(() => Promise.resolve(account));
    await session.signIn("owner@example.test", "a long password");
    session.expire();
    render(
      <UiRoot>
        <SignInScreen session={session} navigate={vi.fn()} />
      </UiRoot>,
    );

    expect(screen.getByTestId("auth-expired").textContent).toBe(authText.expired);
  });
});

describe("RegisterScreen", () => {
  test("prefills an invite without using it until the completed form is submitted", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(json(202, null));
    vi.stubGlobal("fetch", fetchMock);
    const navigate = vi.fn<(route: AuthRoute) => void>();
    render(
      <UiRoot>
        <RegisterScreen invite={{ code: "K7QX-29PR-MNA7" }} navigate={navigate} />
      </UiRoot>,
    );

    expect(screen.getByTestId<HTMLInputElement>("register-code").value).toBe("K7QX-29PR-MNA7");
    expect(screen.getByTestId("register-invite-intro").textContent).toContain("уже подставлен");
    expect(screen.getByTestId<HTMLInputElement>("register-consent").checked).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();

    type("register-email", "new@example.test");
    type("register-password", "a long passphrase");
    type("register-code", "K7QX-29PR-MNA8");
    fireEvent.click(screen.getByTestId("register-consent"));
    fireEvent.click(screen.getByTestId("register-submit"));

    await waitFor(() => {
      expect(navigate).toHaveBeenCalledWith({ kind: "email-sent", email: "new@example.test", resend: "confirmation" });
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/auth/register");
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string)).toMatchObject({ inviteCode: "K7QX-29PR-MNA8" });
  });

  test("a damaged link offers manual entry without filling the code", () => {
    render(
      <UiRoot>
        <RegisterScreen invite={{ code: null }} navigate={vi.fn()} />
      </UiRoot>,
    );
    expect(screen.getByTestId<HTMLInputElement>("register-code").value).toBe("");
    expect(screen.getByTestId("register-invite-intro").textContent).toContain("Введите код вручную");
  });

  test("reading the privacy policy does not discard fields or imply consent", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(json(200, {
      name: "Test Operator", contact: "privacy@example.test", hostingCountry: "Testland",
    }));
    vi.stubGlobal("fetch", fetchMock);
    const navigate = vi.fn<(route: AuthRoute) => void>();
    render(
      <UiRoot>
        <RegisterScreen invite={{ code: "K7QX-29PR-MNA7" }} navigate={navigate} />
      </UiRoot>,
    );
    type("register-email", "new@example.test");
    type("register-password", "a long passphrase");
    type("register-code", "K7QX-29PR-MNA8");

    fireEvent.click(screen.getByTestId("register-privacy"));
    await screen.findByTestId("privacy-country");
    expect(screen.queryByTestId("register-password")).toBeNull();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/auth/operator"]);

    fireEvent.click(screen.getByTestId("privacy-back"));
    await screen.findByTestId("auth-register-screen");
    expect(screen.getByTestId<HTMLInputElement>("register-email").value).toBe("new@example.test");
    expect(screen.getByTestId<HTMLInputElement>("register-password").value).toBe("a long passphrase");
    expect(screen.getByTestId<HTMLInputElement>("register-code").value).toBe("K7QX-29PR-MNA8");
    expect(screen.getByTestId<HTMLInputElement>("register-consent").checked).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });

  test("checks every field and the consent before sending", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
    render(
      <UiRoot>
        <RegisterScreen navigate={vi.fn()} />
      </UiRoot>,
    );
    type("register-email", "new@example.test");
    type("register-password", "short");

    fireEvent.click(screen.getByTestId("register-submit"));

    expect(await screen.findByText(authText.passwordTooShort)).not.toBeNull();
    expect(screen.getByText(authText.consentMissing)).not.toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("register-password"));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("a refused code is shown at the code, an accepted one leads to «Проверьте почту»", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(400, { status: 400, code: "invite_invalid" }))
      .mockResolvedValueOnce(json(202, null));
    vi.stubGlobal("fetch", fetchMock);
    const navigate = vi.fn<(route: AuthRoute) => void>();
    render(
      <UiRoot>
        <RegisterScreen navigate={navigate} />
      </UiRoot>,
    );
    type("register-email", "new@example.test");
    type("register-password", "a long passphrase");
    type("register-code", "abcd efgh jkmn");
    fireEvent.click(screen.getByTestId("register-consent"));

    fireEvent.click(screen.getByTestId("register-submit"));
    expect(await screen.findByText(authText.invalidInvite)).not.toBeNull();
    expect(navigate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("register-submit"));
    await waitFor(() => {
      expect(navigate).toHaveBeenCalledWith({ kind: "email-sent", email: "new@example.test", resend: "confirmation" });
    });
    expect(JSON.parse(fetchMock.mock.calls[1]?.[1]?.body as string)).toEqual({
      email: "new@example.test",
      password: "a long passphrase",
      inviteCode: "abcd efgh jkmn",
      acceptedPrivacyPolicy: true,
    });
  });
});

test("RegisterScreen: without a code the refusal asks for one", async () => {
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(json(400, { status: 400, code: "invite_invalid" })));
  render(
    <UiRoot>
      <RegisterScreen navigate={vi.fn()} />
    </UiRoot>,
  );
  type("register-email", "new@example.test");
  type("register-password", "a long passphrase");
  fireEvent.click(screen.getByTestId("register-consent"));

  fireEvent.click(screen.getByTestId("register-submit"));

  expect(await screen.findByText(authText.inviteMissing)).not.toBeNull();
  expect(document.activeElement).toBe(screen.getByTestId("register-code"));
});

describe("ConfirmEmailScreen", () => {
  test("confirms on opening and points to the sign-in in the installed app", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(json(204, null));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <UiRoot>
        <ConfirmEmailScreen link={{ kind: "confirm", userId: "user-1", token: "token" }} navigate={vi.fn()} />
      </UiRoot>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("confirm-status").textContent).toMatch(/^Почта подтверждена/);
    });
    expect(screen.getByTestId("auth-installed-hint").textContent).toBe(authText.installedAppHint);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  test("an old or broken link says so without a request when it has no token", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(json(400, { status: 400, code: "link_expired" }));
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = render(
      <UiRoot>
        <ConfirmEmailScreen link={{ kind: "confirm", userId: "user-1", token: "old" }} navigate={vi.fn()} />
      </UiRoot>,
    );
    await waitFor(() => {
      expect(screen.getByTestId("confirm-status").textContent).toContain(authText.linkExpired);
    });
    unmount();

    render(
      <UiRoot>
        <ConfirmEmailScreen link={{ kind: "confirm", userId: "", token: "" }} navigate={vi.fn()} />
      </UiRoot>,
    );
    expect(screen.getByTestId("confirm-status").textContent).toContain(authText.linkExpired);
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

describe("PrivacyScreen", () => {
  const operator = { name: "Test Operator", contact: "privacy@example.test", hostingCountry: "Testland" };

  test("names the operator, the contact and the country from the server settings", async () => {
    render(
      <UiRoot>
        <PrivacyScreen onBack={vi.fn()} loadOperator={() => Promise.resolve(operator)} />
      </UiRoot>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("privacy-operator").textContent).toBe(
        authText.operatorLine("Test Operator", "privacy@example.test"),
      );
    });
    expect(screen.getByTestId("privacy-country").textContent).toBe(authText.hostingLine("Testland"));
  });

  test("says so when the operator cannot be loaded and still shows the policy", async () => {
    render(
      <UiRoot>
        <PrivacyScreen onBack={vi.fn()} loadOperator={() => Promise.reject(new Error("offline"))} />
      </UiRoot>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("privacy-operator").textContent).toBe(authText.operatorUnavailable);
    });
    expect(screen.getByText("Что мы храним")).not.toBeNull();
  });

  test("goes back to where it was opened from", async () => {
    const onBack = vi.fn();
    render(
      <UiRoot>
        <PrivacyScreen onBack={onBack} loadOperator={() => Promise.resolve(operator)} />
      </UiRoot>,
    );
    await screen.findByTestId("privacy-country");

    fireEvent.click(screen.getByTestId("privacy-back"));

    await waitFor(() => {
      expect(onBack).toHaveBeenCalledOnce();
    });
  });
});
