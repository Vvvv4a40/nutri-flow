import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import * as admin from "../api/admin";
import type { AdminDisagreement, AdminProduct, Invite } from "../api/admin";
import { ActionButton, GhostButton, Segmented, type SegmentedOption } from "../components/Buttons";
import { Badge, Card, EmptyState, Notice } from "../components/Containers";
import { Field } from "../components/Fields";
import { FormPage } from "../components/FormPage";
import { BodyText, Caption, Overline, SectionHeader } from "../components/Text";
import * as adminText from "../lib/adminText";
import * as nutritionText from "../lib/nutritionText";
import { registrationLink } from "../lib/registrationLinks";
import { describeError } from "../ui/describeError";
import { useRunner } from "../ui/uiContext";
import { useFocusLater } from "../ui/useFocusLater";

const parts: readonly SegmentedOption[] = [
  { text: "Жалобы", testId: "admin-part-review" },
  { text: "Продукты", testId: "admin-part-products" },
  { text: "Приглашения", testId: "admin-part-invites" },
];

// the administration page, only for the addresses of Admin:Emails on the server: reported products and barcode
// disagreements, any product of the shared catalog with its status, and the invite codes of the sign-up
export function AdminScreen({ onClose }: { onClose: () => void }) {
  const runner = useRunner();
  const focusLater = useFocusLater();
  const [part, setPart] = useState(0);
  const partSection = useRef<HTMLElement>(null);
  // an action often removes the button that had the focus (the card leaves the review, «Удалить» turns into
  // «Восстановить»), so the focus goes to the part and the result is said after that
  const settled = (text: string) => {
    focusLater(
      () => partSection.current,
      () => {
        runner.announce(text);
      },
    );
  };

  return (
    <FormPage title="Администрирование" testId="admin-form" onClose={onClose}>
      <Segmented label="Раздел администрирования" options={parts} selected={part} onSelect={setPart} />
      <section ref={partSection} className="nf-admin__part" aria-label={parts[part]?.text} tabIndex={-1}>
        <Settled.Provider value={settled}>
          {part === 0 ? <ReviewPart /> : part === 1 ? <ProductsPart /> : <InvitesPart />}
        </Settled.Provider>
      </section>
    </FormPage>
  );
}

const Settled = createContext<(text: string) => void>(() => undefined);

function Loading() {
  return (
    <p className="nf-caption" role="status" data-testid="admin-loading">
      Загружаю…
    </p>
  );
}

// a failed read with its own retry; the rest of the page stays usable
function LoadError({ error, onRetry, testId }: { error: unknown; onRetry: () => Promise<unknown>; testId: string }) {
  return (
    <Notice
      tone="danger"
      testId={testId}
      action={
        <GhostButton
          text="Повторить"
          onClick={async () => {
            await onRetry();
          }}
        />
      }
    >
      {describeError(error)}
    </Notice>
  );
}

function ReviewPart() {
  const review = useQuery(admin.catalogReviewQuery);
  if (review.isError) return <LoadError error={review.error} onRetry={review.refetch} testId="admin-review-error" />;
  if (review.isPending) return <Loading />;
  const { reported, disagreements } = review.data;
  if (reported.length === 0 && disagreements.length === 0) {
    return <EmptyState icon="check" title="Всё проверено" message={adminText.reviewEmpty} testId="admin-review-empty" />;
  }

  return (
    <>
      {reported.length > 0 && (
        <>
          <SectionHeader title="Жалобы и скрытые" detail={String(reported.length)} detailTestId="admin-reported-count" />
          {reported.map(product => (
            <ProductCard key={product.id} product={product} testId="admin-reported" />
          ))}
        </>
      )}
      {disagreements.length > 0 && (
        <>
          <SectionHeader title="Расхождения по штрихкоду" detail={String(disagreements.length)} detailTestId="admin-disagreement-count" />
          {disagreements.map(disagreement => (
            <DisagreementCard key={disagreement.id} disagreement={disagreement} />
          ))}
        </>
      )}
    </>
  );
}

