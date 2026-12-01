import { useCallback, useEffect, useRef, useState } from "react";
import type { AccountSummaryResponse } from "@gatorgainz/types";
import { getAccountSummary, SummaryApiError } from "./account-summary-api";

export type SummaryState =
  /** First load: nothing to show yet. */
  | { status: "loading"; data: null; error: "" }
  /** `refreshing` keeps the last good values on screen while a newer copy loads. */
  | { status: "ready"; data: AccountSummaryResponse; error: ""; refreshing: boolean }
  /** `data` is the last good copy for this account, if any, so a failed refresh doesn't blank the page. */
  | { status: "error"; data: AccountSummaryResponse | null; error: string };

/**
 * Loads GET /api/me/summary for one signed-in account. Mount it under a component keyed by the
 * user id, so another account always starts from an empty state (state is never shared or stored).
 *
 * - Responses for a superseded request, or for a different account id, are discarded.
 * - A 401 calls `onSessionExpired`; a response for another account calls `onAccountChanged`.
 * - `refresh()` returns a promise that settles when the new values are on screen.
 */
export function useAccountSummary(
  userId: string,
  callbacks: { onSessionExpired: () => void; onAccountChanged: () => void },
) {
  const [state, setState] = useState<SummaryState>({ status: "loading", data: null, error: "" });
  const latest = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  const refresh = useCallback(async () => {
    const request = ++latest.current;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setState((current) =>
      current.data ? { status: "ready", data: current.data, error: "", refreshing: true } : { status: "loading", data: null, error: "" },
    );
    try {
      const data = await getAccountSummary(abort.signal);
      if (request !== latest.current) return;
      if (data.account.id !== userId) {
        // The cookie now belongs to someone else (e.g. another tab signed in). Never render it.
        callbacksRef.current.onAccountChanged();
        return;
      }
      setState({ status: "ready", data, error: "", refreshing: false });
    } catch (error) {
      if (request !== latest.current || (error instanceof DOMException && error.name === "AbortError")) return;
      if (error instanceof SummaryApiError && error.status === 401) {
        callbacksRef.current.onSessionExpired();
        return;
      }
      const message = error instanceof SummaryApiError ? error.message : "We could not load your account data.";
      setState((current) => ({ status: "error", data: current.data, error: message }));
    }
  }, [userId]);

  useEffect(() => {
    void refresh();
    // Pick up changes saved in another tab when the user comes back to this one.
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      latest.current++;
      controller.current?.abort();
    };
  }, [refresh]);

  return { ...state, refresh };
}
