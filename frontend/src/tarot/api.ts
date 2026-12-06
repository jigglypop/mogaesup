import { api } from '../api/client';

// 타로 (server/src/tarot.rs): the deck's seventy-eight cards, each drawn from the deck's one character, and readings
// of a draw.

export type Suit = 'major' | 'wands' | 'cups' | 'swords' | 'pentacles';
export type TarotCard = {
  /** `major-00` … `major-21`, or a suit and its rank: `cups-01` (the ace) … `cups-14` (the king). */
  id: string;
  name: string;
  suit: Suit;
  number: number;
  /** What it says upright, and reversed. */
  upright: string;
  reversed: string;
  imageUrl: string | null;
  /** The last try at its picture; null when none was asked for. */
  art: 'pending' | 'ready' | 'failed' | null;
  failure: string | null;
};

/** The deck, and the picture of its character that the cards are drawn from (null until an administrator puts one up). */
export type TarotDeck = { cards: TarotCard[]; characterUrl: string | null };

export type Spread = 'one' | 'three';
/** Where the cards of a spread lie, in the order they are turned. */
export const POSITIONS: Record<Spread, readonly string[]> = { one: ['지금'], three: ['과거', '현재', '미래'] };
export type Drawn = { id: string; reversed: boolean };
export type TarotReading = {
  id: string;
  question: string;
  spread: Spread;
  cards: Drawn[];
  status: 'pending' | 'ready' | 'failed';
  /** What the cards say together, each in its place, and what to do with it. */
  reading: { summary: string; cards: string[]; advice: string } | null;
  failure: string | null;
  createdAt: string;
};

export const tarotApi = {
  deck: (signal?: AbortSignal) => api<TarotDeck>('/tarot/deck', { ...(signal ? { signal } : {}) }),
  /** Asks for a reading of the member's draw: it comes back pending. */
  read: (expectedUserId: string, question: string, spread: Spread, cards: readonly Drawn[]) =>
    api<TarotReading>('/tarot/readings', { method: 'POST', body: { expectedUserId, question, spread, cards } }),
  reading: (id: string, signal?: AbortSignal) => api<TarotReading>(`/tarot/readings/${encodeURIComponent(id)}`, { ...(signal ? { signal } : {}) }),
  /** Puts up the picture of the deck's character (a 1024px square as a `data:` URL): an administrator's. */
  character: (image: string) => api<TarotDeck>('/tarot/character', { method: 'PUT', body: { image } }),
  /** Has the card's picture drawn from the deck's character: a paid call, an administrator's. */
  draw: (id: string) => api<{ id: string; art: 'pending' }>(`/tarot/cards/${encodeURIComponent(id)}/art`, { method: 'PUT' }),
};

/** A whole number from 0 up to (not including) `below`, as evenly as the browser's own randomness gives. */
function below(limit: number): number {
  const most = Math.floor(0x1_0000_0000 / limit) * limit;
  const one = new Uint32Array(1);
  do crypto.getRandomValues(one);
  while (one[0]! >= most);
  return one[0]! % limit;
}

/** One in this many cards comes out reversed. */
const REVERSED_ONE_IN = 3;

/** The deck shuffled face down: every card once, in an order nobody knows, each lying one way or the other. */
export function shuffled(cards: readonly TarotCard[]): Drawn[] {
  const pile = cards.map((card) => ({ id: card.id, reversed: below(REVERSED_ONE_IN) === 0 }));
  for (let index = pile.length - 1; index > 0; index--) {
    const other = below(index + 1);
    [pile[index], pile[other]] = [pile[other]!, pile[index]!];
  }
  return pile;
}

const ROMAN = ['0', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX', 'XXI'];
const RANKS = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'P', 'Kn', 'Q', 'K'];
/** The mark in a card's corner: a major card's numeral, or a suit card's rank. */
export const markOf = (card: Pick<TarotCard, 'suit' | 'number'>) => (card.suit === 'major' ? ROMAN[card.number] : RANKS[card.number]) ?? '';
