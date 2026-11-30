import { Container, Text } from '@mantine/core';
import { useEffect, useState } from 'react';
import { MatchCardInterface } from '../model/Interfaces';
import MatchCard from '../components/MatchCards';
import { MasonryInfiniteGrid } from "@egjs/react-infinitegrid";
import { useViewportSize } from '@mantine/hooks';
import { useTranslation } from 'react-i18next';
import { apiJson, errorMessage } from '../api/client';

const MatchHistoryPage = () => {

  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [matches, setMatches] = useState<MatchCardInterface[]>([]);
  const { width } = useViewportSize();
  const { t } = useTranslation();


  const getColumnCount = () => {
    if (width < 576) return 1;      // Mobile
    if (width < 768) return 2;      // Tablet small
    if (width < 992) return 2;      // Tablet large
    if (width < 1200) return 2;     // IPad portrait 
    if (width < 1400) return 3;     // Desktop medium / IPad landscape
    return 4;                       // Desktop large
  };

  useEffect(() => {
    let cancelled = false;
    const loadMatchHistory = async () => {
      setLoading(true);
      try {
        const data = await apiJson<MatchCardInterface[]>("/matchHistory", { method: "GET" });
        if (cancelled) return;
        setMatches(Array.isArray(data) ? data : []);
        setError(null);
      } catch (error) {
        if (cancelled) return;
        setError(errorMessage(error, t("MatchHistoryLoadError", { defaultValue: "Unable to load the match history" })));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadMatchHistory();
    return () => {
      cancelled = true;
    };
  }, [t]);

  return (
    <Container size="xl" px="xs">
      <Text size="xl" mb="md">{t("MatchHistoryTitle", { defaultValue: "Match History" })}</Text>
      {loading ? (
        <Text>{t("MatchHistoryLoadingMessage", { defaultValue: "Loading..." })}</Text>
      ) : error ? (
        <Text c="red">{error}</Text>
      ) : matches.length === 0 ? (
        <Text c="dimmed">{t("MatchHistoryEmpty", { defaultValue: "No matches logged yet" })}</Text>
      ) : (

        <MasonryInfiniteGrid
          gap={16}
          column={getColumnCount()}
          align="center"
          itemGroup={false}
        >
          {matches.map((match, index) => (
            <div key={match._id ?? index} className='!p-2'>
              <MatchCard
                game_name={match.game_name}
                date={match.date}
                game_duration={match.game_duration}
                winner={match.winner}
                game_image={match.game_image}
                players={match.players}
                notes={match.notes}
                image_url={match.image_url}
                is_cooperative={match.is_cooperative}
                is_team_match={match.is_team_match}
                winning_team={match.winning_team}
                use_manual_winner={match.use_manual_winner}
              />
            </div>
          ))}
        </MasonryInfiniteGrid>


      )}
    </Container>
  );
};

export default MatchHistoryPage;

