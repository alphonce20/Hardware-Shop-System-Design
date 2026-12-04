export const INACTIVITY_LIMIT_MS = 60 * 60 * 1000;

const STORAGE_PREFIX = "hardware-last-activity:";

export function sessionActivityKey(accessToken: string): string {
  const payload = accessToken.split(".")[1];
  if (!payload) throw new Error("Session token has no payload.");
  const claims: unknown = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
  if (!claims || typeof claims !== "object" || !("session_id" in claims) || typeof claims.session_id !== "string" || !claims.session_id) {
    throw new Error("Session token has no session ID.");
  }
  return STORAGE_PREFIX + claims.session_id;
}

export function remainingInactivityTime(storage: Storage, key: string, now = Date.now()): number {
  const stored = storage.getItem(key);
  if (stored === null) {
    storage.setItem(key, String(now));
    return INACTIVITY_LIMIT_MS;
  }
  const lastActivity = Number(stored);
  if (!stored.trim() || !Number.isFinite(lastActivity) || lastActivity > now) {
    throw new Error("Invalid session activity timestamp.");
  }
  return Math.max(0, INACTIVITY_LIMIT_MS - (now - lastActivity));
}

export function monitorInactivity(
  key: string,
  onExpire: () => void,
  onError: (error: unknown) => void,
): () => void {
  let timer: ReturnType<typeof setTimeout>;
  let stopped = false;
  const activityEvents = ["pointerdown", "keydown", "touchstart", "wheel", "input"];

  function check(recordActivity = false) {
    if (stopped) return;
    try {
      const remaining = remainingInactivityTime(localStorage, key);
      if (remaining === 0) {
        stop();
        onExpire();
        return;
      }
      if (recordActivity && document.visibilityState === "visible") {
        localStorage.setItem(key, String(Date.now()));
      }
      clearTimeout(timer);
      timer = setTimeout(check, recordActivity && document.visibilityState === "visible" ? INACTIVITY_LIMIT_MS : remaining);
    } catch (error) {
      stop();
      onError(error);
    }
  }

  function activity() {
    check(true);
  }

  function storageChanged(event: StorageEvent) {
    if (event.key === key || event.key === null) check();
  }

  function stop() {
    stopped = true;
    clearTimeout(timer);
    for (const event of activityEvents) window.removeEventListener(event, activity);
    window.removeEventListener("storage", storageChanged);
    window.removeEventListener("focus", checkOnReturn);
    document.removeEventListener("visibilitychange", checkOnReturn);
  }

  function checkOnReturn() {
    check();
  }

  for (const event of activityEvents) window.addEventListener(event, activity, { passive: true });
  window.addEventListener("storage", storageChanged);
  window.addEventListener("focus", checkOnReturn);
  document.addEventListener("visibilitychange", checkOnReturn);
  check();
  return stop;
}
