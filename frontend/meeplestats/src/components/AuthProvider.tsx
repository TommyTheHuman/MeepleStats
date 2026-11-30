import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";
import { AppConfig, AuthContext, AuthStatus, defaultConfig } from "./AuthContext";
import { Constants } from "../model/Constants";
import { apiFetch, apiJson, clearStoredSession, setUnauthorizedHandler } from "../api/client";

interface ConfigResponse {
  registration_enabled?: boolean;
  rag_enabled?: boolean;
}

interface CheckAuthResponse {
  authenticated: boolean;
  username?: string;
}

const AuthProvider = ({ children }: Readonly<{ children: React.ReactNode }>) => {
  const [authStatus, setAuthStatusState] = useState<AuthStatus>("Initial");
  const [username, setUsernameState] = useState<string | null>(localStorage.getItem(Constants.username));
  const [config, setConfig] = useState<AppConfig>(defaultConfig);
  const statusRef = useRef<AuthStatus>("Initial");
  const { t } = useTranslation();

  const setAuthStatus = useCallback((status: AuthStatus) => {
    statusRef.current = status;
    setAuthStatusState(status);
  }, []);

  const setUsername = useCallback((value: string | null) => {
    if (value) {
      localStorage.setItem(Constants.username, value);
    }
    setUsernameState(value);
  }, []);

  useEffect(() => {
    // Any API call answered with 401 while we believe we are logged in means the session expired.
    setUnauthorizedHandler(() => {
      if (statusRef.current === "LoggedIn") {
        setAuthStatus("Anonymous");
        notifications.show({
          color: "yellow",
          title: t("SessionExpiredTitle", { defaultValue: "Session expired" }),
          message: t("SessionExpiredMessage", { defaultValue: "Please log in again." }),
        });
      }
    });
    return () => setUnauthorizedHandler(null);
  }, [setAuthStatus, t]);

  useEffect(() => {
    const checkAuth = async () => {
      try {
        const response = await apiFetch("/check-auth", { method: "GET" }, { skipUnauthorizedHandler: true });
        if (response.ok) {
          const data = (await response.json()) as CheckAuthResponse;
          if (data.username) {
            setUsername(data.username);
          }
          setAuthStatus("LoggedIn");
        } else {
          clearStoredSession();
          setAuthStatus("Anonymous");
        }
      } catch (error) {
        console.error("Error checking auth status:", error);
        setAuthStatus("Anonymous");
      }
    };

    const loadConfig = async () => {
      try {
        const data = await apiJson<ConfigResponse>("/config", { method: "GET" }, { skipUnauthorizedHandler: true });
        setConfig({
          registrationEnabled: data.registration_enabled !== false,
          ragEnabled: data.rag_enabled === true,
        });
      } catch (error) {
        console.error("Error loading server config:", error);
      }
    };

    checkAuth();
    loadConfig();
  }, [setAuthStatus, setUsername]);

  const context = useMemo(
    () => ({ authStatus, setAuthStatus, username, setUsername, config }),
    [authStatus, setAuthStatus, username, setUsername, config]
  );

  return <AuthContext.Provider value={context}>{children}</AuthContext.Provider>;
}

export default AuthProvider;