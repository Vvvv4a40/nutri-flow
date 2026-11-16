import { Fragment, lazy, Suspense, useRef, useState, type ReactNode } from "react";
import * as accountApi from "../api/account";
import type { Account } from "../api/account";
import { ActionButton, GhostButton } from "../components/Buttons";
import { Card } from "../components/Containers";
import { Field } from "../components/Fields";
import { FormPage } from "../components/FormPage";
import { BodyText, Caption, SectionHeader } from "../components/Text";
import * as authText from "../lib/authText";
import type { ThemeState } from "../lib/themeState";
import { needsInstallHint, type InstallPrompt } from "../platform/installPrompt";
import { useEmitter, useRunner } from "../ui/uiContext";
import { AiSettings } from "./AiSettings";
import { ThemePicker } from "./ThemePicker";

// only an administrator opens it, so its code is loaded on the first opening
const AdminScreen = lazy(() => import("./AdminScreen").then(module => ({ default: module.AdminScreen })));

export const versionText = (version: string) => `Версия ${version} · веб`;

export const installHint =
  "Чтобы установить NutriFlow, нажмите «Поделиться» в Safari и выберите «На экран «Домой»», затем откройте приложение с иконки.";

// the account, the administration for an administrator, the limits and the own key of the recognition, the theme and
// the installation of the app
export function SettingsScreen({
  themes,
  install,
  version,
  account,
  onSignOut,
  onDeleted,
  children,
}: {
  themes: ThemeState;
  install: InstallPrompt;
  version: string;
  account: Account;
  onSignOut: () => Promise<void>;
  onDeleted: () => void;
  children?: ReactNode;
}) {
  const runner = useRunner();
  useEmitter(install);
  const hint = needsInstallHint();
  const [deleting, setDeleting] = useState(false);
  const [administering, setAdministering] = useState(false);

  const installApp = () =>
    runner.run(async () => {
      if ((await install.install()) === "accepted") {
        await runner.alert("NutriFlow установлен", "Откройте его с иконки: там те же записи, а эту вкладку можно закрыть.", "Понятно");
      }
    });

  const signOut = () =>
    runner.run(async () => {
      await onSignOut();
    });

  return (
    <>
      <SectionHeader title="Аккаунт" />
      <Card testId="settings-account">
        <BodyText strong testId="settings-email">
          {account.email.split(/(?<=[@.])/).map((part, index) => (
            <Fragment key={index}>
              {index > 0 && <wbr />}
              {part}
            </Fragment>
          ))}
        </BodyText>
        <Caption>Выход действует только на этом устройстве.</Caption>
        <ActionButton text="Выйти" secondary testId="settings-sign-out" onClick={signOut} />
        <GhostButton
          text="Удалить аккаунт"
          danger
          testId="settings-delete-account"
          onClick={() => {
            setDeleting(true);
          }}
        />
      </Card>
      {account.isAdmin && (
        <>
          <SectionHeader title="Администрирование" />
          <Card testId="settings-admin">
            <BodyText muted>Жалобы на продукты, расхождения по штрихкодам и приглашения.</BodyText>
            <ActionButton
              text="Открыть администрирование"
              secondary
              testId="settings-admin-open"
              // the module is loaded inside the action: a slow network shows the spinner, a failed load the error dialog
              onClick={() =>
                runner.run(async () => {
                  await import("./AdminScreen");
                  setAdministering(true);
                })
              }
            />
          </Card>
        </>
      )}
      <AiSettings />
      <SectionHeader title="Тема" />
      <ThemePicker themes={themes} />
      {(install.canInstall || hint) && (
        <>
          <SectionHeader title="Приложение" />
          <Card testId="settings-app">
            {install.canInstall ? (
              <ActionButton text="Установить приложение" secondary testId="settings-install" onClick={installApp} />
            ) : (
              <BodyText testId="settings-install-hint">{installHint}</BodyText>
            )}
          </Card>
        </>
      )}
      {children}
      <Caption className="nf-settings__version" testId="settings-version">
        {versionText(version)}
      </Caption>
      {administering && (
        <Suspense fallback={null}>
          <AdminScreen
            onClose={() => {
              setAdministering(false);
            }}
          />
        </Suspense>
      )}
      {deleting && (
        <DeleteAccountForm
          onClose={() => {
            setDeleting(false);
          }}
          onDeleted={onDeleted}
        />
      )}
    </>
  );
}

// the password again: a borrowed unlocked phone is not enough to erase the diary
function DeleteAccountForm({ onClose, onDeleted }: { onClose: () => void; onDeleted: () => void }) {
  const runner = useRunner();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  const remove = async () => {
    if (password === "") {
      setError(authText.passwordMissing);
      field.current?.focus();
      return;
    }

    await runner.run(async () => {
      try {
        await accountApi.deleteAccount(password);
      } catch (failure) {
        if (authText.hasCode(failure, "password_incorrect", "account_locked")) {
          setError(failure.code === "account_locked" ? authText.lockedOut : authText.passwordIncorrect);
          field.current?.focus();
          return;
        }

        throw failure;
      }

      onDeleted();
    });
  };

  return (
    <FormPage
      title="Удалить аккаунт"
      testId="delete-account-form"
      onClose={onClose}
      footer={
        <ActionButton text="Удалить аккаунт" secondary className="nf-button--danger" testId="delete-account-submit" onClick={remove} />
      }
    >
      <BodyText testId="delete-account-question">{authText.deleteQuestion}</BodyText>
      <Field
        ref={field}
        label="Пароль"
        password
        hint="Чтобы удалить аккаунт, введите пароль ещё раз."
        value={password}
        error={error}
        enterKeyHint="done"
        autoComplete="current-password"
        testId="delete-account-password"
        onChange={value => {
          setPassword(value);
          setError(null);
        }}
        onEnter={remove}
      />
    </FormPage>
  );
}
