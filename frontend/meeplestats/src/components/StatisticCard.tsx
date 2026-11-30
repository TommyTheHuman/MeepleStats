import { useEffect, useState } from "react";
import { Game, Player, StaticResponse, StatisticCardInterface } from "../model/Interfaces";
import { fetchStatistics } from "../api/statisticApi";
import { Badge, Card, Group, Loader, Paper, RingProgress, Select, Stack, Text, TextInput, useMantineColorScheme } from "@mantine/core";
import { DateInput, DateValue, MonthPickerInput, YearPickerInput } from "@mantine/dates";
import { IconChartBar, IconTrophy } from "@tabler/icons-react";
import { FilterTypes } from "../model/Constants";
import { useTranslation } from "react-i18next";
import { apiJson, errorMessage } from "../api/client";


const StatisticCard = ({ endpoint, title, filters }: StatisticCardInterface) => {

  const { colorScheme } = useMantineColorScheme();
  const isDarkMode = colorScheme === "dark";

  const [data, setData] = useState<StaticResponse | null>(null);
  const [filterValues, setFilterValues] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [games, setGames] = useState<Game[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);

  const { t } = useTranslation();

  const needsGames = !!filters?.some((filter) => filter.value === "game_name");
  const needsPlayers = !!filters?.some((filter) => filter.value === "username");

  // Fetch games and players data for filter options (only when a filter needs them)
  useEffect(() => {
    if (!needsGames) return;
    apiJson<Game[]>("/games", { method: "GET" })
      .then((data) => setGames([...data].sort((a, b) => a.name.localeCompare(b.name))))
      .catch((error) => console.error("Error fetching games:", error));
  }, [needsGames]);

  useEffect(() => {
    if (!needsPlayers) return;
    apiJson<Player[]>("/players", { method: "GET" })
      .then((data) => setPlayers([...data].sort((a, b) => a.username.localeCompare(b.username))))
      .catch((error) => console.error("Error fetching players:", error));
  }, [needsPlayers]);


  useEffect(() => {
    let cancelled = false;
    const loadData = async () => {
      setLoading(true);
      try {
        // Filter out any empty values without mutating state
        const params = Object.fromEntries(Object.entries(filterValues).filter(([, value]) => value !== ""));
        const result = await fetchStatistics(endpoint, params);
        if (cancelled) return;
        setData(result);
        setError(null);
      } catch (error) {
        if (cancelled) return;
        setError(errorMessage(error, t("StatisticCardError", { defaultValue: "Unable to load this statistic" })));
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };
    loadData();
    return () => {
      cancelled = true;
    };
  }, [endpoint, filterValues, t]);

  const renderData = () => {
    if (!data) return <Text className="!text-center !text-gray-500 !py-6">{t("NoDataAvailable", { defaultValue: "No data available" })}</Text>;

    if (data.type === "number") {
      return (
        <Stack className="!py-4 !items-center">
          <Text className="!text-xs !text-gray-500 !uppercase !tracking-wider !text-center">
            {data.description || ''}
          </Text>
          <Text className="!text-3xl !font-bold !text-blue-600 !text-center">
            {typeof data.value === 'number' ? data.value.toLocaleString() : String(data.value)}
          </Text>
          {data.unit && (
            <Badge variant="light" color="blue" className="!bg-blue-50 !text-blue-600 !border-0">
              {data.unit}
            </Badge>
          )}
        </Stack>
      );
    }

    if (data.type === "percentage") {
      const percentValue = typeof data.value === 'number' ? data.value : 0;

      return (
        <Stack className="!py-4 !items-center">
          <Text className="!text-xs !text-gray-500 !uppercase !tracking-wider !text-center !mb-2">
            {data.description || ''}
          </Text>
          <RingProgress
            size={120}
            thickness={12}
            roundCaps
            sections={[{ value: percentValue, color: 'blue' }]}
            label={
              <Text className="!text-xl !font-bold !text-center">
                {percentValue.toFixed(1)}%
              </Text>
            }
          />
        </Stack>
      );
    }

    if (data.type === "list" && Array.isArray(data.value)) {
      return (
        <Stack className="!py-2 !px-1">
          <Text className="!text-xs !text-gray-500 !uppercase !tracking-wider !mb-1">
            {data.description || ''}
          </Text>
          {data.value.map((item, index) => (
            <Paper key={index} p="xs" withBorder radius="md" className={isDarkMode ? "!bg-gray-700 !border-gray-600" : "!bg-white !border-gray-100"}>
              {Object.entries(item).map(([key, value]) => (
                key !== "_id" && key !== "status" && (
                  <Group key={key} className="!py-1">
                    <Text className={`!capitalize !font-medium ${isDarkMode ? "!text-gray-300" : "!text-gray-700"}`}>
                      {key.replace(/_/g, " ")}:
                    </Text>
                    <Text className={isDarkMode ? "!text-gray-100" : "!text-gray-900"}>
                      {typeof value === 'number' && key.toLowerCase().includes('rate')
                        ? `${value.toFixed(1)}%`
                        : String(value)}
                    </Text>
                  </Group>
                )
              ))}
            </Paper>
          ))}
        </Stack>
      );
    }

    if (data.type === "comparison" && Array.isArray(data.value) && data.value.length === 2) {
      const bestItem = data.value[0];
      const worstItem = data.value[1];

      return (
        <Stack className="!py-2">
          <Text className="!text-xs !text-gray-500 !uppercase !tracking-wider !mb-1 !text-center">
            {data.description || ''}
          </Text>
          <Paper p="sm" withBorder radius="md" className={isDarkMode ? "!bg-blue-900 !border-blue-700" : "!bg-blue-50 !border-blue-100"}>
            <Group className="!mb-1">
              <Group gap="xs">
                <IconTrophy size={16} className={isDarkMode ? "!text-blue-300" : "!text-blue-600"} />
                <Text className={`!font-medium ${isDarkMode ? "!text-blue-200" : "!text-blue-700"}`}>
                  {bestItem.status === "most" ? "Most Played" : bestItem.status === "best" ? "Best" : "Highest"}
                </Text>
              </Group>
              <Badge variant="filled" color="blue" className={isDarkMode ? "!bg-blue-600 !py-1" : "!bg-blue-600 !py-1"}>
                {bestItem.name}
              </Badge>
            </Group>
            <Text className={`!text-center !text-xl !font-bold !mt-2 ${isDarkMode ? "!text-blue-200" : "!text-blue-700"}`}>
              {bestItem.total_matches || bestItem.total_wins || bestItem.value}
              {data.unit && <span className="!text-sm !font-normal !ml-1">{data.unit}</span>}
            </Text>
          </Paper>

          <Paper p="sm" withBorder radius="md" className={isDarkMode ? "!bg-gray-700 !border-gray-600" : "!bg-gray-50 !border-gray-200"}>
            <Group className="!mb-1">
              <Group gap="xs">
                <IconChartBar size={16} className={isDarkMode ? "!text-gray-400" : "!text-gray-600"} />
                <Text className={`!font-medium ${isDarkMode ? "!text-gray-300" : "!text-gray-700"}`}>
                  {worstItem.status === "least" ? "Least Played" : worstItem.status === "worst" ? "Worst" : "Lowest"}
                </Text>
              </Group>
              <Badge variant="filled" color="gray" className={isDarkMode ? "!bg-gray-500 !py-1" : "!bg-gray-600 !py-1"}>
                {worstItem.name}
              </Badge>
            </Group>
            <Text className={`!text-center !text-xl !font-bold !mt-2 ${isDarkMode ? "!text-gray-300" : "!text-gray-700"}`}>
              {worstItem.total_matches || worstItem.total_wins || worstItem.value}
              {data.unit && <span className="!text-sm !font-normal !ml-1">{data.unit}</span>}
            </Text>
          </Paper>
        </Stack>
      );
    }



    return <Text className="!text-center !text-gray-500 !py-6">{t("NoDataAvailable", { defaultValue: "No data available" })}</Text>;
  };

  const handleFilterChange = (key: string, value: string) => {
    setFilterValues((previous) => ({ ...previous, [key]: value }));
  };

  const formatDate = (date: DateValue) => {
    if (date === null) {
      return '';
    } else {
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const day = String(date.getDate()).padStart(2, '0');
      return `${date.getFullYear()}-${month}-${day}`;
    }
  }

  const renderFilters = () => {
    if (!filters || filters.length === 0) return null;

    return (
      <Paper shadow="xs" p="sm" radius="md" className={`mb-3 ${isDarkMode ? "bg-gray-700 border-gray-600" : "bg-gray-50 border-gray-200"}`}>
        <Stack gap="xs">
          {filters.map((filter) => {
            if (filter.type === FilterTypes.string && filter.value === "game_name") {
              return (
                <Select
                  key={filter.value}
                  label={filter.label}
                  placeholder={t("StatisticCardSelectGame", { defaultValue: "Select a game" })}
                  data={games.map((game) => ({ value: game.name, label: game.name }))}
                  searchable
                  clearable
                  value={filterValues[filter.value] || ''}
                  onChange={(value) => handleFilterChange(filter.value, value || '')}
                  styles={{
                    root: { marginBottom: 5 },
                    input: {
                      borderRadius: 8,
                      border: "1px solid",
                      borderColor: isDarkMode ? "rgb(75, 85, 99)" : "rgb(229, 231, 235)",
                      backgroundColor: isDarkMode ? "rgb(55, 65, 81)" : "white",
                      color: isDarkMode ? "white" : "black",
                    },
                    label: { color: isDarkMode ? "white" : "black" }
                  }}
                />
              );
            }

            // Player name filter
            else if (filter.type === FilterTypes.string && filter.value === "username") {
              return (
                <Select
                  key={filter.value}
                  label={filter.label}
                  placeholder={t("StatisticCardSelectPlayer", { defaultValue: "Select a player" })}
                  data={players.map((player) => ({ value: player.username, label: player.username }))}
                  searchable
                  clearable
                  value={filterValues[filter.value] || ''}
                  onChange={(value) => handleFilterChange(filter.value, value || '')}
                  styles={{
                    root: { marginBottom: 5 },
                    input: {
                      borderRadius: 8,
                      border: "1px solid",
                      borderColor: isDarkMode ? "rgb(75, 85, 99)" : "rgb(229, 231, 235)",
                      backgroundColor: isDarkMode ? "rgb(55, 65, 81)" : "white",
                      color: isDarkMode ? "white" : "black",
                    },
                    label: { color: isDarkMode ? "white" : "black" }
                  }}
                />
              );
            }

            // Other string filters (not game or player)
            else if (filter.type === FilterTypes.string) {
              return (
                <TextInput
                  label={filter.label}
                  key={filter.value}
                  onChange={(event) => handleFilterChange(filter.value, event.currentTarget.value)}
                  value={filterValues[filter.value] || ''}
                  styles={{
                    root: { marginBottom: 5 },
                    input: {
                      borderRadius: 8,
                      border: "1px solid",
                      borderColor: isDarkMode ? "rgb(75, 85, 99)" : "rgb(229, 231, 235)",
                      backgroundColor: isDarkMode ? "rgb(55, 65, 81)" : "white",
                      color: isDarkMode ? "white" : "black",
                    },
                    label: { color: isDarkMode ? "white" : "black" }
                  }}
                />
              );
            } else if (filter.type === FilterTypes.date) {
              return (
                <DateInput
                  label={filter.label}
                  key={filter.value}
                  value={filterValues[filter.value] ? new Date(filterValues[filter.value]) : null}
                  onChange={(date) => handleFilterChange(filter.value, formatDate(date))}
                  styles={{
                    root: { marginBottom: 5 },
                    input: { borderRadius: 8 }
                  }}
                />
              );
            } else if (filter.type === FilterTypes.month) {
              return (
                <MonthPickerInput
                  label={filter.label}
                  key={filter.value}
                  valueFormat="MMMM"
                  clearable
                  value={filterValues[filter.value] ? new Date(new Date().getFullYear(), parseInt(filterValues[filter.value]) - 1, 1) : null}
                  minDate={new Date(new Date().getFullYear(), 0, 1)}
                  maxDate={new Date(new Date().getFullYear(), 11, 31)}
                  onChange={(date) => handleFilterChange(filter.value, date ? String(date.getMonth() + 1) : '')}
                  styles={{
                    root: { marginBottom: 5 },
                    input: { borderRadius: 8 }
                  }}
                />
              );
            } else if (filter.type === FilterTypes.year) {
              return (
                <YearPickerInput
                  label={filter.label}
                  key={filter.value}
                  clearable
                  value={filterValues[filter.value] ? new Date(parseInt(filterValues[filter.value]), 0, 1) : null}
                  onChange={(date) => handleFilterChange(filter.value, date?.getFullYear().toString() || '')}
                  styles={{
                    root: { marginBottom: 5 },
                    input: { borderRadius: 8 }
                  }}
                />
              );
            }
            return null;
          })}
        </Stack>
      </Paper>
    );
  };

  return (
    <Card shadow="sm" padding="xl" className={isDarkMode ? "!bg-gray-800 !border-gray-700" : "!bg-white !border-gray-100"}>
      <Text ta={"center"} fw={600} fz={18} className={isDarkMode ? "!text-white" : "!text-black"}>{title}</Text>
      {renderFilters()}
      {loading ? (
        <Loader />
      ) : error ? (
        <Text c="red">{error}</Text>
      ) : (
        renderData()
      )}

    </Card>
  );
};

export default StatisticCard;