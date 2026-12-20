import { useEffect, useRef, useState, type ReactNode } from "react";
import * as accountApi from "../api/account";
import { ActionButton, GhostButton } from "../components/Buttons";
import { Card, Notice } from "../components/Containers";
import { Field, SwitchRow } from "../components/Fields";
import { BodyText, Caption } from "../components/Text";
import type { AccountSession } from "../lib/accountSession";
import * as authText from "../lib/authText";
import type { RegistrationInvite } from "../lib/registrationLinks";
import { isStandalone } from "../platform/installPrompt";
import { useRunner } from "../ui/uiContext";

export type AuthRoute =
  | { kind: "sign-in" }
  | { kind: "register"; invite?: RegistrationInvite | undefined }
  | { kind: "email-sent"; email: string; resend: "confirmation" | "reset" }
  | { kind: "forgot" }
  | { kind: "privacy"; back: AuthRoute }
  | authText.AuthLink;

type Navigate = (route: AuthRoute) => void;

// a screen of its own before the app: the heading takes the focus, so a screen reader starts at the new screen
function AuthPage({ title, intro, children, testId }: { title: string; intro?: boolean; children: ReactNode; testId: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    scrollTo(0, 0);
  }, [title]);

  return (
    <main className="nf-welcome nf-auth" data-testid={testId}>
      <div className="nf-auth__column">
        <div className="nf-welcome__intro">
          <h1 ref={heading} tabIndex={-1} className={intro ? "nf-welcome__title" : "nf-auth__title"} data-testid="auth-title">
            {title}
          </h1>
          {intro && <p className="nf-welcome__tagline">{authText.tagline}</p>}
        </div>
        {children}
      </div>
    </main>
  );
}

// the email link opened in a browser tab, while an installed app on the iPhone keeps its own cookies
function InstalledAppHint() {
  return isStandalone() ? null : (
    <Caption testId="auth-installed-hint" className="nf-auth__hint">
      {authText.installedAppHint}
    </Caption>
  );
}

export function SignInScreen({ session, navigate }: { session: AccountSession; navigate: Navigate }) {
  const runner = useRunner();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const emailField = useRef<HTMLInputElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);

  const signIn = async () => {
    const emailProblem = authText.checkEmail(email);
    const passwordProblem = password === "" ? authText.passwordMissing : null;
    setEmailError(emailProblem);
    setPasswordError(passwordProblem);
    if (emailProblem !== null || passwordProblem !== null) {
      (emailProblem !== null ? emailField : passwordField).current?.focus();
      return;
    }

    await runner.run(async () => {
      try {
        await session.signIn(email.trim(), password);
      } catch (error) {
        if (authText.hasCode(error, "invalid_credentials", "account_locked")) {
          setPasswordError(error.code === "account_locked" ? authText.lockedOut : authText.invalidCredentials);
          passwordField.current?.focus();
          return;
        }

        if (authText.hasCode(error, "email_not_confirmed")) {
          setUnconfirmed(email.trim());
          setResent(false);
          // the focus stays on the button, so the notice appearing above would not be heard
          runner.announce(authText.notConfirmed(email.trim()));
          return;
        }

        throw error;
      }
    });
  };

  const resend = () =>
    runner.run(async () => {
      if (unconfirmed === null) return;
      await accountApi.resendConfirmation(unconfirmed);
      setResent(true);
      runner.announce(authText.emailSent);
    });

  return (
    <AuthPage title="NutriFlow" intro testId="auth-sign-in">
      {session.expired && (
        <Notice testId="auth-expired" icon="key" tone="accent">
          {authText.expired}
        </Notice>
      )}
      {unconfirmed !== null && (
        <Notice
          testId="auth-unconfirmed"
          action={<GhostButton text="Отправить ещё раз" testId="auth-resend" onClick={resend} />}
        >
          {resent ? `${authText.notConfirmed(unconfirmed)} ${authText.emailSent}` : authText.notConfirmed(unconfirmed)}
        </Notice>
      )}
      <Card className="nf-auth__fields">
        <Field
          ref={emailField}
          label="Почта"
          plain
          value={email}
          error={emailError}
          enterKeyHint="next"
          email
          autoComplete="username"
          testId="auth-email"
          onChange={value => {
            setEmail(value);
            setEmailError(null);
          }}
        />
        <Field
          ref={passwordField}
          label="Пароль"
          password
          value={password}
          error={passwordError}
          enterKeyHint="go"
          autoComplete="current-password"
          testId="auth-password"
          onChange={value => {
            setPassword(value);
            setPasswordError(null);
          }}
          onEnter={signIn}
        />
      </Card>
      <div className="nf-welcome__actions">
        <ActionButton text="Войти" className="nf-button--large" testId="auth-submit" onClick={signIn} />
        <GhostButton
          text="Забыли пароль?"
          testId="auth-forgot"
          onClick={() => {
            navigate({ kind: "forgot" });
          }}
        />
        <ActionButton
          text="Создать аккаунт"
          secondary
          testId="auth-register"
          onClick={() => {
            navigate({ kind: "register" });
          }}
        />
      </div>
    </AuthPage>
  );
}

