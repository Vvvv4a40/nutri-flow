import { useState, type Ref } from "react";
import type { MealSession } from "../api/meals";
import { GhostButton } from "../components/Buttons";
import { Card, EmptyState, IconTile } from "../components/Containers";
import { cx, toneClass } from "../components/cx";
import { Expander } from "../components/Containers";
import { BodyText, Caption, Overline } from "../components/Text";
import * as captureText from "../lib/captureText";
import { today } from "../lib/dates";
import { DishPreview } from "./DishPreview";

// the calculation of an own dish before it is saved: status, questions, the dish and the input history.
// ref: the status takes the focus after a new calculation, it is the first thing to read
export function SessionPreview({
  session,
  enabled = true,
  onAddProduct,
  onRefresh,
  onAnswer,
  ref,
}: {
  session: MealSession;
  enabled?: boolean;
  // the name of an ingredient without nutrition, for a new catalog product
  onAddProduct: (name: string) => unknown;
  onRefresh: () => unknown;
  // the clarification field is below the dishes: this brings the focus there
  onAnswer: () => unknown;
  ref?: Ref<HTMLDivElement>;
}) {
  const [historyShown, setHistoryShown] = useState(false);
  const status = captureText.status(session, today());
  const issues = captureText.visibleIssues(session);

  return (
    <>
      <div ref={ref} className={cx("nf-preview-status", toneClass(status.tone))} tabIndex={-1} data-testid="draft-status-card">
        <IconTile icon={status.icon} tone={status.tone} />
        <div className="nf-preview-status__text">
          <p className="nf-overline nf-preview-status__context">{status.context}</p>
          <p className="nf-preview-status__title" data-testid="draft-status">
            {status.title}
          </p>
          <Caption>{status.hint}</Caption>
        </div>
      </div>

      {(session.clarificationQuestions.length > 0 || issues.length > 0) && (
        <Card>
          {session.clarificationQuestions.length > 0 && (
            <>
              <Overline>Ответьте в поле уточнения</Overline>
              <ol className="nf-questions" role="list" data-testid="draft-questions">
                {session.clarificationQuestions.map((question, index) => (
                  <li key={question} className="nf-questions__item">
                    <span className="nf-questions__number" aria-hidden="true">
                      {index + 1}
                    </span>
                    <span className="nf-text">{question}</span>
                  </li>
                ))}
              </ol>
              <GhostButton text="Ответить на вопросы" className="nf-issues__action" testId="draft-answer" enabled={enabled} onClick={onAnswer} />
            </>
          )}
          {issues.length > 0 && (
            <>
              <Overline>Что проверить</Overline>
              <ul className="nf-issues" role="list" data-testid="draft-issues">
                {issues.map((issue, index) => (
                  <li key={index} className="nf-issues__item">
                    <span className="nf-text nf-text--strong">{captureText.issueTitle(issue)}</span>
                    <span className="nf-caption">{captureText.issueText(issue)}</span>
                    {/* the next step sits next to the problem, not only in the dish card further down */}
                    {issue.code === "product_not_found" && issue.ingredientName !== null && (
                      <GhostButton
                        text="Добавить пищевую ценность"
                        className="nf-issues__action"
                        testId="draft-issue-add-product"
                        enabled={enabled}
                        description={`Добавить пищевую ценность продукта «${issue.ingredientName}»`}
                        onClick={() => onAddProduct(issue.ingredientName ?? "")}
                      />
                    )}
                  </li>
                ))}
              </ul>
              {/* a product added in the catalog, not from this calculation, reaches it only after a refresh */}
              {issues.some(issue => issue.code === "product_not_found") && (
                <div className="nf-preview-refresh">
                  <Caption>Добавили продукт в разделе «Продукты»?</Caption>
                  <GhostButton
                    text="Обновить расчёт"
                    description="Обновить расчёт после добавления продуктов"
                    className="nf-issues__action"
                    testId="draft-refresh"
                    enabled={enabled}
                    onClick={onRefresh}
                  />
                </div>
              )}
            </>
          )}
        </Card>
      )}

      {session.dishes.map((dish, index) => (
        <DishPreview key={index} dish={dish} />
      ))}

      {session.dishes.length === 0 && (
        <EmptyState
          icon="sparkle"
          title="Состав пока не определён"
          message="Добавьте описание еды ниже или ответьте на вопросы."
          testId="draft-empty"
        />
      )}

      {session.messages.length > 0 && (
        <Card>
          <Expander
            title={`История ввода · ${String(session.messages.length)}`}
            expanded={historyShown}
            onExpandedChange={setHistoryShown}
            testId="draft-history-toggle"
          >
            <div className="nf-history" data-testid="draft-history">
              {session.messages.map((message, index) => (
                <div key={index} className="nf-history__item">
                  <p className="nf-overline">{captureText.historyTitle(index)}</p>
                  <BodyText muted className="nf-history__text">
                    {message}
                  </BodyText>
                </div>
              ))}
            </div>
          </Expander>
        </Card>
      )}
    </>
  );
}
