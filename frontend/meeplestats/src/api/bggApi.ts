import { Game } from "../model/Interfaces";
import { ApiError, apiFetch, extractErrorMessage } from "./client";

const emptyGame = (): Omit<Game, "bgg_id" | "name" | "minPlayers" | "maxPlayers" | "playingTime" | "thumbnail" | "yearPublished"> => ({
  is_cooperative: false,
  notes: "",
  price: "0",
  isGifted: false,
  username: "",
});

const parseItem = (item: Element, fallbackId = ""): Game => ({
  bgg_id: item.getAttribute("id") || fallbackId,
  name: item.querySelector("name")?.getAttribute("value") || "",
  minPlayers: item.querySelector("minplayers")?.getAttribute("value") || "",
  maxPlayers: item.querySelector("maxplayers")?.getAttribute("value") || "",
  playingTime: item.querySelector("playingtime")?.getAttribute("value") || "",
  thumbnail: item.querySelector("image")?.textContent || item.querySelector("thumbnail")?.textContent || "",
  yearPublished: item.querySelector("yearpublished")?.getAttribute("value") || "Unknown",
  ...emptyGame(),
});

const fetchXml = async (path: string): Promise<Document> => {
  const response = await apiFetch(path, { method: "GET" });
  const text = await response.text();
  if (!response.ok) {
    let payload: unknown = text;
    try {
      payload = JSON.parse(text);
    } catch {
      // keep raw text
    }
    throw new ApiError(extractErrorMessage(payload, "BoardGameGeek request failed"), response.status, payload);
  }
  return new DOMParser().parseFromString(text, "text/xml");
};

// Search BGG by name; results are de-duplicated by bgg_id.
export const searchBggGames = async (query: string): Promise<Game[]> => {
  const trimmed = query.trim();
  if (trimmed.length < 3) {
    return [];
  }
  const xml = await fetchXml(`/bgg/search?query=${encodeURIComponent(trimmed)}`);
  const items = Array.from(xml.querySelectorAll("item")).map((item) => parseItem(item));
  const seen = new Set<string>();
  return items.filter((item) => {
    if (!item.bgg_id || seen.has(item.bgg_id)) {
      return false;
    }
    seen.add(item.bgg_id);
    return true;
  });
};

// Fetch the full BGG record of a single game.
export const fetchBggGame = async (id: string): Promise<Game | null> => {
  const xml = await fetchXml(`/bgg/thing?id=${encodeURIComponent(id)}`);
  const item = xml.querySelector("item");
  if (!item) {
    return null;
  }
  const game = parseItem(item, id);
  game.bgg_id = id;
  return game;
};