export function RegisterScreen({ invite, navigate }: { invite?: RegistrationInvite | undefined; navigate: Navigate }) {
  const runner = useRunner();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState(invite?.code ?? "");
  const [readingPrivacy, setReadingPrivacy] = useState(false);
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Record<"email" | "password" | "code" | "consent", string | null>>({
    email: null,
    password: null,
    code: null,
    consent: null,
  });
  const emailField = useRef<HTMLInputElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);
  const codeField = useRef<HTMLInputElement>(null);
  const consentField = useRef<HTMLInputElement>(null);

  // the focus goes to the first field with a problem
  const show = (next: typeof errors) => {
    setErrors(next);
    const first = (["email", "password", "code", "consent"] as const).find(name => next[name] !== null);
    if (first === undefined) return true;
    ({ email: emailField, password: passwordField, code: codeField, consent: consentField })[first].current?.focus();
    return false;
  };

  const register = async () => {
    const valid = show({
      email: authText.checkEmail(email),
      password: authText.checkNewPassword(password),
      // the administrator signs up without a code, so only the server knows whether this address needs one
      code: null,
      consent: consent ? null : authText.consentMissing,
    });
    if (!valid) return;

    await runner.run(async () => {
      try {
        await accountApi.register(email.trim(), password, code, consent);
      } catch (error) {
        if (authText.hasCode(error, "invite_invalid")) {
          show({ email: null, password: null, code: code.trim() === "" ? authText.inviteMissing : authText.invalidInvite, consent: null });
          return;
        }

        const fromServer = {
          email: authText.fieldError(error, "email"),
          password: authText.fieldError(error, "password"),
          code: null,
          consent: authText.fieldError(error, "acceptedPrivacyPolicy"),
        };
        if (fromServer.email !== null || fromServer.password !== null || fromServer.consent !== null) {
          show(fromServer);
          return;
        }

        throw error;
      }

      navigate({ kind: "email-sent", email: email.trim(), resend: "confirmation" });
    });
  };

  const clear = (name: keyof typeof errors) => {
    setErrors(current => ({ ...current, [name]: null }));
  };

  // keep this component mounted so reading the policy does not discard the fields or save them outside the form
  if (readingPrivacy) {
    return (
      <PrivacyScreen onBack={() => {
        setReadingPrivacy(false);
      }} />
    );
  }

  const intro = invite?.code === null
    ? "Не удалось прочитать код из ссылки. Введите код вручную или попросите новую ссылку."
    : invite !== undefined && code === invite.code
      ? "Код из приглашения уже подставлен. Укажите почту и пароль."
      : "Регистрация по приглашению: код пришлёт тот, кто вас пригласил.";

  return (
    <AuthPage title="Создать аккаунт" testId="auth-register-screen">
      <BodyText muted testId="register-invite-intro">{intro}</BodyText>
      <Card className="nf-auth__fields">
        <Field
          ref={emailField}
          label="Почта"
          plain
          value={email}
          error={errors.email}
          enterKeyHint="next"
          email
          autoComplete="username"
          testId="register-email"
          onChange={value => {
            setEmail(value);
            clear("email");
          }}
        />
        <Field
          ref={passwordField}
          label="Пароль"
          password
          hint="Не короче 10 символов. Удобнее всего — фраза из нескольких слов."
          value={password}
          error={errors.password}
          enterKeyHint="next"
          autoComplete="new-password"
          testId="register-password"
          onChange={value => {
            setPassword(value);
            clear("password");
          }}
        />
        <Field
          ref={codeField}
          label="Код приглашения"
          plain
          placeholder="ABCD-EFGH-JKMN"
          value={code}
          error={errors.code}
          enterKeyHint="done"
          testId="register-code"
          onChange={value => {
            setCode(value);
            clear("code");
          }}
        />
        <SwitchRow
          ref={consentField}
          text="Согласен на обработку данных по политике конфиденциальности"
          checked={consent}
          error={errors.consent}
          testId="register-consent"
          onChange={checked => {
            setConsent(checked);
            clear("consent");
          }}
        />
        <GhostButton
          text="Политика конфиденциальности"
          className="nf-link"
          testId="register-privacy"
          onClick={() => {
            setReadingPrivacy(true);
          }}
        />
      </Card>
      <div className="nf-welcome__actions">
        <ActionButton text="Создать аккаунт" className="nf-button--large" testId="register-submit" onClick={register} />
        <GhostButton
          text="У меня уже есть аккаунт"
          testId="register-sign-in"
          onClick={() => {
            navigate({ kind: "sign-in" });
          }}
        />
      </div>
    </AuthPage>
  );
}

