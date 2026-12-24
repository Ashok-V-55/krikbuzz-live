import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "../lib/api.js";

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const out = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    out[i] = rawData.charCodeAt(i);
  }
  return out;
}

/**
 * Accessible Web Push wicket notifications hook (B1).
 * - Requests permission ONLY on explicit user click (never on page load).
 * - Subscribes/unsubscribes cleanly via standard PushManager + VAPID.
 * - Handles unsupported browsers, denied permission, server-disabled, offline & errors gracefully.
 */
export function usePushNotifications({ matchId = "demo", token = null, isOffline = false } = {}) {
  const [supported] = useState(
    () =>
      typeof window !== "undefined" &&
      window.isSecureContext &&
      "serviceWorker" in navigator &&
      "PushManager" in window &&
      "Notification" in window
  );
  const [permission, setPermission] = useState(() =>
    typeof window !== "undefined" && "Notification" in window ? Notification.permission : "unsupported"
  );
  const [serverEnabled, setServerEnabled] = useState(null); // null = unknown
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState(null);

  useEffect(() => {
    if (!supported) return;
    let active = true;

    async function inspect() {
      try {
        const keyInfo = await apiRequest("/api/push/public-key");
        if (active) setServerEnabled(Boolean(keyInfo.enabled && keyInfo.publicKey));
      } catch {
        // leave unknown while offline
      }

      try {
        const reg = await navigator.serviceWorker.ready;
        const existing = await reg.pushManager.getSubscription();
        if (active) {
          setSubscribed(Boolean(existing));
          setPermission(Notification.permission);
        }
      } catch {
        // ignore
      }
    }
    inspect();

    return () => {
      active = false;
    };
  }, [supported]);

  const enable = useCallback(async () => {
    if (!supported) {
      setStatusMessage("Wicket push alerts are not supported in this browser.");
      return false;
    }
    if (isOffline) {
      setStatusMessage("Connect to the internet to enable wicket alerts.");
      return false;
    }

    setBusy(true);
    setStatusMessage(null);
    try {
      // Request permission STRICTLY inside explicit user click handler
      const perm = await Notification.requestPermission();
      setPermission(perm);
      if (perm !== "granted") {
        setStatusMessage(
          perm === "denied"
            ? "Notifications blocked in browser settings. Enable them to receive wicket alerts."
            : "Notification permission was dismissed."
        );
        return false;
      }

      const keyInfo = await apiRequest("/api/push/public-key");
      if (!keyInfo.enabled || !keyInfo.publicKey) {
        setServerEnabled(false);
        setStatusMessage("Wicket push alerts are not enabled on this server.");
        return false;
      }
      setServerEnabled(true);

      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(keyInfo.publicKey),
        });
      }

      await apiRequest(`/api/matches/${encodeURIComponent(matchId)}/push/subscribe`, {
        method: "POST",
        token: token || undefined,
        body: { subscription: sub.toJSON() },
      });

      setSubscribed(true);
      setStatusMessage("Wicket alerts enabled.");
      return true;
    } catch (err) {
      setStatusMessage(err?.message || "Could not enable wicket push alerts.");
      return false;
    } finally {
      setBusy(false);
    }
  }, [supported, isOffline, matchId, token]);

  const disable = useCallback(async () => {
    setBusy(true);
    setStatusMessage(null);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        const endpoint = sub.endpoint;
        await sub.unsubscribe().catch(() => {});
        if (!isOffline) {
          await apiRequest(`/api/matches/${encodeURIComponent(matchId)}/push/unsubscribe`, {
            method: "POST",
            token: token || undefined,
            body: { endpoint },
          }).catch(() => {});
        }
      }
      setSubscribed(false);
      setStatusMessage("Wicket alerts turned off.");
      return true;
    } catch (err) {
      setStatusMessage(err?.message || "Could not disable wicket alerts.");
      return false;
    } finally {
      setBusy(false);
    }
  }, [matchId, token, isOffline]);

  const toggle = useCallback(() => {
    if (subscribed) return disable();
    return enable();
  }, [subscribed, enable, disable]);

  return {
    supported,
    permission,
    serverEnabled,
    subscribed,
    busy,
    statusMessage,
    clearStatusMessage: () => setStatusMessage(null),
    toggle,
    enable,
    disable,
  };
}
