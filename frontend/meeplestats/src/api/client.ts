import { API_URL, Constants, JWT_STORAGE } from "../model/Constants";

export class ApiError extends Error {
  status: number;
  payload: unknown;

  constructor(message: string, status: number, payload?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.payload = payload;
  }
}

type UnauthorizedHandler = () => void;

let unauthorizedHandler: UnauthorizedHandler | null = null;

// Registered by AuthProvider so that any 401 coming from the API flips the auth state.
export const setUnauthorizedHandler = (handler: UnauthorizedHandler | null) => {
  unauthorizedHandler = handler;
};

export const storeSession = (username: string, token?: string) => {
  if (JWT_STORAGE === "localstorage" && token) {
    localStorage.setItem(Constants.jwtToken, token);
  }
  localStorage.setItem(Constants.username, username);
  localStorage.setItem(Constants.loggedIn, "true");
};

export const clearStoredSession = () => {
  localStorage.removeItem(Constants.jwtToken);
  localStorage.setItem(Constants.loggedIn, "false");
};

export const withAuth = (init: RequestInit = {}): RequestInit => {
  const headers = new Headers(init.headers ?? {});
  const options: RequestInit = { ...init, headers };

  if (JWT_STORAGE === "cookie") {
    options.credentials = "include";
  } else {
    const token = localStorage.getItem(Constants.jwtToken);
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }
  }

  return options;
};

export interface ApiFetchOptions {
  // When true a 401 does not trigger the global "session expired" handling (e.g. login, check-auth).
  skipUnauthorizedHandler?: boolean;
}

export const apiFetch = async (path: string, init: RequestInit = {}, options: ApiFetchOptions = {}): Promise<Response> => {
  const response = await fetch(`${API_URL}${path}`, withAuth(init));

  if (response.status === 401 && !options.skipUnauthorizedHandler) {
    clearStoredSession();
    unauthorizedHandler?.();
  }

  return response;
};

const parseBody = async (response: Response): Promise<unknown> => {
  const text = await response.text();
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

export const extractErrorMessage = (payload: unknown, fallback: string): string => {
  if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    for (const key of ["error", "msg", "message"]) {
      const value = record[key];
      if (typeof value === "string" && value.trim().length > 0) {
        return value;
      }
    }
  } else if (typeof payload === "string" && payload.trim().length > 0 && !payload.trim().startsWith("<")) {
    return payload;
  }
  return fallback;
};

export const apiJson = async <T>(path: string, init: RequestInit = {}, options: ApiFetchOptions = {}): Promise<T> => {
  let response: Response;
  try {
    response = await apiFetch(path, init, options);
  } catch (error) {
    throw new ApiError(error instanceof Error ? error.message : "Network error", 0);
  }

  const payload = await parseBody(response);

  if (!response.ok) {
    throw new ApiError(extractErrorMessage(payload, response.statusText || `Request failed (${response.status})`), response.status, payload);
  }

  return payload as T;
};

export const jsonBody = (data: unknown): RequestInit => ({
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(data),
});

export const errorMessage = (error: unknown, fallback = "Something went wrong"): string => {
  if (error instanceof ApiError || error instanceof Error) {
    return error.message || fallback;
  }
  return fallback;
};
