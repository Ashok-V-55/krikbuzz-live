import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { apiRequest } from "../lib/api.js";
import { clearAuth, loadAuth, saveAuth } from "../lib/storage.js";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [auth, setAuth] = useState(() => loadAuth());
  const [checking, setChecking] = useState(Boolean(loadAuth().token));

  useEffect(() => {
    const initial = loadAuth();
    if (!initial.token) {
      setChecking(false);
      return;
    }

    let active = true;
    apiRequest("/api/auth/me", { token: initial.token })
      .then((data) => {
        if (!active) return;
        saveAuth(initial.token, data.user);
        setAuth({ token: initial.token, user: data.user });
      })
      .catch((err) => {
        if (!active) return;
        // Clear session ONLY on HTTP 401 (invalid/expired token or deleted user).
        // Preserve token during offline reloads or transient network/503 errors.
        if (err?.status === 401) {
          clearAuth();
          setAuth({ token: null, user: null });
        }
      })
      .finally(() => {
        if (active) setChecking(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const signup = useCallback(async ({ email, password, name }) => {
    const data = await apiRequest("/api/auth/signup", {
      method: "POST",
      body: { email, password, name },
    });
    saveAuth(data.token, data.user);
    setAuth({ token: data.token, user: data.user });
    return data.user;
  }, []);

  const login = useCallback(async ({ email, password }) => {
    const data = await apiRequest("/api/auth/login", {
      method: "POST",
      body: { email, password },
    });
    saveAuth(data.token, data.user);
    setAuth({ token: data.token, user: data.user });
    return data.user;
  }, []);

  const logout = useCallback(() => {
    clearAuth();
    setAuth({ token: null, user: null });
  }, []);

  return (
    <AuthContext.Provider
      value={{
        token: auth.token,
        user: auth.user,
        checking,
        isAuthenticated: Boolean(auth.token && auth.user),
        isAdmin: auth.user?.role === "admin",
        signup,
        login,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