function NutritionLine({ value, label }: { value: Parameters<typeof adminText.nutrition>[0]; label?: string }) {
  return (
    <p className="nf-caption nf-admin-card__values">
      {label !== undefined && <span className="nf-admin-card__label">{label} </span>}
      <span aria-hidden="true">{adminText.nutrition(value)}</span>
      <span className="nf-visually-hidden">На 100 граммов: {nutritionText.spokenNutrition(value)}</span>
    </p>
  );
}

// valuesLabel: names the values of the product when another set of values follows; firstAction: an action of the
// card's own, before the status actions
function ProductCard({
  product,
  valuesLabel,
  testId,
  children,
  firstAction,
}: {
  product: AdminProduct;
  valuesLabel?: string;
  testId: string;
  children?: ReactNode;
  firstAction?: ReactNode;
}) {
  const runner = useRunner();
  const settled = useContext(Settled);
  const client = useQueryClient();
  const status = adminText.status(product.status);
  const reports = adminText.reports(product);

  const apply = (action: adminText.StatusAction) =>
    runner.run(async () => {
      if (
        action.status === "Deleted" &&
        !(await runner.confirm(adminText.deleteTitle(product.name), adminText.deleteMessage, "Удалить", "Оставить", true))
      ) {
        return;
      }
      await admin.setProductStatus(product.id, action.status);
      await admin.refreshCatalogAdmin(client);
      settled(`«${product.name}»: ${adminText.status(action.status).text}`);
    });

  return (
    <Card testId={testId} className="nf-admin-card">
      <div className="nf-admin-card__head">
        {/* a heading per card: a screen reader moves through dozens of them by headings */}
        <h3 className="nf-text nf-text--strong nf-admin-card__name">{product.name}</h3>
        <Badge text={status.text} tone={status.tone} />
      </div>
      <NutritionLine value={product} {...(valuesLabel === undefined ? {} : { label: valuesLabel })} />
      <Caption>{adminText.details(product)}</Caption>
      {reports.length > 0 && (
        <div className="nf-badges" data-testid="admin-reports">
          {reports.map(text => (
            <Badge key={text} text={text} tone="warning" />
          ))}
        </div>
      )}
      {children}
      {(firstAction !== undefined || adminText.actions(product.status).length > 0) && (
        <div className="nf-admin-card__actions">
          {firstAction}
          {adminText.actions(product.status).map(action => (
            <GhostButton
              key={action.status}
              text={action.text}
              description={`${action.text} «${product.name}»`}
              danger={action.status === "Deleted"}
              testId={action.testId}
              onClick={() => apply(action)}
            />
          ))}
        </div>
      )}
    </Card>
  );
}

// the shared record keeps its numbers; the user who sent others got a personal version
function DisagreementCard({ disagreement }: { disagreement: AdminDisagreement }) {
  const runner = useRunner();
  const client = useQueryClient();
  const settled = useContext(Settled);
  const resolve = () =>
    runner.run(async () => {
      await admin.resolveDisagreement(disagreement.id);
      await admin.refreshCatalogAdmin(client);
      settled("Расхождение отмечено просмотренным");
    });

  return (
    <ProductCard
      product={disagreement.product}
      valuesLabel="В каталоге:"
      testId="admin-disagreement"
      firstAction={
        <GhostButton
          text="Отметить просмотренным"
          description={`Отметить просмотренным расхождение «${disagreement.product.name}»`}
          testId="admin-resolve"
          onClick={resolve}
        />
      }
    >
      <div className="nf-admin-card__compare">
        <Overline caption>Прислал пользователь</Overline>
        <BodyText>«{disagreement.submittedName}»</BodyText>
        <NutritionLine value={disagreement.submitted} />
      </div>
    </ProductCard>
  );
}

