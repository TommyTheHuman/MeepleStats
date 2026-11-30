export const Constants = {
  username: "username",
  loggedIn: "loggedIn",
  jwtToken: "jwt_token",
  colorScheme: "colorScheme",
  language: "language",
};

export const FilterTypes = {
  string: "string" as const,
  date: "date" as const,
  year: "year" as const,
  month: "month" as const,
};

export const API_URL = (import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");

export const JWT_STORAGE: "cookie" | "localstorage" =
  (import.meta.env.VITE_JWT_STORAGE || "cookie").toLowerCase() === "localstorage" ? "localstorage" : "cookie";

export const ENABLE_RAG = ["true", "1", "yes"].includes((import.meta.env.VITE_ENABLE_RAG || "").toLowerCase());

export const ALLOWED_HOSTS = (import.meta.env.VITE_ALLOWED_HOSTS || "")
  .split(",")
  .map((host: string) => host.trim())
  .filter((host: string) => host.length > 0);