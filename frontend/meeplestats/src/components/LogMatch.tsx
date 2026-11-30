import { Box, Button, Group, LoadingOverlay, TextInput, Textarea, Select, Checkbox, NumberInput, Divider, Grid, Paper, Stack, Title, Text as MantineText, useMantineColorScheme } from "@mantine/core";
import { useForm } from "@mantine/form";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { PillsInput, Pill, Combobox, CheckIcon, useCombobox } from "@mantine/core";
import { Game, Player } from "../model/Interfaces";
import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";
import { apiFetch, apiJson, errorMessage, extractErrorMessage, jsonBody } from "../api/client";

// Local date formatted as YYYY-MM-DD (toISOString would shift the day near midnight)
const todayLocalIso = (): string => {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
};

interface CollectionGame extends Game {
  type?: string;
}

interface LogMatchResponse {
  message: string;
  match_id?: string;
  warnings?: string[];
}

const ADD_GUEST_PREFIX = "__add_guest__:";

const LogMatch = () => {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [games, setGames] = useState<Game[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [teams, setTeams] = useState<string[]>([]);
  const [creatingGuest, setCreatingGuest] = useState(false);

  const [search, setSearch] = useState("");
  const combobox = useCombobox({
    onDropdownClose: () => combobox.resetSelectedOption(),
    onDropdownOpen: () => combobox.updateSelectedOptionIndex("active"),
  });

  const { t } = useTranslation();

  const { colorScheme } = useMantineColorScheme();
  const isDarkMode = colorScheme === "dark";

  const form = useForm({
    initialValues: {
      game: "",
      game_id: "",
      note: "",
      date: todayLocalIso(),
      image: null as File | null,
      players: [] as Player[],
      duration: "",
      isCooperative: false,
      isWin: false,
      isTeamMatch: false,
      winningTeam: "",
      useManualWinner: false,
      manualWinner: "",
    },
    validate: {
      game_id: (value) => (value ? null : t("LogMatchValidationGame", { defaultValue: "Select a game" })),
      date: (value) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? null : t("LogMatchValidationDate", { defaultValue: "Enter a valid date" })),
      duration: (value) => {
        const minutes = Number(value);
        return value !== "" && Number.isFinite(minutes) && minutes >= 0
          ? null
          : t("LogMatchValidationDuration", { defaultValue: "Enter the duration in minutes" });
      },
      players: (value) => (value.length > 0 ? null : t("LogMatchValidationPlayers", { defaultValue: "Add at least one player" })),
      winningTeam: (value, values) =>
        values.isTeamMatch && !values.isCooperative && !value
          ? t("LogMatchValidationWinningTeam", { defaultValue: "Select the winning team" })
          : null,
      manualWinner: (value, values) =>
        values.useManualWinner && !values.isCooperative && !values.isTeamMatch && !value
          ? t("LogMatchValidationManualWinner", { defaultValue: "Select the winner" })
          : null,
    },
  });

  useEffect(() => {
    apiJson<CollectionGame[]>("/games", { method: "GET" })
      .then((data) => {
        // Matches are logged on base games only; expansions are linked to them server side
        const baseGames = data.filter((game) => game.type !== "expansion");
        setGames(baseGames.sort((a, b) => a.name.localeCompare(b.name)));
      })
      .catch((error) => {
        notifications.show({
          color: "red",
          title: t("Error", { defaultValue: "Error" }),
          message: errorMessage(error, t("LogMatchGamesLoadError", { defaultValue: "Unable to load your games" })),
        });
      });
  }, [t]);

  useEffect(() => {
    apiJson<Player[]>("/players", { method: "GET" })
      .then((data) => setPlayers([...data].sort((a, b) => a.username.localeCompare(b.username))))
      .catch((error) => {
        notifications.show({
          color: "red",
          title: t("Error", { defaultValue: "Error" }),
          message: errorMessage(error, t("LogMatchPlayersLoadError", { defaultValue: "Unable to load players" })),
        });
      });
  }, [t]);

  const { isTeamMatch, isCooperative, winningTeam, players: formPlayers, useManualWinner, manualWinner } = form.values;
  const { setFieldValue } = form;

  useEffect(() => {
    if (isTeamMatch) return;
    // Clear team data when the match is no longer a team match
    setTeams([]);
    if (winningTeam) {
      setFieldValue("winningTeam", "");
    }
    if (formPlayers.some((player) => player.team !== "")) {
      setFieldValue("players", formPlayers.map((player) => ({ ...player, team: "" })));
    }
  }, [isTeamMatch, winningTeam, formPlayers, setFieldValue]);

  useEffect(() => {
    // Cooperative games have no teams, scores or manual winner
    if (!isCooperative) return;
    if (isTeamMatch) setFieldValue("isTeamMatch", false);
    if (useManualWinner) setFieldValue("useManualWinner", false);
    if (manualWinner) setFieldValue("manualWinner", "");
  }, [isCooperative, isTeamMatch, useManualWinner, manualWinner, setFieldValue]);

  useEffect(() => {
    // Keep the manual winner consistent with the selected players
    if (manualWinner && !formPlayers.some((player) => player._id === manualWinner)) {
      setFieldValue("manualWinner", "");
    }
  }, [manualWinner, formPlayers, setFieldValue]);

  const addPlayerToMatch = (player: Player) => {
    if (form.values.players.some((p) => p._id === player._id)) {
      return;
    }
    form.setFieldValue("players", [
      ...form.values.players,
      { _id: player._id, score: "", name: player.username, username: player.username, team: "" },
    ]);
  };

  const createGuest = async (username: string) => {
    setCreatingGuest(true);
    try {
      const guest = await apiJson<Player>("/players", { method: "POST", ...jsonBody({ username }) });
      setPlayers((previous) => [...previous, guest].sort((a, b) => a.username.localeCompare(b.username)));
      addPlayerToMatch(guest);
      notifications.show({
        color: "green",
        title: t("LogMatchGuestCreatedTitle", { defaultValue: "Guest added" }),
        message: t("LogMatchGuestCreatedMessage", { defaultValue: "{{name}} can now be selected in future matches too", name: guest.username }),
      });
    } catch (error) {
      notifications.show({
        color: "red",
        title: t("Error", { defaultValue: "Error" }),
        message: errorMessage(error, t("LogMatchGuestCreateError", { defaultValue: "Unable to add the guest player" })),
      });
    } finally {
      setCreatingGuest(false);
    }
  };

  const handleValueSelect = (value: string) => {
    if (value.startsWith(ADD_GUEST_PREFIX)) {
      const guestName = value.slice(ADD_GUEST_PREFIX.length).trim();
      setSearch("");
      if (guestName) {
        createGuest(guestName);
      }
      return;
    }
    const selectedPlayer = players.find((player) => player.username === value);
    if (selectedPlayer) {
      if (form.values.players.some((p) => p._id === selectedPlayer._id)) {
        handleValueRemove(selectedPlayer.username);
      } else {
        addPlayerToMatch(selectedPlayer);
      }
      setSearch("");
    }
  };

  const handleGameSelect = (gameName: string) => {
    const selectedGame = games.find((game) => game.name === gameName);
    if (selectedGame) {
      form.setFieldValue("game", selectedGame.name);
      form.setFieldValue("game_id", selectedGame.bgg_id);
      form.setFieldValue("isCooperative", selectedGame.is_cooperative);
      // Reset per-game flags so settings don't leak between different games
      form.setFieldValue("isWin", false);
      form.setFieldValue("isTeamMatch", false);
      form.setFieldValue("useManualWinner", false);
      form.setFieldValue("manualWinner", "");
      form.setFieldValue("winningTeam", "");
    }
  };

  const handleScoreChange = (index: number, score: string) => {
    const updatedPlayers = form.values.players.map((player, i) => (i === index ? { ...player, score } : player));
    form.setFieldValue("players", updatedPlayers);
  };

  const handleTeamChange = (index: number, team: string) => {
    const updatedPlayers = form.values.players.map((player, i) => (i === index ? { ...player, team } : player));
    form.setFieldValue("players", updatedPlayers);
  }

  const handleValueRemove = (username: string) => {
    form.setFieldValue(
      "players",
      form.values.players.filter((player) => player.name !== username)
    );
  };

  const handleAddTeam = (teamName: string) => {
    const trimmed = teamName.trim();
    if (trimmed && !teams.includes(trimmed)) {
      setTeams([...teams, trimmed]);
    }
  };

  const values = form.values.players.map((player) => (
    <Pill
      key={player._id}
      withRemoveButton
      onRemove={() => handleValueRemove(player.name)}
      className={`!font-medium ${isDarkMode ? "!bg-blue-900 !text-blue-200" : "!bg-blue-50 !text-blue-600"}`}
    >
      {player.name}
    </Pill>
  ));

  const trimmedSearch = search.trim();
  const filteredPlayers = players.filter((player) => player.username.toLowerCase().includes(trimmedSearch.toLowerCase()));
  const exactMatch = players.some((player) => player.username.toLowerCase() === trimmedSearch.toLowerCase());

  const options = filteredPlayers.map((player) => (
    <Combobox.Option
      value={player.username}
      key={player._id}
      active={form.values.players.some((p) => p._id === player._id)}
    >
      <Group gap="sm">
        {form.values.players.some((p) => p._id === player._id) ? <CheckIcon size={12} /> : null}
        <span>{player.username}</span>
        {player.is_guest && <MantineText size="xs" c="dimmed">{t("LogMatchGuestLabel", { defaultValue: "guest" })}</MantineText>}
      </Group>
    </Combobox.Option>
  ));

  if (trimmedSearch.length > 0 && !exactMatch) {
    options.push(
      <Combobox.Option value={`${ADD_GUEST_PREFIX}${trimmedSearch}`} key="__add_guest__" disabled={creatingGuest}>
        <Group gap="sm">
          <span>+ {t("LogMatchAddGuest", { defaultValue: "Add guest «{{name}}»", name: trimmedSearch })}</span>
        </Group>
      </Combobox.Option>
    );
  }

  const handleSubmit = async (values: typeof form.values) => {
    setLoading(true);

    const data = new FormData();
    data.append("game", values.game);
    data.append("game_id", values.game_id);
    data.append("note", values.note);
    data.append("date", values.date);
    if (values.image) {
      data.append("image", values.image);
    }
    data.append("duration", values.duration);
    data.append("isCooperative", values.isCooperative.toString());
    data.append("isWin", values.isWin.toString());
    data.append("isTeamMatch", values.isTeamMatch.toString());
    data.append("winningTeam", values.winningTeam);

    data.append("useManualWinner", values.useManualWinner.toString());
    data.append("manualWinner", values.manualWinner);

    values.players.forEach((player, index) => {
      data.append(`players[${index}][id]`, player._id);
      data.append(`players[${index}][score]`, player.score || "0");
      data.append(`players[${index}][name]`, player.name);
      data.append(`players[${index}][team]`, player.team);
    });

    try {
      const response = await apiFetch("/logmatch", { method: "POST", body: data });
      let payload: LogMatchResponse | null = null;
      try {
        payload = (await response.json()) as LogMatchResponse;
      } catch {
        payload = null;
      }

      if (response.ok) {
        notifications.show({
          color: "green",
          title: t("Success", { defaultValue: "Success" }),
          message: t("LogMatchSuccess", { defaultValue: "Match logged successfully!" }),
        });
        payload?.warnings?.forEach((warning) => {
          notifications.show({
            color: "yellow",
            title: t("Warning", { defaultValue: "Warning" }),
            message: warning,
          });
        });
        navigate("/matchHistory");
      } else {
        notifications.show({
          color: "red",
          title: t("Error", { defaultValue: "Error" }),
          message: extractErrorMessage(payload, t("LogMatchFailed", { defaultValue: "Failed to log match" })),
        });
      }
    } catch (error) {
      notifications.show({
        color: "red",
        title: t("Error", { defaultValue: "Error" }),
        message: errorMessage(error, t("LogMatchFailed", { defaultValue: "Failed to log match" })),
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Box className="!mx-auto !max-w-2xl">
      <Paper
        p="xl"
        radius="lg"
        className={`!shadow-sm !border ${isDarkMode ? "!bg-gray-800 !border-gray-700" : "!bg-white !border-gray-100"
          }`}
      >
        <form onSubmit={form.onSubmit(handleSubmit)}>
          <LoadingOverlay visible={loading} zIndex={1000} overlayProps={{ radius: "lg", blur: 2 }} />

          <Title order={2} ta="center" className="!font-semibold !tracking-tight !mb-6">
            {t("LogMatchTitle", { defaultValue: "Log Match" })}
          </Title>

          {/* Game Selection Section */}
          <Box className="!mb-8">
            <MantineText
              className={`!text-xs !uppercase !font-medium !tracking-wide ${isDarkMode ? "!text-gray-400" : "!text-gray-500"
                } !mb-2`}
            >
              {t("LogMatchGameSection", { defaultValue: "Game" })}
            </MantineText>
            <Paper
              className={`!p-4 !rounded-xl !border ${isDarkMode ? "!bg-gray-700 !border-gray-600" : "!bg-gray-50 !border-gray-100"
                }`}
            >
              <Select
                placeholder={t("LogMatchGameSelectPlaceholder", { defaultValue: "Select a game" })}
                data={games.map((game) => ({ value: game.name, label: game.name }))}
                onChange={(value) => {
                  if (value) {
                    handleGameSelect(value);
                  }
                }}
                value={form.values.game}
                error={form.errors.game_id}
                required
                searchable
                className="mb-2"
                styles={{
                  input: {
                    border: "1px solid",
                    borderColor: isDarkMode ? "rgb(75, 85, 99)" : "rgb(229, 231, 235)",
                    backgroundColor: isDarkMode ? "rgb(55, 65, 81)" : "white",
                    borderRadius: "0.5rem",
                    color: isDarkMode ? "white" : "black",
                  },
                }}
              />

              {!form.values.isCooperative && (
                <Checkbox
                  label={t("LogMatchTeamMatch", { defaultValue: "Team match" })}
                  {...form.getInputProps("isTeamMatch", { type: "checkbox" })}
                  className="mt-3"
                  styles={{
                    input: { cursor: "pointer" },
                    label: { fontWeight: 500, color: isDarkMode ? "white" : "black" },
                  }}
                />
              )}
            </Paper>
          </Box>

          {/* Players Section */}
          <Box className="!mb-8">
            <MantineText className={`!text-xs !uppercase !font-medium !tracking-wide ${isDarkMode ? "!text-gray-400" : "!text-gray-500"
              } !mb-2`}>
              {t("LogMatchPlayersSection", { defaultValue: "Players" })}
            </MantineText>
            <Paper
              className={`!p-4 !rounded-xl !border ${isDarkMode ? "!bg-gray-700 !border-gray-600" : "!bg-gray-50 !border-gray-100"
                }`}
            >
              <Combobox store={combobox} onOptionSubmit={handleValueSelect}>
                <Combobox.DropdownTarget>
                  <PillsInput
                    className={`!rounded-xl ${isDarkMode ? "!text-white" : "!text-black"}`}
                    onClick={() => combobox.openDropdown()}
                    error={form.errors.players}
                    styles={{
                      input: {
                        border: "1px solid",
                        borderColor: isDarkMode ? "rgb(75, 85, 99)" : "rgb(229, 231, 235)",
                        borderRadius: "0.5rem",
                        backgroundColor: isDarkMode ? "rgb(55, 65, 81)" : "white",
                        color: isDarkMode ? "white" : "black",
                      },
                    }}
                  >
                    <Pill.Group>
                      {values}
                      <Combobox.EventsTarget>
                        <PillsInput.Field
                          onFocus={() => combobox.openDropdown()}
                          onBlur={() => combobox.closeDropdown()}
                          value={search}
                          placeholder={t("LogMatchPlayerSearchPlaceholder", { defaultValue: "Search players" })}
                          onChange={(event) => {
                            combobox.updateSelectedOptionIndex();
                            setSearch(event.currentTarget.value);
                          }}
                          onKeyDown={(event) => {
                            if (event.key === "Backspace" && search.length === 0) {
                              event.preventDefault();
                              handleValueRemove(form.values.players[form.values.players.length - 1]?.name);
                            }
                          }}
                        />
                      </Combobox.EventsTarget>
                    </Pill.Group>
                  </PillsInput>
                </Combobox.DropdownTarget>
                <Combobox.Dropdown>
                  <Combobox.Options>
                    {options.length > 0 ? options : <Combobox.Empty>{t("LogMatchPlayerSearchNotFound", { defaultValue: "Nothing found..." })}</Combobox.Empty>}
                  </Combobox.Options>
                </Combobox.Dropdown>
              </Combobox>

              {/* Team Match Options */}
              {form.values.isTeamMatch && (
                <Box className="!mt-6">
                  <Divider
                    label={t("LogMatchTeamSetup", { defaultValue: "Team Setup" })}
                    labelPosition="center"
                    className={`!mb-4 ${isDarkMode ? "!border-gray-600 !text-gray-400" : "!opacity-60"
                      }`}
                  />

                  <TextInput
                    placeholder={t("LogMatchTeamNamePlaceholder", { defaultValue: "Enter team name and press Enter" })}
                    className="!mb-4"
                    styles={{
                      input: {
                        border: "1px solid",
                        borderColor: isDarkMode ? "rgb(75, 85, 99)" : "rgb(229, 231, 235)",
                        borderRadius: "0.5rem",
                        backgroundColor: isDarkMode ? "rgb(55, 65, 81)" : "white",
                        color: isDarkMode ? "white" : "black",
                      },
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddTeam(e.currentTarget.value);
                        e.currentTarget.value = "";
                      }
                    }}
                  />

                  {teams.length > 0 && (
                    <Stack className="!mb-4">
                      <MantineText size="sm" fw={500} c="dimmed">{t("LogMatchCurrentTeams", { defaultValue: "Current Teams" })}</MantineText>
                      <Group>
                        {teams.map((team) => (
                          <Pill
                            key={team}
                            className={`!font-medium ${isDarkMode ? "!bg-blue-900 !text-blue-200" : "!bg-blue-50 !text-blue-600"}`}
                          >
                            {team}
                          </Pill>
                        ))}
                      </Group>
                    </Stack>
                  )}

                  {form.values.players.length > 0 && (
                    <Grid>
                      {form.values.players.map((player, index) => (
                        <Grid.Col span={6} key={player._id}>
                          <Select
                            label={`${player.name}`}
                            placeholder={t("LogMatchTeamSelectPlaceholder", { defaultValue: "Select team" })}
                            data={teams.map((team) => ({ value: team, label: team }))}
                            value={player.team || null}
                            onChange={(value) => { handleTeamChange(index, value || "") }}
                            required
                            styles={{
                              input: {
                                border: "1px solid",
                                borderColor: isDarkMode ? "rgb(75, 85, 99)" : "rgb(229, 231, 235)",
                                borderRadius: "0.5rem",
                                backgroundColor: isDarkMode ? "rgb(55, 65, 81)" : "white",
                                color: isDarkMode ? "white" : "black",
                              },
                              label: { fontWeight: 500, fontSize: "0.875rem", color: isDarkMode ? "white" : "black" }
                            }}
                          />
                        </Grid.Col>
                      ))}
                    </Grid>
                  )}

                  {teams.length > 0 && (
                    <Select
                      label={t("LogMatchWinningTeam", { defaultValue: "Winning Team" })}
                      placeholder={t("LogMatchWinningTeamPlaceholder", { defaultValue: "Select winning team" })}
                      data={teams.map((team) => ({ value: team, label: team }))}
                      value={form.values.winningTeam || null}
                      onChange={(value) => form.setFieldValue("winningTeam", value || "")}
                      error={form.errors.winningTeam}
                      required
                      className="!mt-4"
                      styles={{
                        input: {
                          border: "1px solid",
                          borderColor: isDarkMode ? "rgb(75, 85, 99)" : "rgb(229, 231, 235)",
                          borderRadius: "0.5rem",
                          backgroundColor: isDarkMode ? "rgb(55, 65, 81)" : "white",
                          color: isDarkMode ? "white" : "black",
                        },
                        label: { fontWeight: 500, fontSize: "0.875rem", color: isDarkMode ? "white" : "black" }
                      }}
                    />
                  )}
                </Box>
              )}

              {/* Player Scores */}
              {!form.values.isCooperative && !form.values.isTeamMatch && form.values.players.length > 0 && (
                <Box className="!mt-6">
                  <Divider label={t("LogMatchPlayerScores", { defaultValue: "Player Scores" })} labelPosition="center" className="!mb-4 !opacity-60" />

                  <Checkbox
                    label={t("LogMatchUseManualWinner", { defaultValue: "Use manual winner selection instead of highest score" })}
                    checked={form.values.useManualWinner || false}
                    onChange={(event) => {
                      form.setFieldValue("useManualWinner", event.currentTarget.checked);
                      if (!event.currentTarget.checked) {
                        form.setFieldValue("manualWinner", "");
                      }
                    }}
                    className="!mb-4"
                    styles={{
                      input: { cursor: "pointer" },
                      label: { fontWeight: 500, color: isDarkMode ? "white" : "black" }
                    }}
                  />

                  <Grid>
                    {form.values.players.map((player, index) => (
                      <Grid.Col span={form.values.useManualWinner ? 12 : 6} key={player._id}>
                        <Group align="flex-end" gap="sm" grow>
                          <NumberInput
                            label={player.name}
                            value={parseInt(player.score) || 0}
                            onChange={(value) => handleScoreChange(index, value?.toString() || "0")}
                            min={0}
                            required={!form.values.useManualWinner}
                            disabled={form.values.useManualWinner}
                            styles={{
                              input: {
                                border: "1px solid",
                                borderColor: isDarkMode ? "rgb(75, 85, 99)" : "rgb(229, 231, 235)",
                                borderRadius: "0.5rem",
                                backgroundColor: isDarkMode ? "rgb(55, 65, 81)" : "white",
                                color: isDarkMode ? "white" : "black",
                              },
                              label: { fontWeight: 500, fontSize: "0.875rem", color: isDarkMode ? "white" : "black" },
                            }}
                          />

                          {form.values.useManualWinner && (
                            <Checkbox
                              label={t("LogMatchWinner", { defaultValue: "Winner" })}
                              checked={form.values.manualWinner === player._id}
                              onChange={() => form.setFieldValue("manualWinner", player._id)}
                              error={index === 0 ? form.errors.manualWinner : undefined}
                              styles={{
                                input: { cursor: "pointer" },
                                label: { fontWeight: 500, color: isDarkMode ? "white" : "black" },
                              }}
                            />
                          )}
                        </Group>
                      </Grid.Col>
                    ))}
                  </Grid>
                </Box>
              )}
            </Paper>
          </Box>

          {/* Match Details Section */}
          <Box className="!mb-8">
            <MantineText
              className={`!text-xs !uppercase !font-medium !tracking-wide ${isDarkMode ? "!text-gray-400" : "!text-gray-500"
                } !mb-2`}
            >
              {t("LogMatchDetails", { defaultValue: "Match Details" })}
            </MantineText>
            <Paper
              className={`!p-4 !rounded-xl !border ${isDarkMode ? "!bg-gray-700 !border-gray-600" : "!bg-gray-50 !border-gray-100"
                }`}
            >
              <Grid>
                <Grid.Col span={6}>
                  <TextInput
                    label={t("LogMatchDuration", { defaultValue: "Duration" })}
                    type="number"
                    placeholder={t("LogMatchDurationPlaceholder", { defaultValue: "Minutes" })}
                    {...form.getInputProps("duration")}
                    required
                    styles={{
                      input: {
                        border: "1px solid",
                        borderColor: isDarkMode ? "rgb(75, 85, 99)" : "rgb(229, 231, 235)",
                        borderRadius: "0.5rem",
                        backgroundColor: isDarkMode ? "rgb(55, 65, 81)" : "white",
                        color: isDarkMode ? "white" : "black",
                      },
                      label: { fontWeight: 500, fontSize: "0.875rem", color: isDarkMode ? "white" : "black" },
                    }}
                  />
                </Grid.Col>
                <Grid.Col span={6}>
                  <TextInput
                    label={t("LogMatchDate", { defaultValue: "Date" })}
                    type="date"
                    {...form.getInputProps("date")}
                    required
                    styles={{
                      input: {
                        border: "1px solid",
                        borderColor: isDarkMode ? "rgb(75, 85, 99)" : "rgb(229, 231, 235)",
                        borderRadius: "0.5rem",
                        backgroundColor: isDarkMode ? "rgb(55, 65, 81)" : "white",
                        color: isDarkMode ? "white" : "black",
                      },
                      label: { fontWeight: 500, fontSize: "0.875rem", color: isDarkMode ? "white" : "black" },
                    }}
                  />
                </Grid.Col>
              </Grid>

              {form.values.isCooperative && (
                <Checkbox
                  label={t("LogMatchWon", { defaultValue: "Match won" })}
                  {...form.getInputProps("isWin", { type: "checkbox" })}
                  className="!mt-4"
                  styles={{
                    input: { cursor: "pointer" },
                    label: { fontWeight: 500, color: isDarkMode ? "white" : "black" },
                  }}
                />
              )}

              <TextInput
                label={t("LogMatchPhoto", { defaultValue: "Photo" })}
                type="file"
                onChange={(event) => {
                  const file = event.currentTarget.files ? event.currentTarget.files[0] : null;
                  form.setFieldValue("image", file);
                }}
                accept="image/*"
                className="!mt-4"
                styles={{
                  input: {
                    border: "1px solid",
                    borderColor: isDarkMode ? "rgb(75, 85, 99)" : "rgb(229, 231, 235)",
                    borderRadius: "0.5rem",
                    backgroundColor: isDarkMode ? "rgb(55, 65, 81)" : "white",
                    color: isDarkMode ? "white" : "black",
                  },
                  label: { fontWeight: 500, fontSize: "0.875rem", color: isDarkMode ? "white" : "black" },
                }}
              />

              <Textarea
                label={t("LogMatchNotes", { defaultValue: "Notes" })}
                placeholder={t("LogMatchNotesPlaceholder", { defaultValue: "Any details about this match..." })}
                minRows={3}
                {...form.getInputProps("note")}
                className="!mt-4"
                styles={{
                  input: {
                    border: "1px solid",
                    borderColor: isDarkMode ? "rgb(75, 85, 99)" : "rgb(229, 231, 235)",
                    borderRadius: "0.5rem",
                    backgroundColor: isDarkMode ? "rgb(55, 65, 81)" : "white",
                    color: isDarkMode ? "white" : "black",
                  },
                  label: { fontWeight: 500, fontSize: "0.875rem", color: isDarkMode ? "white" : "black" },
                }}
              />
            </Paper>
          </Box>

          <Group justify="center" className="!mt-8">
            <Button
              type="submit"
              variant="light"
              color="blue"
              size="lg"
              disabled={loading}
              fullWidth
              radius="md"
              className={`!transition-colors !font-medium ${isDarkMode
                ? "!bg-gray-700 !text-gray-200 hover:!bg-gray-600"
                : "!bg-blue-50 !text-blue-600 hover:!bg-blue-100"
                }`}
            >
              {t("LogMatchSubmit", { defaultValue: "Log Match" })}
            </Button>
          </Group>
        </form>
      </Paper>
    </Box>
  );
};

export default LogMatch;
