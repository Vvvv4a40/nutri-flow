import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import * as accountApi from "./api/account";
import { onUnauthorized } from "./api/http";
import { App } from "./App";
import { ActionButton } from "./components/Buttons";
import { Notice } from "./components/Containers";
import { accountChangeKey, needsReload, type AccountSession } from "./lib/accountSession";
import { serialWrites } from "./lib/serialWrites";
import * as authText from "./lib/authText";
import { readRegistrationInvite, registrationPath } from "./lib/registrationLinks";
import type { AppHost } from "./platform/host";
import {
  ConfirmEmailScreen,
  EmailSentScreen,
  ForgotPasswordScreen,
  PrivacyScreen,
  RegisterScreen,
  ResetPasswordScreen,
  SignInScreen,
  type AuthRoute,
} from "./screens/AuthScreens";
import * as palette from "./theme/palette";
import { describeError } from "./ui/describeError";
import { useEmitter } from "./ui/uiContext";

// the screen an address opened: a link from an email, or a page linked from outside
export function readStartRoute(pathname: string, search: string, hash = ""): AuthRoute | null {
  const link = authText.readLink(pathname, search);
  if (link !== null) return link;
  if (pathname === registrationPath) return { kind: "register", invite: readRegistrationInvite(hash) };
  if (pathname === "/forgot-password") return { kind: "forgot" };
  if (pathname === "/privacy") return { kind: "privacy", back: { kind: "sign-in" } };
  return null;
}

// splash → GET /api/auth/me → the app or the sign-in. a link from an email opens its screen in any case
export function Root({ host, session, startRoute }: { host: AppHost; session: AccountSession; startRoute: AuthRoute | null }) {
  useEmitter(session);
  const client = useQueryClient();
  const [route, setRoute] = useState<AuthRoute | null>(startRoute);
  const accountId = session.account?.id ?? null;

  useEffect(() => {
    onUnauthorized(() => {
      session.expire();
    });
    return () => {
      onUnauthorized(null);
    };
  }, [session]);

  // the theme belongs to the account: its own one wins, a device that chose one before the accounts hands it over
  useEffect(() => {
    const themes = host.themes;
    if (accountId === null) {
      themes.sendChoicesTo(null);
      return;
    }

    // in order, so an older choice that answers late cannot win over the latest one
    const save = serialWrites(accountApi.setTheme);
    const saved = session.settings.theme;
    if (saved !== null) themes.adopt(saved);
    // only a read that worked tells that the account has no theme yet; a failed one must not overwrite it
    else if (session.settingsLoaded && themes.current.id !== palette.defaultId) save(themes.current.id);
    // the theme is already on screen and on this device; the account gets it on the next choice otherwise
    themes.sendChoicesTo(save);
    return () => {
      themes.sendChoicesTo(null);
    };
  }, [accountId, host.themes, session]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === accountChangeKey && needsReload(session.shownAccountId, event.newValue)) location.reload();
    };
    addEventListener("storage", onStorage);
    return () => {
      removeEventListener("storage", onStorage);
    };
  }, [session]);

  // the next person on this browser must not see what the previous one had loaded. the cache goes with every
  // sign-out, an expired one too: the sign-in screen is drawn first, so no app can read it before it is empty
  useEffect(() => {
    if (session.status === "signed-out") client.clear();
  }, [client, session.status]);

  const navigate = (next: AuthRoute) => {
    setRoute(next.kind === "sign-in" ? null : next);
  };

  if (route?.kind === "confirm") return <ConfirmEmailScreen link={route} navigate={navigate} />;
  if (route?.kind === "reset") return <ResetPasswordScreen link={route} navigate={navigate} />;

  if (session.status === "starting") return <Splash />;
  if (session.status === "unavailable") return <StartFailed session={session} />;

  if (session.status === "signed-in" && session.account !== null) {
    return (
      <App
        key={session.account.id}
        host={host}
        account={session.account}
        pendingMealSessionId={session.settings.pendingMealSessionId}
        onSignOut={() => session.signOut()}
        onDeleted={() => {
          session.deleted();
        }}
      />
    );
  }

  switch (route?.kind) {
    case "register":
      return <RegisterScreen invite={route.invite} navigate={navigate} />;
    case "forgot":
      return <ForgotPasswordScreen navigate={navigate} />;
    case "email-sent":
      return <EmailSentScreen email={route.email} resend={route.resend} navigate={navigate} />;
    case "privacy":
      return (
        <PrivacyScreen onBack={() => {
          navigate(route.back);
        }} />
      );
    default:
      return <SignInScreen session={session} navigate={navigate} />;
  }
}

// the same picture as index.html shows before the scripts, so the start does not blink
function Splash() {
  return (
    <div className="splash" role="status" data-testid="startup-splash">
      <svg className="splash-logo" viewBox="0 0 64 64" aria-hidden="true">
        <path d="M18 47V17h8l14 19V17h7v30h-7L25 27v20z" fill="#F5F5F7" />
        <circle cx="49" cy="14" r="5" fill="#E5824F" />
      </svg>
      <p className="splash-text">Загружаю NutriFlow…</p>
    </div>
  );
}

function StartFailed({ session }: { session: AccountSession }) {
  return (
    <main className="nf-welcome nf-auth" data-testid="startup-failed">
      <div className="nf-auth__column">
        <div className="nf-welcome__intro">
          <h1 className="nf-welcome__title">NutriFlow</h1>
        </div>
        <Notice testId="startup-error">{describeError(session.startError)}</Notice>
        <div className="nf-welcome__actions">
          <ActionButton
            text="Повторить"
            className="nf-button--large"
            testId="startup-retry"
            onClick={() => session.start()}
          />
        </div>
      </div>
    </main>
  );
}
