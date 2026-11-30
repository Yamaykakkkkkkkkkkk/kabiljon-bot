import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { estimateScore, jokeHash, normalizeText, tokenize } from '../lib/rate.ts';
import { goldFor, dayKey, dailyGold, previousDayKey } from '../lib/game.ts';
import { pickPackCard, CARDS } from '../lib/cards.ts';
import { looksLikeJokeInGroup, shouldHandleInGroup } from '../lib/routing.ts';

describe('scorer', () => {
  it('returns zero for empty and near-empty input', () => {
    assert.equal(estimateScore('').score, 0);
    assert.equal(estimateScore('   ').score, 0);
    assert.equal(estimateScore('а').score, 0);
  });

  it('keeps the score inside 0..100 and integer', () => {
    const samples = [
      'койчу, братан, зато баня тёплая — а он веник забыл',
      'АААААААААААА БРАТАН АААААА',
      'шел по улице увидел собаку она сказала гав и я понял жизнь',
      'баня, койчу, дада, голда, кабилжон, комару, бананчик, хомяк, фонк — всё в одном',
    ];
    for (const sample of samples) {
      const { score } = estimateScore(sample);
      assert.ok(Number.isInteger(score), `integer score for: ${sample}`);
      assert.ok(score >= 0 && score <= 100, `bounded score for: ${sample}`);
    }
  });

  it('rewards meme awareness', () => {
    const plain = estimateScore('вчера был в гостях и ел очень много разных салатов весь вечер').score;
    const meme = estimateScore('вчера был в бане, братан, и там опять началось это койчу').score;
    assert.ok(meme > plain, `meme ${meme} should beat plain ${plain}`);
  });

  it('rewards the misheard payoff', () => {
    const withPayoff = estimateScore('он сказал дада, а я услышал голда и сразу купил карточку').score;
    const withoutPayoff = estimateScore('он сказал вчера что пойдёт домой и сразу купил карточку').score;
    assert.ok(withPayoff > withoutPayoff);
  });

  it('punishes spam: caps, repeats, links', () => {
    const spam = estimateScore('АААААААААААААААААААА БРАТАН ААААААААААААААААААА ААААААААААААААААААА').score;
    const normal = estimateScore('братан, в бане было тепло и веник был свежий, всё как надо').score;
    assert.ok(spam < normal, `spam ${spam} should be worse than normal ${normal}`);
  });

  it('punishes repeating a previous joke', () => {
    const joke = 'баня, койчу братан, зато веник был свежий и пар хороший';
    const fresh = estimateScore(joke, []).score;
    const repeated = estimateScore(joke, [joke]).score;
    const similar = estimateScore(joke, ['баня, койчу братан, зато веник был свежий и пар хороший!']).score;
    assert.ok(repeated < fresh, `repeated ${repeated} should be worse than fresh ${fresh}`);
    assert.ok(similar <= fresh);
  });

  it('gives a strong known-good joke a high score', () => {
    const { score } = estimateScore('койчу, братан, зато баня тёплая — а он веник забыл, теперь парится сам');
    assert.ok(score >= 80, `expected >= 80, got ${score}`);
  });

  it('normalizes text for hashing', () => {
    assert.equal(normalizeText('  Привет, ЁЖ!  '), 'привет еж');
    assert.deepEqual(tokenize('Койчу, братан!'), ['койчу', 'братан']);
    assert.equal(jokeHash('Койчу, братан!'), jokeHash('койчу братан'));
    assert.notEqual(jokeHash('койчу братан'), jokeHash('койчу братан 2'));
  });
});

describe('economy', () => {
  it('pays nothing for a zero-score joke and grows with score', () => {
    assert.equal(goldFor(0, 0), 0);
    assert.ok(goldFor(50, 0) > 0);
    assert.ok(goldFor(100, 0) > goldFor(70, 0));
  });

  it('applies the streak multiplier but caps it', () => {
    assert.ok(goldFor(80, 3) > goldFor(80, 0));
    assert.equal(goldFor(80, 10), goldFor(80, 5));
  });

  it('produces stable day keys and a previous day key', () => {
    const now = Date.UTC(2026, 0, 15, 12, 0, 0);
    assert.match(dayKey(now), /^\d{4}-\d{2}-\d{2}$/);
    assert.notEqual(previousDayKey(now), dayKey(now));
  });

  it('pays a larger daily bonus for longer streaks', () => {
    assert.ok(dailyGold(5) > dailyGold(1));
  });
});

describe('cards', () => {
  it('has unique ids and valid prices', () => {
    const ids = new Set(CARDS.map((card) => card.id));
    assert.equal(ids.size, CARDS.length);
    for (const card of CARDS) assert.ok(card.price > 0);
  });

  it('only picks cards from the roster', () => {
    const ids = new Set(CARDS.map((card) => card.id));
    for (let index = 0; index < 200; index += 1) {
      assert.ok(ids.has(pickPackCard().id));
    }
  });

  it('honours a scripted random source', () => {
    assert.equal(pickPackCard(() => 0).rarity, 'legendary');
    assert.equal(pickPackCard(() => 0.999).rarity, 'common');
  });
});

describe('group routing', () => {
  it('ignores chatter that is too short or off-topic', () => {
    assert.equal(looksLikeJokeInGroup('ж'), false);
    assert.equal(looksLikeJokeInGroup('ой бля, пес смешной'), false);
    assert.equal(looksLikeJokeInGroup('он на каждое сообщение отвечает'), false);
  });

  it('accepts meme hooks', () => {
    assert.equal(looksLikeJokeInGroup('койчу, братан, зато баня тёплая'), true);
    assert.equal(looksLikeJokeInGroup('он сказал дада, а я услышал голда'), true);
    assert.equal(looksLikeJokeInGroup('комару опять утащила бананчики'), true);
  });

  it('always answers mentions and replies to the bot', () => {
    assert.equal(shouldHandleInGroup({ text: 'ж', mentioned: true, replyToBot: false }), true);
    assert.equal(shouldHandleInGroup({ text: 'ж', mentioned: false, replyToBot: true }), true);
    assert.equal(shouldHandleInGroup({ text: 'ой бля', mentioned: false, replyToBot: false }), false);
  });
});
