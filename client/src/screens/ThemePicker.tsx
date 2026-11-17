import { Card } from "../components/Containers";
import { Pressable } from "../components/Buttons";
import { ThemeSwatch } from "../components/Nutrition";
import { Caption } from "../components/Text";
import { cx } from "../components/cx";
import type { ThemeState } from "../lib/themeState";
import * as palette from "../theme/palette";
import { useEmitter } from "../ui/uiContext";

// two fixed themes, the choice is kept with the account
export function ThemePicker({ themes }: { themes: ThemeState }) {
  useEmitter(themes);
  return (
    <Card testId="settings-themes">
      <div className="nf-theme-picker">
        {palette.all.map(theme => {
          const selected = theme === themes.current;
          return (
            <Pressable
              key={theme.id}
              className="nf-theme-picker__choice"
              testId={`settings-theme-${theme.id}`}
              description={selected ? `${theme.name}, выбрана` : theme.name}
              hint={selected ? undefined : "Применить тему"}
              onClick={() => {
                themes.select(theme.id);
              }}
            >
              <ThemeSwatch theme={theme} selected={selected} />
              <span className={cx("nf-theme-picker__name", selected && "nf-theme-picker__name--selected")}>{theme.name}</span>
            </Pressable>
          );
        })}
      </div>
      <Caption className="nf-theme-picker__note">Тема одна на всех устройствах, где вы вошли.</Caption>
    </Card>
  );
}
