import type { ReactNode, Ref } from "react";
import { useBackLayer } from "../ui/useBackLayer";
import { useRunner } from "../ui/uiContext";
import { AppIcon, type AppIconKind } from "./AppIcon";
import { cx } from "./cx";
import { Spinner } from "./Text";

// sections of the bottom navigation; input is the screen behind the central «+»
export type ShellTab = "diary" | "products" | "input" | "dishes" | "settings";

// header with the section title and the avatar, the screen, the pinned action and the bottom navigation.
// titleRef: for a shell that replaced the screen holding the focus, the owner puts the focus on the title
export function AppShell({
  title,
  userName,
  onAvatar,
  selected,
  onSelect,
  actionBar,
  banner,
  children,
  titleRef,
  headerAction,
  transcribing = false,
}: {
  title: string;
  transcribing?: boolean;
  userName?: string | null | undefined;
  onAvatar?: (() => void) | undefined;
  selected: ShellTab;
  onSelect: (tab: ShellTab) => void;
  actionBar?: ReactNode;
  banner?: ReactNode;
  children?: ReactNode;
  titleRef?: Ref<HTMLHeadingElement>;
  headerAction?: ReactNode;
}) {
  const runner = useRunner();

  // every section except the diary is one step deep: the system back returns to the diary, as on android.
  // onSelect has to switch to the diary here: the layer is gone, and a section left open would have no entry for back
  useBackLayer(
    selected !== "diary",
    () => {
      onSelect("diary");
    },
    { bottom: true },
  );

  const select = (tab: ShellTab) => {
    if (!runner.isBusy && tab !== selected) onSelect(tab);
  };

  const initial = userName ? userName.slice(0, 1).toLocaleUpperCase("ru-RU") : "?";

  const navTab = (tab: ShellTab, text: string, icon: AppIconKind, testId: string) => {
    const isSelected = selected === tab;
    // A manual calculation would replace the input that is waiting for its transcript.
    const disabled = transcribing && (tab === "products" || tab === "dishes");
    // aria-current already says which section is open, an extra description would only repeat it
    return (
      <button
        type="button"
        className={cx("nf-nav__tab", isSelected && "nf-nav__tab--selected")}
        data-testid={testId}
        disabled={disabled}
        aria-description={disabled ? "Дождитесь окончания распознавания" : undefined}
        aria-current={isSelected ? "page" : undefined}
        aria-label={text}
        onClick={() => {
          select(tab);
        }}
      >
        <span className="nf-nav__indicator" aria-hidden="true">
          <AppIcon kind={icon} size={22} />
        </span>
        <span className="nf-nav__caption" aria-hidden="true">
          {text}
        </span>
      </button>
    );
  };

  return (
    <div className={cx("nf-shell", selected === "diary" && "nf-shell--diary")}>
      <header className={cx("nf-shell__header", headerAction !== undefined && "nf-shell__header--date")}>
        <h1 ref={titleRef} className="nf-title nf-shell__title" tabIndex={-1} data-testid="screen-title">
          {title}
        </h1>
        {runner.showsActivity && <Spinner />}
        {headerAction ?? (selected === "settings" ? (
          <div
            className="nf-shell__avatar nf-shell__avatar--static"
            data-testid="profile-switcher"
            role="img"
            aria-label={userName ? `Аккаунт: ${userName}` : "Аккаунт"}
          >
            <span aria-hidden="true">{initial}</span>
          </div>
        ) : (
          <button
            type="button"
            className="nf-shell__avatar"
            data-testid="profile-switcher"
            aria-label={userName ? `Аккаунт: ${userName}` : "Аккаунт"}
            aria-description="Открыть настройки"
            onClick={() => {
              if (onAvatar !== undefined) onAvatar();
              else select("settings");
            }}
          >
            <span aria-hidden="true">{initial}</span>
          </button>
        ))}
      </header>
      <main className="nf-shell__body">{children}</main>
      <div className="nf-shell__bottom">
        {banner}
        {actionBar !== undefined && <div className="nf-shell__action-bar">{actionBar}</div>}
        <nav className="nf-nav" aria-label="Разделы">
          {navTab("diary", "Дневник", "diary", "tab-diary")}
          {navTab("products", "Продукты", "products", "tab-products")}
          <div className="nf-nav__add-slot">
            {/* logging food is the most frequent task, so the central button opens it directly */}
            <button
              type="button"
              className="nf-nav__add"
              data-testid="add-food"
              aria-label="Добавить еду"
              aria-description="Описать еду текстом или голосом, выбрать продукт или блюдо"
              aria-current={selected === "input" ? "page" : undefined}
              onClick={() => {
                select("input");
              }}
            >
              <AppIcon kind="plus" size={28} />
            </button>
          </div>
          {navTab("dishes", "Блюда", "dishes", "tab-dishes")}
          {navTab("settings", "Настройки", "settings", "tab-settings")}
        </nav>
      </div>
    </div>
  );
}
