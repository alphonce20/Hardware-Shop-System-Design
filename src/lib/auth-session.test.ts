import { describe, expect, it, vi } from "vitest";
import { AuthRetryableFetchError, type AuthChangeEvent, type Session } from "@supabase/supabase-js";
import { restoreAuthSession } from "./auth-session";

type SessionSource = Parameters<typeof restoreAuthSession>[0];

function session(userId: string): Session {
  return {
    access_token: "access",
    refresh_token: "refresh",
    token_type: "bearer",
    expires_in: 3600,
    user: { id: userId, app_metadata: {}, user_metadata: {}, aud: "authenticated", created_at: "" },
  };
}

function source() {
  let notify: (event: AuthChangeEvent, current: Session | null) => void = () => {};
  const unsubscribe = vi.fn();
  let resolve!: (value: Awaited<ReturnType<SessionSource["getSession"]>>) => void;
  const result = new Promise<Awaited<ReturnType<SessionSource["getSession"]>>>((done) => { resolve = done; });
  const auth: SessionSource = {
    getSession: () => result,
    onAuthStateChange: (callback) => {
      notify = callback;
      return { data: { subscription: { id: "test", callback, unsubscribe } } };
    },
  };
  return { auth, notify: (event: AuthChangeEvent, current: Session | null) => notify(event, current), resolve, unsubscribe };
}

describe("session restoration", () => {
  it.each(["owner", "operator"])("restores a saved %s session after startup", async (user) => {
    const mock = source();
    const onSession = vi.fn();
    restoreAuthSession(mock.auth, onSession, vi.fn());
    expect(onSession).not.toHaveBeenCalled();
    mock.resolve({ data: { session: session(user) }, error: null });
    await vi.waitFor(() => expect(onSession).toHaveBeenCalledWith(session(user)));
  });

  it("reports a missing session only after restoration finishes", async () => {
    const mock = source();
    const onSession = vi.fn();
    restoreAuthSession(mock.auth, onSession, vi.fn());
    expect(onSession).not.toHaveBeenCalled();
    mock.resolve({ data: { session: null }, error: null });
    await vi.waitFor(() => expect(onSession).toHaveBeenCalledWith(null));
  });

  it("uses refreshed tokens and does not let a stale startup result undo logout", async () => {
    const mock = source();
    const onSession = vi.fn();
    restoreAuthSession(mock.auth, onSession, vi.fn());
    const refreshed = { ...session("owner"), access_token: "refreshed" };
    mock.notify("TOKEN_REFRESHED", refreshed);
    mock.notify("SIGNED_OUT", null);
    mock.resolve({ data: { session: session("owner") }, error: null });
    await Promise.resolve();
    expect(onSession.mock.calls).toEqual([[refreshed], [null]]);
  });

  it("surfaces restoration failures without treating an initial null event as logout", async () => {
    const mock = source();
    const onSession = vi.fn();
    const onError = vi.fn();
    restoreAuthSession(mock.auth, onSession, onError);
    mock.notify("INITIAL_SESSION", null);
    const error = new AuthRetryableFetchError("network unavailable", 0);
    mock.resolve({ data: { session: null }, error });
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(error));
    expect(onSession).not.toHaveBeenCalled();
  });

  it("allows a later sign-in to recover after a transient restoration failure", async () => {
    const mock = source();
    const onSession = vi.fn();
    const onError = vi.fn();
    restoreAuthSession(mock.auth, onSession, onError);
    mock.resolve({ data: { session: null }, error: new AuthRetryableFetchError("offline", 0) });
    await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
    mock.notify("SIGNED_IN", session("operator"));
    expect(onSession).toHaveBeenCalledWith(session("operator"));
  });

  it("unsubscribes and ignores late startup results after unmount", async () => {
    const mock = source();
    const onSession = vi.fn();
    const stop = restoreAuthSession(mock.auth, onSession, vi.fn());
    stop();
    mock.resolve({ data: { session: session("owner") }, error: null });
    await Promise.resolve();
    expect(mock.unsubscribe).toHaveBeenCalledOnce();
    expect(onSession).not.toHaveBeenCalled();
  });
});
