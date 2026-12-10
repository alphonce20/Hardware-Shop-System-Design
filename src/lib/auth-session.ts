import type { AuthChangeEvent, Session, SupabaseClient } from "@supabase/supabase-js";

type SessionSource = Pick<SupabaseClient["auth"], "getSession" | "onAuthStateChange">;

export function restoreAuthSession(
  auth: SessionSource,
  onSession: (session: Session | null) => void,
  onError: (error: unknown) => void,
): () => void {
  let active = true;
  let revision = 0;
  const { data: { subscription } } = auth.onAuthStateChange((event: AuthChangeEvent, session: Session | null) => {
    if (!active || event === "INITIAL_SESSION") return;
    revision += 1;
    onSession(session);
  });
  const initialRevision = revision;
  void auth.getSession().then(({ data, error }) => {
    if (!active || revision !== initialRevision) return;
    if (error) onError(error);
    else onSession(data.session);
  }).catch((error: unknown) => {
    if (active && revision === initialRevision) onError(error);
  });

  return () => {
    active = false;
    subscription.unsubscribe();
  };
}