export function EmailSentScreen({ email, resend, navigate }: { email: string; resend: "confirmation" | "reset"; navigate: Navigate }) {
  const runner = useRunner();

  const sendAgain = () =>
    runner.run(async () => {
      await (resend === "confirmation" ? accountApi.resendConfirmation(email) : accountApi.forgotPassword(email));
      runner.announce("Письмо отправлено ещё раз.");
    });

  return (
    <AuthPage title="Проверьте почту" testId="auth-email-sent">
      <BodyText testId="auth-email-sent-text">{authText.emailSent}</BodyText>
      <BodyText muted>
        {resend === "confirmation"
          ? "Откройте ссылку из письма, затем войдите с почтой и паролем."
          : "Откройте ссылку из письма и задайте новый пароль."}
      </BodyText>
      <InstalledAppHint />
      <div className="nf-welcome__actions">
        <ActionButton
          text="Ко входу"
          className="nf-button--large"
          testId="auth-to-sign-in"
          onClick={() => {
            navigate({ kind: "sign-in" });
          }}
        />
        <GhostButton text="Отправить ещё раз" testId="auth-send-again" onClick={sendAgain} />
      </div>
    </AuthPage>
  );
}

export function ForgotPasswordScreen({ navigate }: { navigate: Navigate }) {
  const runner = useRunner();
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  const send = async () => {
    const problem = authText.checkEmail(email);
    setError(problem);
    if (problem !== null) {
      field.current?.focus();
      return;
    }

    await runner.run(async () => {
      await accountApi.forgotPassword(email.trim());
      navigate({ kind: "email-sent", email: email.trim(), resend: "reset" });
    });
  };

  return (
    <AuthPage title="Новый пароль" testId="auth-forgot-screen">
      <BodyText muted>Укажите почту аккаунта — пришлём ссылку, по которой можно задать новый пароль.</BodyText>
      <Card className="nf-auth__fields">
        <Field
          ref={field}
          label="Почта"
          plain
          value={email}
          error={error}
          enterKeyHint="send"
          email
          autoComplete="username"
          testId="forgot-email"
          onChange={value => {
            setEmail(value);
            setError(null);
          }}
          onEnter={send}
        />
      </Card>
      <div className="nf-welcome__actions">
        <ActionButton text="Отправить ссылку" className="nf-button--large" testId="forgot-submit" onClick={send} />
        <GhostButton
          text="Ко входу"
          testId="forgot-sign-in"
          onClick={() => {
            navigate({ kind: "sign-in" });
          }}
        />
      </div>
    </AuthPage>
  );
}

