import { Card, Text, Image, Title, Badge, Group, ActionIcon, Tooltip, useMantineColorScheme } from "@mantine/core";
import { WishListCardInterface } from "../model/Interfaces";
import { useState } from "react";
import { notifications } from "@mantine/notifications";
import { IconX } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { apiJson, errorMessage, jsonBody } from "../api/client";


const WishListCard = ({ name, thumbnail, minPlayers, maxPlayers, notes, playingTime, username, gameId, onDelete }: WishListCardInterface) => {
  const { colorScheme } = useMantineColorScheme();
  const isDarkMode = colorScheme === "dark";
  const [deleting, setDeleting] = useState(false);

  const { t } = useTranslation();

  const handleDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    try {
      await apiJson("/removewishlist", { method: "DELETE", ...jsonBody({ game_id: gameId }) });
      onDelete?.();
    } catch (error) {
      notifications.show({
        color: "red",
        title: t("Error", { defaultValue: "Error" }),
        message: errorMessage(error, t("WishListCardRemoveError", { defaultValue: "Unable to remove the game from the wishlist" })),
      });
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Card
      shadow="sm"
      padding="lg"
      radius="md"
      className="!border !overflow-hidden !transition-shadow hover:!shadow-md !h-full !flex !flex-col"
      style={{
        backgroundColor: isDarkMode ? "#1f2937" : "white",
        borderColor: isDarkMode ? "#6b7280" : "#e5e7eb",
      }}
    >

      {/* Image Section */}
      <Card.Section>
        <div className="!relative !overflow-hidden !h-[160px]">
          {/* Delete Button */}
          <Tooltip label={t("WishListCardRemoveFromWishlist", { defaultValue: "Remove from wishlist" })}>
            <ActionIcon
              color="red"
              variant="subtle"
              onClick={handleDelete}
              loading={deleting}
              className="!absolute !top-2 !right-2 !z-10 !shadow-sm !transition-colors"
              style={{
                backgroundColor: isDarkMode ? "rgba(31, 41, 55, 0.8)" : "rgba(255, 255, 255, 0.8)",
                "&:hover": {
                  backgroundColor: isDarkMode ? "#7f1d1d" : "#fef2f2",
                }
              }}
              radius="xl"
              size="md"
              aria-label="Remove from wishlist"
            >
              <IconX size={16} stroke={2} />
            </ActionIcon>
          </Tooltip>
          <Image
            src={thumbnail}
            alt={name}
            fit="cover"
            className="!w-full !h-full !object-cover !transition-transform hover:!scale-105"
            loading="lazy"
          />
        </div>
      </Card.Section>

      {/* Content Section */}
      <Card.Section className="!px-4 !py-3 !flex-1 !flex !flex-col">
        <Title
          order={4}
          lineClamp={1}
          className="!mt-1 !mb-2 !tracking-tight"
          c={isDarkMode ? "gray.1" : "gray.9"}
        >
          {name}
        </Title>

        <Group gap="sm" className="!mb-2">
          <Badge
            className="!font-normal !px-2"
            variant="light"
            style={{
              backgroundColor: isDarkMode ? "#1e40af" : "#dbeafe",
              color: isDarkMode ? "#93c5fd" : "#1d4ed8",
            }}
          >
            {minPlayers} - {maxPlayers} {t("WishListCardPlayers", { defaultValue: "players" })}
          </Badge>
          <Badge
            className="!font-normal !px-2"
            variant="light"
            style={{
              backgroundColor: isDarkMode ? "#d97706" : "#fef3c7",
              color: isDarkMode ? "#fbbf24" : "#d97706",
            }}
          >
            {playingTime} {t("WishListCardMinutes", { defaultValue: "min" })}
          </Badge>
          <Badge
            className="!font-normal !px-2"
            variant="light"
            style={{
              backgroundColor: isDarkMode ? "#059669" : "#d1fae5",
              color: isDarkMode ? "#34d399" : "#047857",
            }}
          >
            {username}
          </Badge>
        </Group>

        {notes && (
          <div className="!mt-auto">
            <Text
              size="sm"
              fw={500}
              className="!mb-1"
              c={isDarkMode ? "gray.1" : "gray.7"}
            >
              {t("WishListCardNotes", { defaultValue: "Notes" })}
            </Text>
            <Text
              size="sm"
              lineClamp={3}
              className="!leading-snug !text-sm"
              style={{ wordBreak: 'break-word' }}
              c={isDarkMode ? "gray.3" : "gray.6"}
            >
              {notes}
            </Text>
          </div>
        )}
      </Card.Section>
    </Card>
  );
};

export default WishListCard;