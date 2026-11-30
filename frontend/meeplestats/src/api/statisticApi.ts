import { StaticResponse } from "../model/Interfaces";
import { ApiError, apiFetch, extractErrorMessage } from "./client";

const isStatisticPayload = (payload: unknown): payload is StaticResponse =>
  !!payload && typeof payload === "object" && "type" in payload && "value" in payload;

export const fetchStatistics = async (endpoint: string, params: Record<string, string> = {}): Promise<StaticResponse> => {
  const queryString = new URLSearchParams(params).toString();
  const response = await apiFetch(`/${endpoint}${queryString ? `?${queryString}` : ""}`, { method: "GET" });

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  // Some statistics answer with a non-2xx status but still return a renderable "empty" payload.
  if (isStatisticPayload(payload)) {
    return payload;
  }

  if (!response.ok) {
    throw new ApiError(extractErrorMessage(payload, `Failed to fetch ${endpoint}`), response.status, payload);
  }

  throw new ApiError(`Unexpected response from ${endpoint}`, response.status, payload);
};