function ProductsPart() {
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState("");
  useEffect(() => {
    const text = query.trim();
    if (text === searched) return;
    const timer = setTimeout(() => {
      setSearched(text);
    }, 250);
    return () => {
      clearTimeout(timer);
    };
  }, [query, searched]);
  const products = useQuery({ ...admin.adminProductsQuery(searched), placeholderData: keepPreviousData });

  return (
    <>
      <Field
        accessibleLabel="Поиск продукта по названию, штрихкоду или номеру"
        placeholder="Название, штрихкод или номер"
        maxLength={200}
        enterKeyHint="search"
        testId="admin-search"
        value={query}
        onChange={setQuery}
        onEnter={() => {
          setSearched(query.trim());
        }}
      />
      {/* the count of a previous query is not said while the next one is on its way */}
      <p className="nf-visually-hidden" role="status">
        {searched !== "" && products.data !== undefined && !products.isPlaceholderData ? `Найдено: ${String(products.data.length)}` : ""}
      </p>
      {searched === "" ? (
        <Caption>{adminText.searchHint}</Caption>
      ) : products.isError ? (
        <LoadError error={products.error} onRetry={products.refetch} testId="admin-search-error" />
      ) : products.data === undefined ? (
        <Loading />
      ) : products.data.length === 0 ? (
        <EmptyState icon="search" title="Ничего не найдено" message={`В каталоге нет «${searched}».`} testId="admin-search-empty" />
      ) : (
        // the results of the previous query stay dimmed until the next ones arrive
        <div
          className={products.isPlaceholderData ? "nf-admin__results nf-admin__results--stale" : "nf-admin__results"}
          aria-busy={products.isPlaceholderData}
        >
          <SectionHeader title="Найденные продукты" detail={String(products.data.length)} />
          {products.data.map(product => (
            <ProductCard key={product.id} product={product} testId="admin-product" />
          ))}
        </div>
      )}
    </>
  );
}

function InvitesPart() {
  const runner = useRunner();
  const client = useQueryClient();
  const invites = useQuery(admin.invitesQuery);
  const [input, setInput] = useState<adminText.InviteInput>({ maxUses: "1", days: "14", note: "" });
  const [errors, setErrors] = useState<adminText.InviteErrors>({});
  const [createdId, setCreatedId] = useState<Invite["id"] | null>(null);
  const fields = useRef<Partial<Record<keyof adminText.InviteInput, HTMLInputElement | null>>>({});
  const now = new Date();

  const change = (key: keyof adminText.InviteInput) => (value: string) => {
    setInput(current => ({ ...current, [key]: value }));
    setErrors(current => ({ ...current, [key]: undefined }));
  };

  const create = async () => {
    const read = adminText.readInvite(input);
    if (!read.ok) {
      setErrors(read.errors);
      const first = (["maxUses", "days", "note"] as const).find(key => read.errors[key] !== undefined);
      if (first !== undefined) fields.current[first]?.focus();
      return;
    }

    await runner.run(async () => {
      const invite = await admin.createInvite(read.maxUses, read.days, read.note);
      setCreatedId(invite.id);
      client.setQueryData(admin.invitesQuery.queryKey, current => [invite, ...(current ?? []).filter(item => item.id !== invite.id)]);
      setInput(current => ({ ...current, note: "" }));
      await client.invalidateQueries({ queryKey: ["admin", "invites"] });
      runner.announce(`Приглашение создано, код ${invite.code}`);
    });
  };

  return (
    <>
      <Card testId="admin-invite-new">
        <Overline caption>Новое приглашение</Overline>
        <div className="nf-field-grid">
          <Field
            ref={element => {
              fields.current.maxUses = element;
            }}
            label="Сколько регистраций"
            digits
            plain
            error={errors.maxUses}
            testId="admin-invite-uses"
            value={input.maxUses}
            onChange={change("maxUses")}
          />
          <Field
            ref={element => {
              fields.current.days = element;
            }}
            label="Действует, дней"
            digits
            plain
            error={errors.days}
            testId="admin-invite-days"
            value={input.days}
            onChange={change("days")}
          />
        </div>
        <Field
          ref={element => {
            fields.current.note = element;
          }}
          label="Для кого"
          placeholder="Необязательно, видно только вам"
          maxLength={200}
          error={errors.note}
          testId="admin-invite-note"
          value={input.note}
          onChange={change("note")}
          onEnter={create}
        />
        <ActionButton text="Создать приглашение" secondary testId="admin-invite-create" onClick={create} />
      </Card>
      {invites.isError ? (
        <LoadError error={invites.error} onRetry={invites.refetch} testId="admin-invites-error" />
      ) : invites.isPending ? (
        <Loading />
      ) : invites.data.length === 0 ? (
        <Caption testId="admin-invites-empty">Приглашений пока нет.</Caption>
      ) : (
        <>
          <SectionHeader title="Выданные приглашения" detail={String(invites.data.length)} />
          {invites.data.map(invite => (
            <InviteCard key={invite.id} invite={invite} now={now} created={invite.id === createdId} />
          ))}
        </>
      )}
    </>
  );
}

