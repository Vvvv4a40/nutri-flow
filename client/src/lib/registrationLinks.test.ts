import { describe, expect, test } from "vitest";
import { readStartRoute } from "../Root";
import { readRegistrationInvite, registrationLink } from "./registrationLinks";

const code = "K7QX-29PR-MNA7";

describe("registration links", () => {
  test("round trips through a same-origin URL without putting the code in its path or query", () => {
    const url = new URL(registrationLink("https://nutriflow.example:8443", code));
    expect(url.origin).toBe("https://nutriflow.example:8443");
    expect(url.pathname).toBe("/register");
    expect(url.search).toBe("");
    expect(url.hash).toBe(`#invite=${code}`);
    expect(readStartRoute(url.pathname, url.search, url.hash)).toEqual({ kind: "register", invite: { code } });
  });

  test("recognizes lowercase and ungrouped codes without treating unrelated URLs as invitations", () => {
    expect(readRegistrationInvite("#invite=k7qx29prmna7")).toEqual({ code });
    expect(readRegistrationInvite("#section=invite")).toBeUndefined();
    expect(readStartRoute("/register", `?invite=${code}`)).toEqual({ kind: "register", invite: undefined });
    expect(readStartRoute("/", "", `#invite=${code}`)).toBeNull();
    expect(readStartRoute("/reset-password", "?user=id&token=token", `#invite=${code}`)).toEqual({
      kind: "reset", userId: "id", token: "token",
    });
  });

  test.each(["#invite=", "#invite=K7QX-29PR-MNL7", `#invite=${code}&invite=${code}`, "#invite=%FF"])(
    "returns an unreadable invite for %s",
    hash => {
      expect(readRegistrationInvite(hash)).toEqual({ code: null });
    },
  );
});
