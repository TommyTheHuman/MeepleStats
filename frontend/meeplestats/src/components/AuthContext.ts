import { createContext } from "react";

export type AuthStatus = "Initial" | "Anonymous" | "LoggedIn";

export interface AppConfig {
  registrationEnabled: boolean;
  ragEnabled: boolean;
}

export type AuthContextType = {
  authStatus: AuthStatus,
  setAuthStatus: (status: AuthStatus) => void,
  username: string | null,
  setUsername: (username: string | null) => void,
  config: AppConfig,
}

export const defaultConfig: AppConfig = {
  registrationEnabled: true,
  ragEnabled: false,
};

export const AuthContext = createContext<AuthContextType>({
  authStatus: "Initial",
  setAuthStatus: () => {},
  username: null,
  setUsername: () => {},
  config: defaultConfig,
});