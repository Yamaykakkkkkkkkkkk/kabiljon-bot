// Firestore access layer. Every state change runs inside a transaction so the
// gold balance can never go negative and a joke can never be paid twice.

import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';

import { pickPackCard, type Card } from './cards.ts';
import {
  START_GOLD,
  MAX_GOLD_PER_DAY,
  MAX_JOKES_PER_DAY,
  JOKE_COOLDOWN_MS,
  HISTORY_DEPTH,
  TOP_SIZE,
  dayKey,
  previousDayKey,
  dailyGold,
  goldFor,
} from './game.ts';

export interface DailyState {
  date: string;
  jokes: number;
  gold: number;
}

export interface PlayerState {
  gold: number;
  streak: number;
  lastDaily: string | null;
  lastJokeAt: number;
  jokesTotal: number;
  bestScore: number;
  daily: DailyState;
  username?: string | null;
  createdAt: number;
  updatedAt: number;
}

let cached: Firestore | null = null;

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

function getApp(): App {
  const existing = getApps();
  if (existing.length > 0) return existing[0]!;
  return initializeApp({
    credential: cert({
      projectId: requiredEnv('FIREBASE_PROJECT_ID'),
      clientEmail: requiredEnv('FIREBASE_CLIENT_EMAIL'),
      // Vercel stores multi-line values with escaped newlines.
      privateKey: requiredEnv('FIREBASE_PRIVATE_KEY').replace(/\\n/g, '\n'),
    }),
  });
}

export function db(): Firestore {
  if (!cached) cached = getFirestore(getApp());
  return cached;
}

const playerRef = (tgId: string | number) => db().collection('players').doc(String(tgId));

function emptyPlayer(now: number): PlayerState {
  return {
    gold: START_GOLD,
    streak: 0,
    lastDaily: null,
    lastJokeAt: 0,
    jokesTotal: 0,
    bestScore: 0,
    daily: { date: '', jokes: 0, gold: 0 },
    createdAt: now,
    updatedAt: now,
  };
}

function isAlreadyExists(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: number }).code === 6;
}

export async function ensurePlayer(
  tgId: string | number,
  username?: string | null,
): Promise<PlayerState> {
  const ref = playerRef(tgId);
  const now = Date.now();
  const snap = await ref.get();
  if (!snap.exists) {
    const fresh = emptyPlayer(now);
    try {
      await ref.create({ ...fresh, username: username ?? null });
      return { ...fresh, username: username ?? null };
    } catch (error) {
      if (!isAlreadyExists(error)) throw error;
    }
  }
  const stored = (await ref.get()).data() as PlayerState | undefined;
  const player = stored ?? emptyPlayer(now);
  if (username && player.username !== username) {
    await ref.set({ username, updatedAt: now }, { merge: true });
    player.username = username;
  }
  return player;
}

export async function getPlayer(tgId: string | number): Promise<PlayerState | null> {
  const snap = await playerRef(tgId).get();
  return snap.exists ? (snap.data() as PlayerState) : null;
}

export async function getRecentJokeTexts(tgId: string | number): Promise<string[]> {
  const snap = await playerRef(tgId)
    .collection('jokes')
    .orderBy('createdAt', 'desc')
    .limit(HISTORY_DEPTH)
    .get();
  return snap.docs.map((doc) => String(doc.data().text ?? ''));
}

export type SubmitResult =
  | { status: 'ok'; gold: number; total: number; streak: number; jokesLeft: number; score: number }
  | { status: 'duplicate'; total: number }
  | { status: 'cooldown'; waitMs: number }
  | { status: 'daily_cap' };

export async function submitJoke(params: {
  tgId: string | number;
  text: string;
  hash: string;
  score: number;
  multiplier: number;
}): Promise<SubmitResult> {
  const ref = playerRef(params.tgId);
  const jokeRef = ref.collection('jokes').doc(params.hash);

  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const now = Date.now();
    const exists = snap.exists;
    const player = exists ? (snap.data() as PlayerState) : emptyPlayer(now);
    const day = dayKey(now);

    if (player.lastJokeAt > 0 && now - player.lastJokeAt < JOKE_COOLDOWN_MS) {
      return { status: 'cooldown', waitMs: JOKE_COOLDOWN_MS - (now - player.lastJokeAt) };
    }

    const daily: DailyState =
      player.daily?.date === day ? player.daily : { date: day, jokes: 0, gold: 0 };

    if (daily.jokes >= MAX_JOKES_PER_DAY) return { status: 'daily_cap' };

    const duplicate = await tx.get(jokeRef);
    if (duplicate.exists) {
      tx.set(ref, { lastJokeAt: now, updatedAt: now }, { merge: true });
      return { status: 'duplicate', total: player.gold };
    }

    const earned = Math.max(
      0,
      Math.min(Math.round(goldFor(params.score, player.streak) * params.multiplier), MAX_GOLD_PER_DAY - daily.gold),
    );

    tx.create(jokeRef, {
      text: params.text,
      score: params.score,
      gold: earned,
      createdAt: now,
    });
    tx.set(
      ref,
      {
        gold: player.gold + earned,
        jokesTotal: player.jokesTotal + 1,
        bestScore: Math.max(player.bestScore, params.score),
        lastJokeAt: now,
        daily: { date: day, jokes: daily.jokes + 1, gold: daily.gold + earned },
        updatedAt: now,
        ...(exists ? {} : { ...emptyPlayer(now), gold: player.gold + earned }),
      },
      { merge: true },
    );

    return {
      status: 'ok',
      gold: earned,
      total: player.gold + earned,
      streak: player.streak,
      jokesLeft: MAX_JOKES_PER_DAY - daily.jokes - 1,
      score: params.score,
    };
  });
}