function InviteCard({ invite, now, created }: { invite: Invite; now: Date; created: boolean }) {
  const runner = useRunner();
  const client = useQueryClient();
  const settled = useContext(Settled);
  const state = adminText.inviteState(invite, now);
  const highlight = created && state.active;
  const [copyStatus, setCopyStatus] = useState("");

  const copy = (format: "link" | "code") =>
    runner.run(async () => {
      setCopyStatus("");
      try {
        await navigator.clipboard.writeText(format === "link" ? registrationLink(location.origin, invite.code) : invite.code);
      } catch {
        await runner.alert("Не удалось скопировать", "Выделите код и скопируйте его вручную.", "Понятно");
        return;
      }
      const message = format === "link" ? "Ссылка скопирована. Отправьте её тому, кого приглашаете." : "Код скопирован.";
      setCopyStatus(message);
      runner.announce(message);
    });

  const disable = () =>
    runner.run(async () => {
      if (
        !(await runner.confirm(
          "Отключить приглашение?",
          `По коду ${invite.code} больше нельзя будет зарегистрироваться. Созданные аккаунты останутся.`,
          "Отключить",
          "Оставить",
          true,
        ))
      ) {
        return;
      }
      await admin.disableInvite(invite.id);
      client.setQueryData(admin.invitesQuery.queryKey, current =>
        current?.map(item => item.id === invite.id ? { ...item, isDisabled: true } : item));
      await client.invalidateQueries({ queryKey: ["admin", "invites"] });
      settled("Приглашение отключено");
    });

  return (
    <Card testId="admin-invite" className="nf-admin-card">
      {highlight && <Overline caption>Приглашение создано</Overline>}
      <div className="nf-admin-card__head">
        <code className={highlight ? "nf-admin-card__code nf-admin-card__code--large" : "nf-admin-card__code"} data-testid="admin-invite-code">
          {invite.code}
        </code>
        <Badge text={state.text} tone={state.active ? "accent" : "muted"} />
      </div>
      <Caption>
        {[adminText.inviteUses(invite), invite.note].filter(text => text !== null && text !== "").join(" · ")}
      </Caption>
      {/* a used, expired or disabled code lets nobody in: nothing to hand over or to stop */}
      {state.active && (
        <>
          <div className="nf-admin-card__actions">
            <GhostButton text="Скопировать ссылку" description={`Скопировать ссылку для кода ${invite.code}`} testId="admin-invite-copy-link" onClick={() => copy("link")} />
            <GhostButton text="Скопировать код" description={`Скопировать код ${invite.code}`} testId="admin-invite-copy" onClick={() => copy("code")} />
            <GhostButton text="Отключить" description={`Отключить код ${invite.code}`} danger testId="admin-invite-disable" onClick={disable} />
          </div>
          {copyStatus !== "" && <Caption>{copyStatus}</Caption>}
        </>
      )}
    </Card>
  );
}
