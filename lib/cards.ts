// Card roster. Single source of truth for shop, packs and the collection view.

export type Rarity = 'common' | 'rare' | 'epic' | 'legendary';

export interface Card {
  id: string;
  name: string;
  rarity: Rarity;
  price: number;
  emoji: string;
  blurb: string;
}

export const CARDS: Card[] = [
  {
    id: 'kabiljon',
    name: 'КАБИЛЖОН',
    rarity: 'legendary',
    price: 1500,
    emoji: '🎧',
    blurb: 'засемплил всё, что услышал, и открыл магазин',
  },
  {
    id: 'koch',
    name: 'КОЧ БРАТАН',
    rarity: 'legendary',
    price: 1500,
    emoji: '🧖',
    blurb: 'баня, пар, «койчу» — легендарная фраза на все случаи',
  },
  {
    id: 'golda',
    name: 'ГОЛДА',
    rarity: 'epic',
    price: 700,
    emoji: '🪙',
    blurb: 'услышали «дада», записали «голда». теперь это деньги',
  },
  {
    id: 'komaru',
    name: 'КОМАРУ',
    rarity: 'epic',
    price: 700,
    emoji: '🐱',
    blurb: 'кот-манчкин: коротколапый, служит в армии, любит бананчики',
  },
  {
    id: 'homyak',
    name: 'ХОМЯК',
    rarity: 'rare',
    price: 300,
    emoji: '🐹',
    blurb: 'щёки как два багажника, стратегический запас на зиму',
  },
  {
    id: 'bananchiki',
    name: 'БАНАНЧИКИ',
    rarity: 'rare',
    price: 300,
    emoji: '🍌',
    blurb: 'валюта Комару. обмену не подлежит',
  },
  {
    id: 'banya',
    name: 'БАНЯ',
    rarity: 'rare',
    price: 300,
    emoji: '🪣',
    blurb: 'источник половины контента. веник прилагается',
  },
  {
    id: 'fonk',
    name: 'ФОНК',
    rarity: 'rare',
    price: 300,
    emoji: '📼',
    blurb: 'кассета, на которой всё это держится',
  },
  {
    id: 'plov',
    name: 'ПЛОВ',
    rarity: 'common',
    price: 120,
    emoji: '🍚',
    blurb: 'казан, зирвак, два часа терпения',
  },
  {
    id: 'toyota',
    name: 'ТОЙОТА',
    rarity: 'common',
    price: 120,
    emoji: '🚗',
    blurb: 'тонировка в ноль, музыка громче планов на жизнь',
  },
];

export const CARDS_BY_ID: Record<string, Card> = Object.fromEntries(
  CARDS.map((card) => [card.id, card]),
);

export const RARITY_LABEL: Record<Rarity, string> = {
  common: 'ОБЫЧНАЯ',
  rare: 'РЕДКАЯ',
  epic: 'ЭПИЧЕСКАЯ',
  legendary: 'ЛЕГЕНДАРНАЯ',
};

export const RARITY_ORDER: Rarity[] = ['legendary', 'epic', 'rare', 'common'];

// Pack odds in percent, must sum to 100.
export const PACK_ODDS: Record<Rarity, number> = {
  legendary: 8,
  epic: 22,
  rare: 35,
  common: 35,
};

export function pickPackCard(rand: () => number = Math.random): Card {
  const roll = rand() * 100;
  let threshold = 0;
  for (const rarity of RARITY_ORDER) {
    threshold += PACK_ODDS[rarity];
    if (roll < threshold) {
      const pool = CARDS.filter((card) => card.rarity === rarity);
      return pool[Math.floor(rand() * pool.length)] ?? CARDS[0]!;
    }
  }
  return CARDS[0]!;
}

const BOX_WIDTH = 20;

function visualWidth(text: string): number {
  let width = 0;
  for (const char of text) {
    const cp = char.codePointAt(0) ?? 0;
    const wide = cp >= 0x1f000 || (cp >= 0x2600 && cp <= 0x27bf) || (cp >= 0x2b00 && cp <= 0x2bff);
    width += wide ? 2 : 1;
  }
  return width;
}

function center(text: string, width = BOX_WIDTH): string {
  const pad = Math.max(0, width - visualWidth(text));
  const left = Math.floor(pad / 2);
  return ' '.repeat(left) + text + ' '.repeat(pad - left);
}

export function renderCard(card: Card, quantity = 1): string {
  const lines = [
    `┏${'━'.repeat(BOX_WIDTH)}┓`,
    `┃${center(card.name)}┃`,
    `┃${center(card.emoji)}┃`,
    `┃${center(RARITY_LABEL[card.rarity])}┃`,
    `┗${'━'.repeat(BOX_WIDTH)}┛`,
  ];
  const suffix = quantity > 1 ? ` ×${quantity}` : '';
  return `<code>${lines.join('\n')}</code>\n<i>${card.blurb}</i>${suffix}`;
}

export function shopText(): string {
  const rows: string[] = ['<b>МАГАЗИН КАБИЛЖОНА</b>', ''];
  for (const rarity of RARITY_ORDER) {
    rows.push(`<b>${RARITY_LABEL[rarity]}</b>`);
    for (const card of CARDS.filter((item) => item.rarity === rarity)) {
      rows.push(`${card.emoji} <b>${card.name}</b> — ${card.price} голды · <code>${card.id}</code>`);
    }
    rows.push('');
  }
  rows.push(`🎲 /pack — случайная карточка за 350`);
  rows.push('Покупка — кнопкой ниже или /buy &lt;id&gt;');
  return rows.join('\n');
}
