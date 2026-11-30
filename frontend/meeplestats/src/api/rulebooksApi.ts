import { RulebookInterface, RulebookChatResponse } from "../model/Interfaces";
import { apiJson, jsonBody } from "./client";

// Fetch all rulebooks
export const fetchRulebooks = async (): Promise<RulebookInterface[]> => {
  return apiJson<RulebookInterface[]>("/rulebooks", { method: "GET" });
};

// Fetch a specific rulebook by ID
export const fetchRulebookById = async (id: string): Promise<RulebookInterface> => {
  return apiJson<RulebookInterface>(`/rulebook/${encodeURIComponent(id)}`, { method: "GET" });
};

// Upload a rulebook
export const uploadRulebook = async (
  file: File,
  gameId: string,
  gameName: string
): Promise<{ message: string; file_url: string }> => {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("game_id", gameId);
  formData.append("game_name", gameName);

  return apiJson<{ message: string; file_url: string }>("/upload-rulebook", { method: "POST", body: formData });
};

// Delete a rulebook
export const deleteRulebook = async (rulebookId: string): Promise<{ message: string }> => {
  return apiJson<{ message: string }>(`/rulebook/${encodeURIComponent(rulebookId)}`, { method: "DELETE" });
};

// Send a chat query to the backend
export const sendChatQuery = async (query: string, rulebookId: string, includeContext: boolean = false): Promise<RulebookChatResponse> => {
  return apiJson<RulebookChatResponse>("/rulebook-chat", {
    method: "POST",
    ...jsonBody({ query, rulebook_id: rulebookId, include_context: includeContext }),
  });
};