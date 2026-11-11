import * as accountApi from "../api/account";
import type { Account, AccountSettings } from "../api/account";
import { ApiException } from "../api/errors";
import { Emitter } from "../ui/emitter";

export type AccountApi = {
  me: () => Promise<Account>;
  login: (email: string, password: string) => Promise<Account>;
  logout: () => Promise<void>;
  getSettings: () => Promise<AccountSettings>;
};

const serverAccount: AccountApi = {
  me: () => accountApi.me(),
  login: accountApi.login,
  logout: accountApi.logout,
  getSettings: accountApi.getSettings,
};

// other tabs of this browser share the cookie: they hear about a change of the account through this key
export const accountChangeKey = "nutriflow.account-change";

function tellOtherTabs(accountId: string | null): void {
  try {
    localStorage.setItem(accountChangeKey, JSON.stringify({ accountId, at: Date.now() }));
  } catch {
    // another tab then learns about the change from its own next request
  }
}

// a tab showing one account must reload when another tab signed in someone else or signed out:
// otherwise it would show the old account while its requests already go with the new cookie
export function needsReload(shownAccountId: string | null, changeValue: string | null): boolean {
  if (changeValue === null) return false;
  try {
    const change = JSON.parse(changeValue) as { accountId?: unknown };
    const accountId = typeof change.accountId === "string" ? change.accountId : null;
    return accountId !== shownAccountId;
  } catch {
    return false;
  }
}

// starting: asking the server who is signed in; unavailable: it did not answer, so nothing is known yet
export type SessionStatus = "starting" | "unavailable" | "signed-out" | "signed-in";

const noSettings: AccountSettings = { theme: null, pendingMealSessionId: null };

// who uses the app. the cookie itself is HttpOnly: the client only learns from /api/auth/me whether it is valid
export class AccountSession extends Emitter {
  status: SessionStatus = "starting";
  account: Account | null = null;
  // what the account keeps for every device, read once at the sign-in
  settings: AccountSettings = noSettings;
  // false when the read failed: then an empty theme means "unknown", not "the account has none"
  settingsLoaded = false;
  // the sign-in screen tells why it is back: the cookie expired while the app was open
  expired = false;
  startError: unknown = null;

  constructor(
    private readonly api: AccountApi = serverAccount,
    private readonly broadcast: (accountId: string | null) => void = tellOtherTabs,
  ) {
    super();
  }

  // the account this tab shows; an expired sign-in shows none until someone signs in again
  get shownAccountId(): string | null {
    return this.status === "signed-in" ? (this.account?.id ?? null) : null;
  }

  async start(): Promise<void> {
    this.status = "starting";
    this.startError = null;
    this.emit();
    try {
      const account = await this.api.me();
      await this.enter(account);
    } catch (error) {
      if (error instanceof ApiException && error.status === 401) {
        this.status = "signed-out";
      } else {
        this.status = "unavailable";
        this.startError = error;
      }

      this.emit();
    }
  }

  // errors of a wrong password and the like go to the sign-in screen, which shows them at the fields
  async signIn(email: string, password: string): Promise<void> {
    const account = await this.api.login(email, password);
    await this.enter(account);
  }

  // any request of the app got a 401: the screen with the typed text stays saved on the device
  expire(): void {
    if (this.status !== "signed-in") return;
    this.status = "signed-out";
    this.expired = true;
    this.emit();
  }

  // only the server can remove the HttpOnly cookie: if it did not answer, the account stays, otherwise
  // a reload would bring it back while the screen said it was gone
  async signOut(): Promise<void> {
    await this.api.logout();
    this.leave();
  }

  // the account is gone on the server already
  deleted(): void {
    this.leave();
  }

  private leave(): void {
    this.status = "signed-out";
    this.account = null;
    this.settings = noSettings;
    this.settingsLoaded = false;
    this.expired = false;
    this.broadcast(null);
    this.emit();
  }

  private async enter(account: Account): Promise<void> {
    // without the settings the app still works: the theme of this device stays and no calculation is resumed
    try {
      this.settings = await this.api.getSettings();
      this.settingsLoaded = true;
    } catch {
      this.settings = noSettings;
      this.settingsLoaded = false;
    }

    const changed = this.account?.id !== account.id || this.status !== "signed-in";
    this.account = account;
    this.expired = false;
    this.status = "signed-in";
    if (changed) this.broadcast(account.id);
    this.emit();
  }
}
