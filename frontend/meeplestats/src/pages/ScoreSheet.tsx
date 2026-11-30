import { Fragment, useEffect, useMemo, useState } from "react";
import { ActionIcon, Box, Button, Group, Paper, Select, Stack, Table, TextInput, Title, Text, useMantineColorScheme } from "@mantine/core";
import { ScoreSheetDataInterface } from "../model/Interfaces";
import { IconInfoCircle, IconTrash } from "@tabler/icons-react";
import { useMediaQuery } from "@mantine/hooks";
import { useTranslation } from "react-i18next";
import { apiJson, errorMessage } from "../api/client";
import { notifications } from "@mantine/notifications";

const ScoreSheet = () => {
  const { colorScheme } = useMantineColorScheme();
  const isDarkMode = colorScheme === "dark";

  const [scoreSheets, setScoreSheets] = useState<string[]>([]);
  const [selectedScoreSheet, setSelectedScoreSheet] = useState<string | null>(null);
  const [scoreSheetData, setScoreSheetData] = useState<ScoreSheetDataInterface>();
  const [columns, setColumns] = useState<string[]>([]);
  const [playerName, setPlayerName] = useState<string>('');
  const [scores, setScores] = useState<{ [key: string]: number[] }>({});
  const [expandedRules, setExpandedRules] = useState<number[]>([]);
  const isMobile = useMediaQuery('(max-width: 768px)');

  const { t } = useTranslation();

  useEffect(() => {
    let cancelled = false;
    apiJson<string[]>("/scoreSheets", { method: "GET" })
      .then((data) => {
        if (!cancelled) setScoreSheets(Array.isArray(data) ? data : []);
      })
      .catch((err) => {
        if (cancelled) return;
        notifications.show({
          color: "red",
          title: t("Error", { defaultValue: "Error" }),
          message: errorMessage(err, t("ScoreSheetListError", { defaultValue: "Unable to load the score sheets" })),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  const handleSelectedScoreSheet = (value: string) => {
    setSelectedScoreSheet(value);
  }

  useEffect(() => {
    if (!selectedScoreSheet) return;
    let cancelled = false;
    apiJson<ScoreSheetDataInterface>(`/scoreSheet/${encodeURIComponent(selectedScoreSheet)}`, { method: "GET" })
      .then((data) => {
        if (cancelled) return;
        setScoreSheetData(data);
        // Fields differ between sheets, so previous scores no longer apply
        setScores({});
        setExpandedRules([]);
      })
      .catch((err) => {
        if (cancelled) return;
        notifications.show({
          color: "red",
          title: t("Error", { defaultValue: "Error" }),
          message: errorMessage(err, t("ScoreSheetLoadError", { defaultValue: "Unable to load the score sheet" })),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [selectedScoreSheet, t]);


  const handleAddPlayer = () => {
    const trimmed = playerName.trim();
    if (trimmed) {
      setColumns((prevColumns) => (prevColumns.includes(trimmed) ? prevColumns : [...prevColumns, trimmed]));
      setPlayerName('');
    }
  }

  const handleRemoveColumn = (index: number) => {
    const playerName = columns[index];

    setColumns((prevColumns) => prevColumns.filter((_, i) => i !== index));

    setScores(prevScores => {
      const newScores = { ...prevScores };
      delete newScores[playerName];
      return newScores;
    });
  }

  const handleScoreChange = (playerIndex: number, index: number, value: string) => {
    const playerName = columns[playerIndex];
    const numValue = parseFloat(value) || 0;

    setScores(prevScores => {
      const current = prevScores[playerName] ?? Array(scoreSheetData?.fields.length || 0).fill(0);
      const updated = [...current];
      updated[index] = numValue;
      return { ...prevScores, [playerName]: updated };
    });
  }

  // Totals are always in sync with the entered scores
  const total = useMemo(() => {
    const newTotal: { [key: string]: number } = {};
    columns.forEach(playerName => {
      newTotal[playerName] = (scores[playerName] ?? []).reduce((sum, score) => sum + score, 0);
    });
    return newTotal;
  }, [columns, scores]);

  const toggleRuleExpansion = (fieldIndex: number) => {
    setExpandedRules(prev =>
      prev.includes(fieldIndex)
        ? prev.filter(i => i !== fieldIndex)
        : [...prev, fieldIndex]
    );
  };

  const renderScoreSheet = () => {
    if (!scoreSheetData) return null;

    return (
      <Stack mt="xl">
        <Title order={2} c={isDarkMode ? "gray.1" : "gray.9"}>{scoreSheetData.game_name}</Title>

        <Group align="flex-end">
          <TextInput
            label={t("ScoreSheetPlayerNameLabel", { defaultValue: "Player Name" })}
            placeholder={t("ScoreSheetPlayerNamePlaceholder", { defaultValue: "Enter player name" })}
            value={playerName}
            onChange={(e) => setPlayerName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddPlayer();
              }
            }} styles={{
              root: { flexGrow: 1 },
              input: {
                borderRadius: "0.375rem",
                backgroundColor: isDarkMode ? "#374151" : "white",
                borderColor: isDarkMode ? "#6b7280" : "#d1d5db",
                color: isDarkMode ? "#f3f4f6" : "#1f2937",
                "&:focus": {
                  borderColor: isDarkMode ? "#60a5fa" : "#3b82f6",
                },
              },
              label: {
                fontSize: "0.875rem",
                fontWeight: 500,
                color: isDarkMode ? "#d1d5db" : "#4b5563",
                marginBottom: '4px'
              }
            }}
          />
          <Button
            onClick={handleAddPlayer}
            radius="md"
            className={`!transition-colors !font-medium ${isDarkMode
              ? "!bg-gray-700 !text-gray-200 hover:!bg-gray-600"
              : "!bg-blue-50 !text-blue-600 hover:!bg-blue-100"
              }`}
          >
            {t("ScoreSheetAddPlayerButton", { defaultValue: "Add Player" })}
          </Button>
        </Group>

        {columns.length > 0 && (
          <Box style={{ overflowX: 'auto', width: '100%' }}>
            <Table
              striped
              highlightOnHover={!isMobile}
              withColumnBorders
              className={isDarkMode ? "!bg-gray-800 !border-gray-700" : "!bg-white !border-gray-200"}
            >
              <thead className={isDarkMode ? "!bg-gray-600" : "!bg-gray-50"}>
                <tr>
                  <th className={`${isDarkMode ? "!border-gray-600" : "!border-gray-300"}`} style={{ width: '200px' }}>
                    <Text c={isDarkMode ? "gray.1" : "gray.9"}>{t("ScoreSheetScoringField", { defaultValue: "Scoring Field" })}</Text>
                  </th>
                  {columns.map((player, index) => (
                    <th key={index} className={isDarkMode ? "!border-gray-600" : "!border-gray-300"}>
                      <Group gap="xs" justify="space-between" wrap="nowrap">
                        <Text truncate c={isDarkMode ? "gray.1" : "gray.9"}>{player}</Text>
                        <ActionIcon
                          color="red"
                          size={isMobile ? "md" : "sm"}
                          variant="subtle"
                          onClick={() => handleRemoveColumn(index)}
                          className={`!transition-colors ${isDarkMode ? "!bg-gray-600 hover:!bg-gray-500" : "!bg-gray-100 hover:!bg-gray-200"}`}
                        >
                          <IconTrash size={isMobile ? 18 : 16} />
                        </ActionIcon>
                      </Group>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {scoreSheetData.fields.map((field, index) => (
                  <Fragment key={index}>
                    <tr className={isDarkMode ? "!bg-gray-800" : "!bg-white"}>
                      <td className={isDarkMode ? "!border-gray-600" : "!border-gray-300"}>
                        <Group gap="xs" wrap="nowrap">
                          <Text c={isDarkMode ? "gray.1" : "gray.9"}>{field.label}</Text>
                          {field.rule && (
                            <ActionIcon
                              size="sm"
                              variant="transparent"
                              onClick={() => toggleRuleExpansion(index)}
                              aria-label="Show scoring rule"
                              className={`!transition-colors ${isDarkMode ? "!bg-gray-600 hover:!bg-gray-500" : "!bg-transparent hover:!bg-gray-100"}`}
                            >
                              <IconInfoCircle size={16} color={isDarkMode ? "#9ca3af" : "gray"} />
                            </ActionIcon>
                          )}
                        </Group>
                      </td>
                      {columns.map((playerName, playerIndex) => (
                        <td key={playerIndex} className={isDarkMode ? "!border-gray-600" : "!border-gray-300"}>
                          <TextInput
                            type="number"
                            placeholder="0"
                            value={scores[playerName]?.[index] || ''}
                            onChange={(e) => handleScoreChange(playerIndex, index, e.target.value)}
                            styles={{
                              input: {
                                textAlign: 'center',
                                width: '100%',
                                minWidth: isMobile ? '60px' : '80px',
                                padding: isMobile ? '8px 4px' : undefined,
                                backgroundColor: isDarkMode ? "#374151" : "white",
                                borderColor: isDarkMode ? "#6b7280" : "#d1d5db",
                                color: isDarkMode ? "#f3f4f6" : "#1f2937",
                                "&:focus": {
                                  borderColor: isDarkMode ? "#60a5fa" : "#3b82f6",
                                },
                              }
                            }}
                          />
                        </td>
                      ))}
                    </tr>
                    {field.rule && expandedRules.includes(index) && (
                      <tr>
                        <td
                          colSpan={columns.length + 1}
                          className={isDarkMode ? "!border-gray-600" : "!border-gray-300"}
                        >
                          <Box
                            py="xs"
                            px="md"
                            className={isDarkMode ? "!bg-gray-600" : "!bg-gray-50"}
                            style={{ fontSize: isMobile ? '12px' : '14px' }}
                          >
                            <Text size="sm" c={isDarkMode ? "gray.3" : "dimmed"}>{field.rule}</Text>
                          </Box>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
                <tr
                  className={`!font-bold ${isDarkMode ? "!bg-gray-600" : "!bg-gray-50"}`}
                >
                  <td className={`${isDarkMode ? "!border-gray-600 !text-gray-100" : "!border-gray-300 !text-gray-900"}`}>
                    {t("ScoreSheetTotal", { defaultValue: "Total" })}
                  </td>
                  {columns.map((playerName, playerIndex) => (
                    <td
                      key={playerIndex}
                      className={`!text-center ${isDarkMode ? "!border-gray-600 !text-gray-100" : "!border-gray-300 !text-gray-900"}`}
                    >
                      {total[playerName] || 0}
                    </td>
                  ))}
                </tr>
              </tbody>
            </Table>
          </Box>
        )}
      </Stack>
    );
  };

  return (
    <Paper
      p="md"
      radius="md"
      shadow="sm"
      withBorder
      className={isDarkMode ? "!bg-gray-800 !border-gray-700" : "!bg-white !border-gray-200"}
    >
      <Stack>
        <Title order={1} c={isDarkMode ? "gray.1" : "gray.9"}>{t("ScoreSheetTitle", { defaultValue: "Score Sheet" })}</Title>

        <Select
          label={t("ScoreSheetSelectGameLabel", { defaultValue: "Select Game" })}
          placeholder={t("ScoreSheetSelectGamePlaceholder", { defaultValue: "Choose a score sheet" })}
          data={scoreSheets.map((scoresheet) => ({ value: scoresheet, label: scoresheet }))}
          onChange={(value) => {
            if (value) {
              handleSelectedScoreSheet(value);
            }
          }}
          value={selectedScoreSheet}
          required
          searchable
          styles={{
            root: { maxWidth: '400px' },
            input: {
              borderRadius: "0.375rem",
              backgroundColor: isDarkMode ? "#374151" : "white",
              borderColor: isDarkMode ? "#6b7280" : "#d1d5db",
              color: isDarkMode ? "#f3f4f6" : "#1f2937",
              "&:focus": {
                borderColor: isDarkMode ? "#60a5fa" : "#3b82f6",
              },
            },
            label: {
              fontWeight: 500,
              fontSize: "0.875rem",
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

        {renderScoreSheet()}
      </Stack>
    </Paper>
  );
}

export default ScoreSheet;