export function ResetPasswordScreen({ link, navigate }: { link: authText.AuthLink; navigate: Navigate }) {
  const runner = useRunner();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<"form" | "done" | "expired">(link.userId === "" || link.token === "" ? "expired" : "form");
  const field = useRef<HTMLInputElement>(null);
  const status = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (state !== "form") status.current?.focus();
  }, [state]);

  const save = async () => {
    const problem = authText.checkNewPassword(password);
    setError(problem);
    if (problem !== null) {
      field.current?.focus();
      return;
    }

    await runner.run(async () => {
      try {
        await accountApi.resetPassword(link.userId, link.token, password);
        setState("done");
      } catch (error) {
        if (authText.hasCode(error, "link_expired")) {
          setState("expired");
          return;
        }

        const fromServer = authText.fieldError(error, "newPassword");
        if (fromServer !== null) {
          setError(fromServer);
          field.current?.focus();
          return;
        }

        throw error;
      }
    });
  };

  return (
    <AuthPage title="Новый пароль" testId="auth-reset-screen">
      {state === "form" ? (
        <>
          <Card className="nf-auth__fields">
            <Field
              ref={field}
              label="Новый пароль"
              password
              hint="Не короче 10 символов."
              value={password}
              error={error}
              enterKeyHint="done"
              autoComplete="new-password"
              testId="reset-password"
              onChange={value => {
                setPassword(value);
                setError(null);
              }}
              onEnter={save}
            />
          </Card>
          <div className="nf-welcome__actions">
            <ActionButton text="Сохранить пароль" className="nf-button--large" testId="reset-submit" onClick={save} />
          </div>
        </>
      ) : (
        <>
          <p ref={status} tabIndex={-1} className="nf-text" data-testid="reset-status">
            {state === "done"
              ? "Пароль изменён. Войдите с новым паролем: на остальных устройствах вход тоже нужно повторить."
              : authText.linkExpired}
          </p>
          {state === "done" && <InstalledAppHint />}
          <div className="nf-welcome__actions">
            {state === "done" ? (
              <ActionButton
                text="Войти"
                className="nf-button--large"
                testId="auth-to-sign-in"
                onClick={() => {
                  navigate({ kind: "sign-in" });
                }}
              />
            ) : (
              <ActionButton
                text="Запросить новое письмо"
                className="nf-button--large"
                testId="reset-request-again"
                onClick={() => {
                  navigate({ kind: "forgot" });
                }}
              />
            )}
          </div>
        </>
      )}
    </AuthPage>
  );
}

export function ConfirmEmailScreen({ link, navigate }: { link: authText.AuthLink; navigate: Navigate }) {
  const [state, setState] = useState<"pending" | "done" | "expired" | "failed">(
    link.userId === "" || link.token === "" ? "expired" : "pending",
  );
  const [attempt, setAttempt] = useState(0);
  const status = useRef<HTMLParagraphElement>(null);

  // the link is used once on opening; a repeat after a failed network only confirms an already confirmed address
  useEffect(() => {
    if (state !== "pending") return;
    let current = true;
    accountApi.confirmEmail(link.userId, link.token).then(
      () => {
        if (current) setState("done");
      },
      (error: unknown) => {
        if (current) setState(authText.hasCode(error, "link_expired", "invalid_request") ? "expired" : "failed");
      },
    );
    return () => {
      current = false;
    };
  }, [attempt, link, state]);

  useEffect(() => {
    if (state !== "pending") status.current?.focus();
  }, [state]);

  const text = {
    pending: "Подтверждаю почту…",
    done: "Почта подтверждена. Теперь войдите с почтой и паролем.",
    expired: `${authText.linkExpired} Войдите с почтой и паролем — на экране входа можно отправить письмо ещё раз.`,
    failed: "Не удалось подтвердить почту: нет связи с сервером. Проверьте подключение и повторите.",
  }[state];

  return (
    <AuthPage title="Подтверждение почты" testId="auth-confirm-screen">
      <p ref={status} tabIndex={-1} className="nf-text" role="status" data-testid="confirm-status">
        {text}
      </p>
      {state === "done" && <InstalledAppHint />}
      {state !== "pending" && (
        <div className="nf-welcome__actions">
          {state === "failed" && (
            <ActionButton
              text="Повторить"
              className="nf-button--large"
              testId="confirm-retry"
              onClick={() => {
                setState("pending");
                setAttempt(value => value + 1);
              }}
            />
          )}
          <ActionButton
            text="Ко входу"
            secondary={state === "failed"}
            className="nf-button--large"
            testId="auth-to-sign-in"
            onClick={() => {
              navigate({ kind: "sign-in" });
            }}
          />
        </div>
      )}
    </AuthPage>
  );
}

