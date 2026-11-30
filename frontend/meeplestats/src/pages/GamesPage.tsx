import { useCallback, useEffect, useState } from "react";
import { Game } from "../model/Interfaces";
import { Button, Container, Grid, Modal, Paper, useMantineColorScheme, Text, Title, Image, Autocomplete, Group, Divider, ActionIcon, Stack, Tooltip } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";
import GameCard from "../components/GameCard";
import { IconPlus } from "@tabler/icons-react";
import { SiBoardgamegeek } from "react-icons/si";
import { useTranslation } from "react-i18next";
import { apiJson, errorMessage, jsonBody } from "../api/client";
import { fetchBggGame, searchBggGames } from "../api/bggApi";

interface ApiResponseItem {
  bgg_id: string;
  name: string;
  min_players: string;
  max_players: string;
  average_duration: string;
  image: {
    url: string;
  };
  is_cooperative: boolean;
  notes: string;
  price: string;
  isGifted: boolean;
  username: string;
  location?: string;
}

const GamesPage = () => {

  const { colorScheme } = useMantineColorScheme();
  const isDarkMode = colorScheme === "dark";

  const [games, setGames] = useState<Game[]>([]);
  const [query, setQuery] = useState("");
  const [debouncedQuery] = useDebouncedValue(query, 400);
  const [suggestions, setSuggestions] = useState<Game[]>([]);
  const [selectedGame, setSelectedGame] = useState<Game | null>(null);
  const [adding, setAdding] = useState(false);
  const [modalOpened, setModalOpened] = useState(false);

  const { t } = useTranslation();

  const fetchGames = useCallback(async () => {
    try {
      const [data, bgg_ids] = await Promise.all([
        apiJson<ApiResponseItem[]>("/games", { method: "GET" }),
        apiJson<string[]>("/getGamesWithRules", { method: "GET" }).catch(() => [] as string[]),
      ]);

      const mappedGames = data.map((game) => ({
        bgg_id: game.bgg_id,
        name: game.name,
        minPlayers: game.min_players,
        maxPlayers: game.max_players,
        playingTime: game.average_duration,
        thumbnail: game.image?.url ?? "",
        yearPublished: "Unknown",
        is_cooperative: game.is_cooperative,
        notes: game.notes,
        price: game.price || "", // Ensure price field is included
        isGifted: game.isGifted || false, // Ensure isGift field is included
        username: game.username || "",
        hasRules: bgg_ids.includes(game.bgg_id), // Add hasRules flag based on bgg_ids
        location: game.location || "", // Ensure location field is included
      }));

      // Sort games by name
      mappedGames.sort((a, b) => a.name.localeCompare(b.name));

      setGames(mappedGames);
    } catch (error) {
      notifications.show({
        color: "red",
        title: t("Error", { defaultValue: "Error" }),
        message: errorMessage(error, t("GamesPageLoadError", { defaultValue: "Unable to load the collection" })),
      });
    }
  }, [t]);

  useEffect(() => {
    fetchGames();
  }, [fetchGames]);

  useEffect(() => {
    let cancelled = false;
    if (debouncedQuery.trim().length < 3) {
      setSuggestions([]);
      return;
    }
    searchBggGames(debouncedQuery)
      .then((items) => {
        if (!cancelled) setSuggestions(items);
      })
      .catch((error) => {
        if (cancelled) return;
        setSuggestions([]);
        notifications.show({
          color: "red",
          title: t("Error", { defaultValue: "Error" }),
          message: errorMessage(error, t("BggSearchError", { defaultValue: "BoardGameGeek search failed" })),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedQuery, t]);

  const selectGame = async (id: string) => {
    try {
      const game = await fetchBggGame(id);
      setSelectedGame(game);
    } catch (error) {
      notifications.show({
        color: "red",
        title: t("Error", { defaultValue: "Error" }),
        message: errorMessage(error, t("BggDetailsError", { defaultValue: "Unable to load game details" })),
      });
    }
  };

  const addGame = async () => {
    if (!selectedGame || adding) return;
    setAdding(true);
    const gameName = selectedGame.name;

    try {
      await apiJson("/addGame", { method: "POST", ...jsonBody({ game_id: selectedGame.bgg_id }) });
      notifications.show({
        color: "green",
        title: t("Success", { defaultValue: "Success" }),
        message: t("GamesPageGameAdded", { defaultValue: "{{name}} added to your collection", name: gameName }),
      });
      handleCloseModal();
      fetchGames();
    } catch (error) {
      notifications.show({
        color: "red",
        title: t("Error", { defaultValue: "Error" }),
        message: errorMessage(error, t("GamesPageGameAddError", { defaultValue: "Unable to add the game" })),
      });
    } finally {
      setAdding(false);
    }
  };

  const handleCloseModal = () => {
    setSelectedGame(null);
    setSuggestions([]);
    setQuery("");
    setModalOpened(false);
  };

  const openBGGLink = () => {
    const bggUrl = `https://boardgamegeek.com/boardgame/${selectedGame?.bgg_id}/`;
    window.open(bggUrl, "_blank");
  };

  return (
    <Container size="xl" className="!px-4 md:!px-6">
      <Group justify="flex-end" mb="md">
        <ActionIcon
          variant={isDarkMode ? "filled" : "light"}
          color="blue"
          size={48}
          radius="xl"
          onClick={() => setModalOpened(true)}
          aria-label="Add a Game"
          style={{
            boxShadow: isDarkMode
              ? "0 2px 12px 0 rgba(30,64,175,0.10)"
              : "0 2px 12px 0 rgba(59,130,246,0.08)",
            transition: "box-shadow 0.2s",
          }}
        >
          <IconPlus size={28} />
        </ActionIcon>
      </Group>
      <Modal
        opened={modalOpened}
        onClose={handleCloseModal}
        title={
          <Group gap="xs">
            <IconPlus size={22} />
            <Text fw={600} size="lg">
              {t("GamesPageAddGameModalTitle", { defaultValue: "Add Game" })}
            </Text>
          </Group>
        }
        centered
        size="lg"
        overlayProps={{
          blur: 2,
          opacity: 0.15,
        }}
        radius="lg"
        padding="lg"
        styles={{
          header: {
            borderBottom: `1px solid ${isDarkMode ? "#374151" : "#e5e7eb"}`,
            marginBottom: 8,
            paddingBottom: 8,
          },
        }}
      >
        <Autocomplete
          clearable
          label={t("GamesPageSearch", { defaultValue: "Search" })}
          placeholder={t("GamesPageSearchPlaceholder", { defaultValue: "Type at least 3 characters" })}
          value={query}
          onChange={(value) => {
            setQuery(value);
            if (value.trim().length < 3) {
              setSelectedGame(null);
            }
          }}
          onOptionSubmit={(item) => {
            const itemId = item.substring(item.lastIndexOf("_") + 1);
            const selected = suggestions.find((game) => game.bgg_id === itemId);
            if (selected) {
              selectGame(selected.bgg_id);
            }
          }}
          data={suggestions.map((game: Game) => ({
            value: `${game.name}_${game.bgg_id}`,
            label: `${game.name} (${game.yearPublished})`,
            id: game.bgg_id,
          }))}
          className="!mb-4"
          styles={{
            input: {
              borderRadius: '0.5rem',
              height: '2.5rem',
              backgroundColor: isDarkMode ? "#374151" : "white",
              borderColor: isDarkMode ? "#6b7280" : "#d1d5db",
              color: isDarkMode ? "#f3f4f6" : "#1f2937",
              "&:focus": {
                borderColor: isDarkMode ? "#60a5fa" : "#3b82f6",
              },
            },
            label: {
              fontSize: '0.95rem',
              fontWeight: 600,
              marginBottom: '4px',
              color: isDarkMode ? "#d1d5db" : "#4b5563",
            },
            dropdown: {
              backgroundColor: isDarkMode ? "#374151" : "white",
              borderColor: isDarkMode ? "#6b7280" : "#d1d5db",
            },
            option: {
              backgroundColor: isDarkMode ? "#374151" : "white",
              color: isDarkMode ? "#f3f4f6" : "#1f2937",
              "&:hover": {
                backgroundColor: isDarkMode ? "#4b5563" : "#f9fafb",
              },
            },
          }}
        />

        {selectedGame && (
          <>
            <Divider my="md" />
            <Paper
              p="md"
              withBorder
              radius="md"
              className="!mt-4"
              style={{
                background: isDarkMode ? "#232b3a" : "#f8fafc",
                borderColor: isDarkMode ? "#2563eb" : "#3b82f6",
                boxShadow: isDarkMode
                  ? "0 2px 8px 0 rgba(30,64,175,0.10)"
                  : "0 2px 8px 0 rgba(59,130,246,0.06)",
              }}
            >
              <Group align="flex-start" gap="lg" wrap="nowrap">
                <Image
                  src={selectedGame.thumbnail}
                  alt={selectedGame.name}
                  radius="md"
                  width={90}
                  height={90}
                  fit="cover"
                  className="!rounded-md !shadow"
                  style={{
                    border: `2px solid ${isDarkMode ? "#2563eb" : "#3b82f6"}`,
                    background: "#fff",
                  }}
                />
                <Stack w="100%" gap={4}>
                  <Group justify="space-between" align="center" mb={0}>
                    <Title
                      order={3}
                      className="!mb-0 !text-lg !font-semibold"
                      c={isDarkMode ? "blue.2" : "blue.7"}
                      style={{
                        lineHeight: 1.2,
                        wordBreak: "break-word",
                        maxWidth: "calc(100% - 40px)",
                      }}
                    >
                      {selectedGame.name}
                    </Title>
                    <Tooltip label={t("GamesPageOpenOnBGG", { defaultValue: "Open on BoardGameGeek" })} withArrow>
                      <ActionIcon
                        variant="light"
                        color="blue"
                        size="lg"
                        onClick={openBGGLink}
                        style={{ marginLeft: 8 }}
                        aria-label="Open on BoardGameGeek"
                      >
                        <SiBoardgamegeek size={22} />
                      </ActionIcon>
                    </Tooltip>
                  </Group>
                  <Text size="sm" c={isDarkMode ? "gray.3" : "gray.7"}>
                    <b>{t("GamesPagePlayers", { defaultValue: "Players" })}:</b> {selectedGame.minPlayers} - {selectedGame.maxPlayers}
                  </Text>
                  <Text size="sm" c={isDarkMode ? "gray.3" : "gray.7"}>
                    <b>{t("GamesPageDuration", { defaultValue: "Duration" })}:</b> {selectedGame.playingTime} {t("GamesPageMinutes", { defaultValue: "minutes" })}
                  </Text>
                  <Text size="xs" c={isDarkMode ? "gray.5" : "gray.6"} mt={2}>
                    {t("GamesPageYear", { defaultValue: "Year" })}: {selectedGame.yearPublished}
                  </Text>
                </Stack>
              </Group>
              <Button
                onClick={addGame}
                loading={adding}
                fullWidth
                mt="md"
                size="md"
                leftSection={<IconPlus size={18} />}
                className={`!transition-colors !font-semibold ${isDarkMode
                  ? "!bg-blue-700 !text-blue-200 hover:!bg-blue-600"
                  : "!bg-blue-600 !text-white hover:!bg-blue-700"
                  }`}
                radius="md"
                style={{ marginTop: 24, fontSize: 16, letterSpacing: 0.5 }}
              >
                {t("GamesPageAddGameToCollectionButton", { defaultValue: "Add Game to Collection" })}
              </Button>
            </Paper>
          </>
        )}
      </Modal>
      <Grid gutter="md">
        {games.map((game) => (
          <Grid.Col
            key={game.bgg_id}
            span={{ base: 12, xs: 6, sm: 4, md: 3, lg: 2.4 }}
          >
            <GameCard game={game} />
          </Grid.Col>
        ))}
      </Grid>
    </Container>
  );
};

export default GamesPage;