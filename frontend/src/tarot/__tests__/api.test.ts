import { describe, expect, it } from 'vitest';

import { markOf, shuffled, type TarotCard } from '../api';

const SUITS = ['wands', 'cups', 'swords', 'pentacles'] as const;
const deck: TarotCard[] = [
  ...Array.from({ length: 22 }, (_, number) => ({ id: `major-${String(number).padStart(2, '0')}`, suit: 'major' as const, number })),
  ...SUITS.flatMap((suit) => Array.from({ length: 14 }, (_, index) => ({ id: `${suit}-${String(index + 1).padStart(2, '0')}`, suit, number: index + 1 }))),
].map((card) => ({ ...card, name: card.id, upright: '', reversed: '', dog: '01', imageUrl: null, art: null, failure: null }));

describe('타로 덱', () => {
  it('섞으면 일흔여덟 장이 한 번씩, 다른 순서로 놓이고 더러는 뒤집혀 있다', () => {
    const pile = shuffled(deck);
    expect(pile).toHaveLength(78);
    expect(new Set(pile.map((card) => card.id)).size).toBe(78);
    expect(pile.map((card) => card.id)).not.toEqual(deck.map((card) => card.id));
    const reversed = Array.from({ length: 20 }, () => shuffled(deck)).flat().filter((card) => card.reversed).length;
    // One in three of 1560 cards, give or take.
    expect(reversed).toBeGreaterThan(380);
    expect(reversed).toBeLessThan(660);
  });

  it('카드의 표시는 메이저는 로마 숫자, 수트는 에이스부터 왕까지다', () => {
    expect([0, 1, 9, 21].map((number) => markOf({ suit: 'major', number }))).toEqual(['0', 'I', 'IX', 'XXI']);
    expect([1, 2, 10, 11, 12, 13, 14].map((number) => markOf({ suit: 'cups', number }))).toEqual(['A', '2', '10', 'P', 'Kn', 'Q', 'K']);
  });
});
