// Minimal Telegram Bot API client. Only the methods the bot actually uses.

export interface InlineButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface SendOptions {
  parse_mode?: 'HTML';
  disable_web_page_preview?: boolean;
  reply_markup?: { inline_keyboard: InlineButton[][] };
}

function botToken(): string {
  const token = process.env.BOT_TOKEN;
  if (!token) throw new Error('BOT_TOKEN is not set');
  return token;
}

export interface BotIdentity {
  id: number;
  username?: string;
}

let identity: BotIdentity | null = null;

// Cached per warm instance: used to detect mentions and replies to the bot.
export async function getMe(): Promise<BotIdentity | null> {
  if (identity) return identity;
  const me = await tgCall<BotIdentity>('getMe', {});
  if (me) identity = me;
  return me;
}

export async function tgCall<T>(method: string, payload: Record<string, unknown>): Promise<T | null> {
  const response = await fetch(`https://api.telegram.org/bot${botToken()}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await response.json()) as { ok: boolean; result?: T; description?: string };
  if (!data.ok) {
    console.error(`telegram ${method} failed: ${data.description ?? 'unknown error'}`);
    return null;
  }
  return data.result ?? null;
}

export function sendMessage(chatId: number | string, text: string, options: SendOptions = {}) {
  return tgCall('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...options,
  });
}

export function editMessageText(
  chatId: number | string,
  messageId: number,
  text: string,
  options: SendOptions = {},
) {
  return tgCall('editMessageText', {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...options,
  });
}

export function answerCallbackQuery(callbackQueryId: string, text?: string) {
  return tgCall('answerCallbackQuery', { callback_query_id: callbackQueryId, text, show_alert: false });
}