export function PrivacyScreen({
  onBack,
  loadOperator = accountApi.getOperator,
}: {
  onBack: () => void;
  loadOperator?: (signal: AbortSignal) => Promise<accountApi.OperatorInfo>;
}) {
  const [operator, setOperator] = useState<accountApi.OperatorInfo | "failed" | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    loadOperator(controller.signal).then(
      info => {
        setOperator(info);
      },
      () => {
        if (!controller.signal.aborted) setOperator("failed");
      },
    );
    return () => {
      controller.abort();
    };
  }, [loadOperator]);

  return (
    <AuthPage title="Политика конфиденциальности" testId="auth-privacy">
      <Card className="nf-auth__policy">
        <BodyText strong>Кто отвечает за данные</BodyText>
        {operator === null && <BodyText testId="privacy-operator">Загружаем сведения об операторе…</BodyText>}
        {operator === "failed" && (
          <BodyText testId="privacy-operator">{authText.operatorUnavailable}</BodyText>
        )}
        {operator !== null && operator !== "failed" && (
          <BodyText testId="privacy-operator">
            {authText.operatorLine(operator.name, operator.contact)}
          </BodyText>
        )}
        <BodyText strong>Что мы храним</BodyText>
        <BodyText>
          Почту и пароль в виде необратимого хеша, ваш дневник, цели, блюда, добавленные продукты и фото этикеток, выбранную
          тему, счётчики использования распознавания за день и, если вы его указали, свой ключ Groq в зашифрованном виде.
        </BodyText>
        <BodyText strong>Зачем</BodyText>
        <BodyText>Только чтобы вести ваш дневник питания и пускать в него вас и никого больше.</BodyText>
        <BodyText strong>Кто видит и куда передаётся</BodyText>
        <BodyText>
          Ваш дневник, блюда и фото видите только вы. Описания еды, голос и фото этикеток отправляются в сервис
          распознавания Groq, чтобы посчитать КБЖУ. Адрес вашей почты получает почтовый сервис, через который уходят письма
          подтверждения и сброса пароля.
        </BodyText>
        <BodyText strong>Где хранится</BodyText>
        {operator !== null && operator !== "failed" ? (
          <BodyText testId="privacy-country">{authText.hostingLine(operator.hostingCountry)}</BodyText>
        ) : (
          <BodyText>Страна сервера указана в сведениях об операторе выше.</BodyText>
        )}
        <BodyText strong>Резервные копии и удаление</BodyText>
        <BodyText>
          Раз в сутки делается зашифрованная резервная копия базы и фото. Копии хранятся до пяти недель, поэтому после
          удаления аккаунта данные исчезают из них не сразу.
        </BodyText>
        <BodyText>«Настройки» → «Удалить аккаунт» удаляет аккаунт, дневник, блюда, личные продукты и фото.</BodyText>
      </Card>
      <div className="nf-welcome__actions">
        <ActionButton text="Назад" secondary testId="privacy-back" onClick={onBack} />
      </div>
    </AuthPage>
  );
}
