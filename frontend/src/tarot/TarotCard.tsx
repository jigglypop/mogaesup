import { BrandMark } from '../ui/BrandMark';
import { markOf, type TarotCard } from './api';

const SUIT_NAMES: Record<TarotCard['suit'], string> = { major: '메이저', wands: '완드', cups: '컵', swords: '소드', pentacles: '펜타클' };

/** A card lying face down. */
export function CardBack() {
  return (
    <span className="mg-tarot-card is-back" aria-hidden="true">
      <span className="mg-tarot-back-mark">
        <BrandMark />
      </span>
    </span>
  );
}

/**
 * A card face up: its picture where one has been drawn (turned over with the card when it lies reversed), else its
 * mark and suit on a plain face; its name under either.
 */
export function CardFace({ card, reversed = false }: { card: TarotCard; reversed?: boolean }) {
  return (
    <span className="mg-tarot-card is-face" data-suit={card.suit} data-reversed={reversed || undefined}>
      <span className="mg-tarot-art">
        {card.imageUrl ? (
          <img src={card.imageUrl} alt="" width={1024} height={1536} loading="lazy" />
        ) : (
          <span className="mg-tarot-plain">
            <b>{markOf(card)}</b>
            <small>{SUIT_NAMES[card.suit]}</small>
          </span>
        )}
      </span>
      <span className="mg-tarot-name">{card.name}</span>
    </span>
  );
}
