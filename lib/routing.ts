// Group chats get every message when privacy mode is off, so decide what counts
// as an attempt to talk to the bot. Private chats are always accepted.

import { GROUP_HOOKS } from './memes.ts';

export const MIN_GROUP_JOKE_LENGTH = 12;

export function looksLikeJokeInGroup(text: string): boolean {
  const trimmed = text.trim();
  if ([...trimmed].length < MIN_GROUP_JOKE_LENGTH) return false;
  const lower = trimmed.toLowerCase();
  return GROUP_HOOKS.some((hook) => lower.includes(hook));
}

export function shouldHandleInGroup(input: {
  text: string;
  mentioned: boolean;
  replyToBot: boolean;
}): boolean {
  if (input.mentioned || input.replyToBot) return true;
  return looksLikeJokeInGroup(input.text);
}
