// Telegram webhook entrypoint: one POST per update.

import {
  CARDS,
  CARDS_BY_ID,
  RARITY_ORDER,
  renderCard,
  shopText,
  type Card,
} from '../lib/cards.ts';
import {
  buyCard,
  buyPack,
  claimDaily,
  ensurePlayer,
  getInventory,
  getPlayer,
  getRecentJokeTexts,
  health,
  markSeen,
  submitJoke,
  topPlayers,
} from '../lib/db.ts';
import { MAX_JOKE_LENGTH, PACK_PRICE } from '../lib/game.ts';
import { LORE, TEXTS, pickRoast, rollEvent, tierFor } from '../lib/memes.ts';
import { estimateScore, jokeHash } from '../lib/rate.ts';
import { shouldHandleInGroup } from '../lib/routing.ts';
import { answerCallbackQuery, getMe, sendMessage, type InlineButton } from '../lib/telegram.ts';

export const config = { maxDuration: 30 };

interface RequestLike {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface ResponseLike {
  status(code: number): ResponseLike;
  json(body: unknown): void;
  setHeader(name: string, value: string): void;
}

interface TgUser {
  id: number;
  username?: string;
  first_name?: string;
  is_bot?: boolean;
}

interface TgChat {
  id: number;
  type?: string;
}

interface TgMessage {
  message_id: number;
  from?: TgUser;
  chat: TgChat;
  text?: string;
  new_chat_members?: TgUser[];
  reply_to_message?: { message_id: number; from?: TgUser };
}

interface TgCallbackQuery {
  id: string;
  from: TgUser;
  data?: string;
  message?: { message_id: number; chat: TgChat };
}

interface TgUpdate {
  update_id?: number;
  message?: TgMessage;
  callback_query?: TgCallbackQuery;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function shopKeyboard(): { inline_keyboard: InlineButton[][] } {
  const rows: InlineButton[][] = [];
  const ordered = RARITY_ORDER.flatMap((rarity) => CARDS.filter((card) => card.rarity === rarity));
  for (let index = 0; index < ordered.length; index += 2) {
    rows.push(
      ordered.slice(index, index + 2).map((card) => ({
        text: `${card.emoji} ${card.price}`,
        callback_data: `buy:${card.id}`,
      })),
    );
  }
  rows.push([{ text: '🎲 ПАК 350', callback_data: 'pack' }]);
  return { inline_keyboard: rows };
}

function mainKeyboard(): { inline_keyboard: InlineButton[][] } {
  return {
    inline_keyboard: [
      [
        { text: '🛒 МАГАЗИН', callback_data: 'shop' },
        { text: '🎒 КОЛЛЕКЦИЯ', callback_data: 'cards' },
      ],
    ],
  };
}

function introText(gold: number): string {
  return [
    '<b>КАБИЛЖОН НА СВЯЗИ, БРАТАН</b>',
    '',
    'Пиши шутку одним сообщением — я оценю её от 0 до 100.',
    'Слабо — «койчу, братан». Сильно — «дада, братан» и голда.',
    '',
    `У тебя уже <b>${gold}</b> голды. Голда — это карточки в магазине.`,
    '',
    '/shop — магазин · /help — как играть · /lore — откуда мемы',
  ].join('\n');
}

async function replyJoke(
  chatId: number,
  tgId: string,
  username: string | undefined,
  text: string,
): Promise<void> {
  if ([...text].length > MAX_JOKE_LENGTH) {
    await sendMessage(chatId, TEXTS.tooLong);
    return;
  }

  await ensurePlayer(tgId, username);
  const history = await getRecentJokeTexts(tgId);
  const { score } = estimateScore(text, history);

  if (score === 0) {
    await sendMessage(chatId, `<b>КОЙЧУ, БРАТАН</b>\n<i>${TEXTS.tooShort}</i>`);
    return;
  }

  const event = rollEvent();
  const result = await submitJoke({
    tgId,
    text,
    hash: jokeHash(text),
    score,
    multiplier: event?.mult ?? 1,
  });

  if (result.status === 'cooldown') {
    const seconds = Math.max(1, Math.ceil(result.waitMs / 1000));
    await sendMessage(chatId, TEXTS.cooldown.replace('{sec}', String(seconds)));
    return;
  }
  if (result.status === 'daily_cap') {
    await sendMessage(chatId, TEXTS.dailyCap);
    return;
  }
  if (result.status === 'duplicate') {
    const line = TEXTS.duplicate[Math.floor(Math.random() * TEXTS.duplicate.length)]!;
    await sendMessage(chatId, `<i>${line}</i>\nГолда: <b>${result.total}</b>`);
    return;
  }

  const tier = tierFor(score);
  const lines = [
    `<b>${tier.label}</b>`,
    `оценка <b>${score}</b>/100 · +<b>${result.gold}</b> голды · всего <b>${result.total}</b>`,
  ];
  if (event) lines.push(`<i>${event.line}</i>`);
  lines.push('', `<i>${pickRoast(tier)}</i>`);
  if (result.jokesLeft <= 3) lines.push(`шуток на сегодня осталось: ${result.jokesLeft}`);

  await sendMessage(chatId, lines.join('\n'));
}

async function handlePurchase(chatId: number, tgId: string, card: Card): Promise<void> {
  await ensurePlayer(tgId);
  const result = await buyCard(tgId, card);
  if (result.status === 'no_gold') {
    await sendMessage(
      chatId,
      `${TEXTS.noGold.replace('{need}', String(result.need))}\nУ тебя <b>${result.gold}</b> голды.`,
    );
    return;
  }
  const suffix = result.qty > 1 ? `\n${TEXTS.alreadyOwned.replace('{qty}', String(result.qty))}` : '';
  await sendMessage(chatId, `${renderCard(card, result.qty)}${suffix}\nБаланс: <b>${result.gold}</b> голды`);
}

async function handlePack(chatId: number, tgId: string): Promise<void> {
  await ensurePlayer(tgId);
  const result = await buyPack(tgId, PACK_PRICE);
  if (result.status === 'no_gold') {
    await sendMessage(
      chatId,
      `${TEXTS.noGold.replace('{need}', String(result.need))}\nУ тебя <b>${result.gold}</b> голды.`,
    );
    return;
  }
  await sendMessage(
    chatId,
    `🎲 <b>ИЗ ПАКА</b>\n\n${renderCard(result.card, result.qty)}\nБаланс: <b>${result.gold}</b> голды`,
  );
}

async function handleCards(chatId: number, tgId: string): Promise<void> {
  await ensurePlayer(tgId);
  const inventory = await getInventory(tgId);
  const player = await getPlayer(tgId);
  if (inventory.length === 0) {
    await sendMessage(chatId, `🎒 <i>коллекция пустая, братан</i>\n\nЗагляни в /shop`, {
      reply_markup: mainKeyboard(),
    });
    return;
  }
  const owned = new Map(inventory.map((entry) => [entry.cardId, entry.qty]));
  const blocks = CARDS.filter((card) => owned.has(card.id))
    .sort((a, b) => b.price - a.price)
    .map((card) => renderCard(card, owned.get(card.id) ?? 1));
  await sendMessage(
    chatId,
    `🎒 <b>КОЛЛЕКЦИЯ</b> · ${inventory.length}/${CARDS.length} · голда: <b>${player?.gold ?? 0}</b>\n\n${blocks.join('\n\n')}`,
  );
}

async function handleTop(chatId: number): Promise<void> {
  const entries = await topPlayers();
  if (entries.length === 0) {
    await sendMessage(chatId, TEXTS.emptyTop);
    return;
  }
  const medals = ['🥇', '🥈', '🥉'];
  const lines = entries.map((entry, index) => {
    const name = entry.username ? `@${escapeHtml(entry.username)}` : `братан #${entry.tgId.slice(0, 4)}`;
    return `${medals[index] ?? `${index + 1}.`} ${name} — <b>${entry.gold}</b>`;
  });
  await sendMessage(chatId, `<b>ТОП ПО ГОЛДЕ</b>\n\n${lines.join('\n')}`);
}

async function handleDaily(chatId: number, tgId: string): Promise<void> {
  await ensurePlayer(tgId);
  const result = await claimDaily(tgId);
  if (result.status === 'already') {
    await sendMessage(chatId, TEXTS.dailyAlready);
    return;
  }
  await sendMessage(
    chatId,
    `${TEXTS.dailyOk.replace('{amount}', String(result.amount)).replace('{streak}', String(result.streak))}\nБаланс: <b>${result.gold}</b>`,
  );
}

async function handleCommand(chatId: number, tgId: string, username: string | undefined, command: string, arg: string) {
  switch (command) {
    case 'start': {
      const player = await ensurePlayer(tgId, username);
      await sendMessage(chatId, introText(player.gold), { reply_markup: mainKeyboard() });
      return;
    }
    case 'help':
      await sendMessage(chatId, TEXTS.help);
      return;
    case 'lore':
      await sendMessage(chatId, LORE);
      return;
    case 'rules':
      await sendMessage(chatId, TEXTS.rules);
      return;
    case 'shop':
      await sendMessage(chatId, shopText(), { reply_markup: shopKeyboard() });
      return;
    case 'buy': {
      const card = CARDS_BY_ID[arg.trim().toLowerCase()];
      if (!card) {
        await sendMessage(chatId, TEXTS.unknownCard, { reply_markup: shopKeyboard() });
        return;
      }
      await handlePurchase(chatId, tgId, card);
      return;
    }
    case 'pack':
      await handlePack(chatId, tgId);
      return;
    case 'cards':
      await handleCards(chatId, tgId);
      return;
    case 'top':
      await handleTop(chatId);
      return;
    case 'daily':
      await handleDaily(chatId, tgId);
      return;
    case 'report':
      await sendMessage(chatId, TEXTS.report);
      return;
    default:
      await sendMessage(chatId, 'нет такой команды, братан\n\n' + TEXTS.help);
  }
}

async function handleMessage(message: TgMessage): Promise<void> {
  const from = message.from;
  if (!from || from.is_bot) return;

  const bot = await getMe();
  const botId = bot?.id ?? 0;
  const botUsername = bot?.username?.toLowerCase();
  const chatId = message.chat.id;
  const tgId = String(from.id);
  const isPrivate = !message.chat.type || message.chat.type === 'private';

  if (message.new_chat_members?.some((member) => member.id === botId)) {
    await sendMessage(chatId, TEXTS.joined, { reply_markup: mainKeyboard() });
    return;
  }

  const text = message.text?.trim() ?? '';
  const mentioned = Boolean(botUsername && text.toLowerCase().includes(`@${botUsername}`));
  const replyToBot = message.reply_to_message?.from?.id === botId;
  const addressed = isPrivate || mentioned || replyToBot;

  if (!text) {
    if (addressed) await sendMessage(chatId, TEXTS.notText);
    return;
  }

  const match = /^\/([a-zA-Z_]+)(?:@([\w_]+))?\s*([\s\S]*)$/.exec(text);
  if (match) {
    const target = match[2]?.toLowerCase();
    // A command addressed to another bot is not ours.
    if (target && target !== botUsername) return;
    await handleCommand(chatId, tgId, from.username, match[1]!.toLowerCase(), match[3] ?? '');
    return;
  }

  // In groups the bot keeps quiet until it is addressed or the message looks like a joke.
  if (!isPrivate && !addressed && !shouldHandleInGroup({ text, mentioned, replyToBot: false })) return;

  await replyJoke(chatId, tgId, from.username, text);
}

async function handleCallback(query: TgCallbackQuery): Promise<void> {
  const message = query.message;
  const tgId = String(query.from.id);
  if (!message) {
    await answerCallbackQuery(query.id);
    return;
  }
  const chatId = message.chat.id;
  const data = query.data ?? '';

  if (data === 'shop') {
    await answerCallbackQuery(query.id);
    await sendMessage(chatId, shopText(), { reply_markup: shopKeyboard() });
    return;
  }
  if (data === 'cards') {
    await answerCallbackQuery(query.id);
    await handleCards(chatId, tgId);
    return;
  }
  if (data === 'pack') {
    await answerCallbackQuery(query.id, 'кручу пак...');
    await handlePack(chatId, tgId);
    return;
  }
  if (data.startsWith('buy:')) {
    const card = CARDS_BY_ID[data.slice(4)];
    if (!card) {
      await answerCallbackQuery(query.id, 'нет такой карточки');
      return;
    }
    await answerCallbackQuery(query.id, `покупаю ${card.name}`);
    await handlePurchase(chatId, tgId, card);
    return;
  }
  await answerCallbackQuery(query.id);
}

async function handleUpdate(update: TgUpdate): Promise<void> {
  if (update.callback_query) {
    await handleCallback(update.callback_query);
    return;
  }
  if (update.message) {
    await handleMessage(update.message);
  }
}

export default async function handler(req: RequestLike, res: ResponseLike): Promise<void> {
  res.setHeader('cache-control', 'no-store');

  if (req.method === 'GET') {
    try {
      await health();
      res.status(200).json({ ok: true, db: 'ok', time: new Date().toISOString() });
    } catch (error) {
      res.status(503).json({ ok: false, db: 'error', message: (error as Error).message });
    }
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'method not allowed' });
    return;
  }

  const secret = process.env.WEBHOOK_SECRET;
  const provided = req.headers['x-telegram-bot-api-secret-token'];
  if (!secret || provided !== secret) {
    res.status(401).json({ ok: false, error: 'unauthorized' });
    return;
  }

  let update: TgUpdate;
  try {
    update = typeof req.body === 'string' ? (JSON.parse(req.body) as TgUpdate) : (req.body as TgUpdate);
  } catch {
    res.status(400).json({ ok: false, error: 'bad json' });
    return;
  }

  try {
    if (typeof update.update_id === 'number') {
      const fresh = await markSeen(update.update_id);
      if (!fresh) {
        res.status(200).json({ ok: true, skipped: 'duplicate update' });
        return;
      }
    }
    await handleUpdate(update);
    res.status(200).json({ ok: true });
  } catch (error) {
    console.error('update failed', error);
    res.status(200).json({ ok: false, error: (error as Error).message });
  }
}
