import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import * as aiApi from "../api/ai";
import type { AiUsage, AiUsageItem, GroqKey } from "../api/ai";
import { hasCode } from "../lib/authText";
import * as aiText from "../lib/aiText";
import { ActionButton, GhostButton } from "../components/Buttons";
import { Card, ProgressBar } from "../components/Containers";
import { Field } from "../components/Fields";
import { FormPage } from "../components/FormPage";
import { BodyText, Caption, SectionHeader } from "../components/Text";
import { useRunner } from "../ui/uiContext";
import { useFocusLater } from "../ui/useFocusLater";

// the recognition part of the settings: what is left of today's limits on the shared key, and the user's own groq
// key, which the server keeps encrypted and only ever shows by its last four characters
export function AiSettings() {
  const runner = useRunner();
  const client = useQueryClient();
  const focusLater = useFocusLater();
  const usage = useQuery(aiApi.aiUsageQuery);
  const key = useQuery(aiApi.groqKeyQuery);
  const [editing, setEditing] = useState(false);
  const keyButton = useRef<HTMLButtonElement>(null);
  const section = useRef<HTMLElement>(null);

  // the answer of the change goes into the cache at once; the limits are read again in the background, outside the
  // action: offline that read pauses, and an awaited one would keep the whole app blocked
  const settle = (next: GroqKey, announcement: string) => {
    client.setQueryData(aiApi.groqKeyQuery.queryKey, next);
    void client.invalidateQueries({ queryKey: aiApi.aiUsageQuery.queryKey });
    // the button that changed or removed the key is gone; without groq on the server there is no key button either
    focusLater(
      () => keyButton.current ?? section.current,
      () => {
        runner.announce(announcement);
      },
    );
  };

  const remove = () =>
    runner.run(async () => {
      if (!(await runner.confirm(aiText.deleteTitle, aiText.deleteMessage, "Удалить", "Оставить", true))) return;
      await aiApi.deleteGroqKey();
      const previous = client.getQueryData(aiApi.groqKeyQuery.queryKey);
      settle({ isAvailable: previous?.isAvailable ?? true, hasKey: false, last4: null, updatedAtUtc: null }, aiText.keyDeleted);
    });

  const ownKey = key.data;
  // without groq on the server there is no key to give, unless one was saved before and can still be removed
  const showKey = ownKey !== undefined && (ownKey.isAvailable || ownKey.hasKey);

  return (
    <section ref={section} className="nf-ai-settings" aria-label="Лимиты и ключ Groq" tabIndex={-1}>
      <SectionHeader title="Распознавание" />
      <Card testId="settings-ai">
        <Usage
          usage={usage.data}
          failed={usage.isError}
          onRetry={() => {
            void usage.refetch();
          }}
        />
      </Card>
      {showKey && (
        <Card testId="settings-groq-key">
          {ownKey.hasKey && ownKey.last4 !== null ? (
            <BodyText strong testId="settings-groq-key-masked">
              <span aria-hidden="true">{aiText.maskedKey(ownKey.last4)}</span>
              <span className="nf-visually-hidden">{aiText.maskedKeySpoken(ownKey.last4)}</span>
            </BodyText>
          ) : (
            <BodyText muted testId="settings-groq-key-note">
              {aiText.noKeyNote}
            </BodyText>
          )}
          {ownKey.isAvailable && (
            <ActionButton
              ref={keyButton}
              text={ownKey.hasKey ? "Заменить ключ" : "Указать свой ключ"}
              secondary
              testId="settings-groq-key-edit"
              onClick={() => {
                setEditing(true);
              }}
            />
          )}
          {ownKey.hasKey && <GhostButton text="Удалить ключ" danger testId="settings-groq-key-delete" onClick={remove} />}
        </Card>
      )}
      {editing && (
        <GroqKeyForm
          replacing={ownKey?.hasKey === true}
          onClose={() => {
            setEditing(false);
          }}
          onSaved={saved => {
            setEditing(false);
            settle(saved, aiText.keySaved);
          }}
        />
      )}
    </section>
  );
}

function Usage({ usage, failed, onRetry }: { usage: AiUsage | undefined; failed: boolean; onRetry: () => void }) {
  if (usage === undefined) {
    return failed ? (
      <>
        <BodyText muted testId="settings-ai-error">
          {aiText.usageFailed}
        </BodyText>
        <GhostButton text="Повторить" testId="settings-ai-retry" onClick={onRetry} />
      </>
    ) : (
      <Caption testId="settings-ai-loading">Загружаю остаток…</Caption>
    );
  }

  if (usage.usesPersonalKey) {
    return <BodyText testId="settings-ai-personal">{aiText.personalKeyNote}</BodyText>;
  }

  return (
    <>
      <BodyText strong>Сегодня осталось</BodyText>
      <div className="nf-ai-usage" role="list">
        {usage.items.map(item => (
          <UsageRow key={item.kind} item={item} />
        ))}
      </div>
      <Caption testId="settings-ai-reset">{aiText.sharedLimitsNote}</Caption>
    </>
  );
}

function UsageRow({ item }: { item: AiUsageItem }) {
  return (
    <div className="nf-macro-progress" role="listitem" data-testid={`settings-ai-${item.kind.toLowerCase()}`}>
      <div className="nf-macro-progress__caption">
        <span className="nf-text" aria-hidden="true">
          {aiText.kindName(item.kind)}
        </span>
        <span
          className={item.remaining === 0 ? "nf-macro-progress__amount nf-ai-usage__used-up" : "nf-macro-progress__amount nf-macro-progress__eaten"}
          aria-hidden="true"
        >
          {aiText.remainingText(item)}
        </span>
        <span className="nf-visually-hidden">{aiText.remainingSpoken(item)}</span>
      </div>
      <ProgressBar value={item.remaining} maximum={item.limit} />
    </div>
  );
}

// the key is checked with groq before it is kept; a key groq refused is an error of the field, not a dialog
function GroqKeyForm({ replacing, onClose, onSaved }: { replacing: boolean; onClose: () => void; onSaved: (saved: GroqKey) => void }) {
  const runner = useRunner();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  const save = async () => {
    const key = value.trim();
    if (key === "") {
      setError(aiText.keyMissing);
      field.current?.focus();
      return;
    }

    await runner.run(async () => {
      runner.showProgress("groq-key-save", "Проверяю ключ…");
      let saved: GroqKey;
      try {
        saved = await aiApi.saveGroqKey(key);
      } catch (failure) {
        if (hasCode(failure, "validation_failed", "groq_key_rejected")) {
          setError(failure.detail ?? aiText.keyMissing);
          field.current?.focus();
          return;
        }

        throw failure;
      }

      onSaved(saved);
    });
  };

  return (
    <FormPage
      title={replacing ? "Заменить ключ Groq" : "Свой ключ Groq"}
      testId="groq-key-form"
      onClose={onClose}
      footer={<ActionButton text="Проверить и сохранить" progressKey="groq-key-save" testId="groq-key-save" onClick={save} />}
    >
      <Field
        ref={field}
        label="Ключ Groq"
        password
        plain
        hint={aiText.keyHint}
        value={value}
        error={error}
        enterKeyHint="done"
        testId="groq-key-input"
        onChange={next => {
          setValue(next);
          setError(null);
        }}
        onEnter={save}
      />
    </FormPage>
  );
}