export type BuyResult =
  | { status: 'ok'; gold: number; qty: number }
  | { status: 'no_gold'; gold: number; need: number };

export async function buyCard(tgId: string | number, card: Card): Promise<BuyResult> {
  const ref = playerRef(tgId);
  const cardRef = ref.collection('cards').doc(card.id);

  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const now = Date.now();
    const player = snap.exists ? (snap.data() as PlayerState) : emptyPlayer(now);
    if (player.gold < card.price) {
      return { status: 'no_gold', gold: player.gold, need: card.price - player.gold };
    }

    const owned = await tx.get(cardRef);
    const qty = owned.exists ? Number(owned.data()?.qty ?? 0) + 1 : 1;

    if (owned.exists) tx.update(cardRef, { qty, updatedAt: now });
    else tx.create(cardRef, { qty, firstAt: now, updatedAt: now });

    tx.set(
      ref,
      {
        gold: player.gold - card.price,
        updatedAt: now,
        ...(snap.exists ? {} : { ...emptyPlayer(now), gold: player.gold - card.price }),
      },
      { merge: true },
    );

    return { status: 'ok', gold: player.gold - card.price, qty };
  });
}

export type PackResult =
  | { status: 'ok'; card: Card; gold: number; qty: number }
  | { status: 'no_gold'; gold: number; need: number };

export async function buyPack(tgId: string | number, price: number): Promise<PackResult> {
  const ref = playerRef(tgId);

  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const now = Date.now();
    const player = snap.exists ? (snap.data() as PlayerState) : emptyPlayer(now);
    if (player.gold < price) return { status: 'no_gold', gold: player.gold, need: price - player.gold };

    const card = pickPackCard();
    const cardRef = ref.collection('cards').doc(card.id);
    const owned = await tx.get(cardRef);
    const qty = owned.exists ? Number(owned.data()?.qty ?? 0) + 1 : 1;

    if (owned.exists) tx.update(cardRef, { qty, updatedAt: now });
    else tx.create(cardRef, { qty, firstAt: now, updatedAt: now });

    tx.set(
      ref,
      {
        gold: player.gold - price,
        updatedAt: now,
        ...(snap.exists ? {} : { ...emptyPlayer(now), gold: player.gold - price }),
      },
      { merge: true },
    );

    return { status: 'ok', card, gold: player.gold - price, qty };
  });
}

export type DailyResult =
  | { status: 'ok'; amount: number; streak: number; gold: number }
  | { status: 'already'; gold: number };

export async function claimDaily(tgId: string | number): Promise<DailyResult> {
  const ref = playerRef(tgId);

  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const now = Date.now();
    const day = dayKey(now);
    const player = snap.exists ? (snap.data() as PlayerState) : emptyPlayer(now);

    if (player.lastDaily === day) return { status: 'already', gold: player.gold };

    const streak = player.lastDaily === previousDayKey(now) ? player.streak + 1 : 1;
    const amount = dailyGold(streak);

    tx.set(
      ref,
      {
        gold: player.gold + amount,
        streak,
        lastDaily: day,
        updatedAt: now,
        ...(snap.exists ? {} : { ...emptyPlayer(now), gold: player.gold + amount }),
      },
      { merge: true },
    );

    return { status: 'ok', amount, streak, gold: player.gold + amount };
  });
}

export interface TopEntry {
  tgId: string;
  username: string | null;
  gold: number;
}

export async function topPlayers(): Promise<TopEntry[]> {
  const snap = await db().collection('players').orderBy('gold', 'desc').limit(TOP_SIZE).get();
  return snap.docs.map((doc) => ({
    tgId: doc.id,
    username: (doc.data().username as string | null) ?? null,
    gold: Number(doc.data().gold ?? 0),
  }));
}

export interface InventoryEntry {
  cardId: string;
  qty: number;
}

export async function getInventory(tgId: string | number): Promise<InventoryEntry[]> {
  const snap = await playerRef(tgId).collection('cards').get();
  return snap.docs.map((doc) => ({ cardId: doc.id, qty: Number(doc.data().qty ?? 0) }));
}

// Telegram retries a delivery when a response is slow, so each update id is
// claimed once. Returns false when the update was already handled.
export async function markSeen(updateId: number): Promise<boolean> {
  try {
    await db()
      .collection('seen')
      .doc(String(updateId))
      .create({ expireAt: Timestamp.fromMillis(Date.now() + 7 * 86_400_000) });
    return true;
  } catch (error) {
    if (isAlreadyExists(error)) return false;
    throw error;
  }
}

export async function health(): Promise<boolean> {
  await db().collection('players').limit(1).get();
  return true;
}
