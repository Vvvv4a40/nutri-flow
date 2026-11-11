import type { ReactNode } from "react";
import { ActionButton } from "../components/Buttons";
import { Card } from "../components/Containers";
import { BodyText, Caption, SectionHeader } from "../components/Text";
import type { ThemeState } from "../lib/themeState";
import { needsInstallHint, type InstallPrompt } from "../platform/installPrompt";
import { useEmitter, useRunner } from "../ui/uiContext";
import { ThemePicker } from "./ThemePicker";

export const versionText = (version: string) => `Версия ${version} · веб`;

export const installHint =
  "Чтобы установить NutriFlow, нажмите «Поделиться» в Safari и выберите «На экран «Домой»», затем откройте приложение с иконки.";

// the theme and the installation of the app; the account, the limits and the key of the recognition come with the accounts
export function SettingsScreen({
  themes,
  install,
  version,
  children,
}: {
  themes: ThemeState;
  install: InstallPrompt;
  version: string;
  children?: ReactNode;
}) {
  const runner = useRunner();
  useEmitter(install);
  const hint = needsInstallHint();

  const installApp = () =>
    runner.run(async () => {
      if ((await install.install()) === "accepted") {
        await runner.alert("NutriFlow установлен", "Откройте его с иконки: там те же записи, а эту вкладку можно закрыть.", "Понятно");
      }
    });

  return (
    <>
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
    </>
  );
}
