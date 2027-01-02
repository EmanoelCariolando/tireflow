export interface GroupNews {
  /** Never change or reuse an id: each store remembers the ones it already announced. */
  id: string;
  text: string;
}

/**
 * What the store group is told after an update, oldest first.
 * Add a line only when people in the group will notice the change in their messages.
 * Never list panel, backup, security or internal changes, nor what only the owner or the boss sees.
 */
export const GROUP_NEWS: readonly GroupNews[] = [
  { id: '2027-01-avisos', text: 'Quando o bot ganhar uma novidade para vocês, ela será avisada aqui no grupo.' },
];

export function formatGroupNews(news: readonly GroupNews[]): string {
  return ['🆕 *TIREFLOW ATUALIZADO*', '', '*O que mudou:*', ...news.map(({ text }) => `• ${text}`)].join('\n');
}
