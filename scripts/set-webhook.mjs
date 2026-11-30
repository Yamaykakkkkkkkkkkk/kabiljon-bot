// Registers the Telegram webhook and bot metadata.
// Usage: BOT_TOKEN=... WEBHOOK_SECRET=... node scripts/set-webhook.mjs https://example.vercel.app/api/webhook

const token = process.env.BOT_TOKEN;
const secret = process.env.WEBHOOK_SECRET;
const url = process.argv[2];

if (!token || !secret || !url) {
  console.error('usage: BOT_TOKEN=... WEBHOOK_SECRET=... node scripts/set-webhook.mjs <webhook url>');
  process.exit(1);
}

async function call(method, payload) {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await response.json();
  console.log(method, data.ok ? 'ok' : JSON.stringify(data));
  return data;
}

await call('setWebhook', {
  url,
  secret_token: secret,
  allowed_updates: ['message', 'callback_query'],
  drop_pending_updates: true,
});

await call('setMyCommands', {
  commands: [
    { command: 'start', description: 'интро и 150 голды' },
    { command: 'shop', description: 'магазин карточек' },
    { command: 'pack', description: 'случайная карточка за 350' },
    { command: 'cards', description: 'моя коллекция' },
    { command: 'top', description: 'топ по голде' },
    { command: 'daily', description: 'ежедневный бонус' },
    { command: 'lore', description: 'откуда мемы' },
    { command: 'rules', description: 'правила' },
    { command: 'help', description: 'как играть' },
  ],
});

await call('setMyShortDescription', {
  short_description: 'Оцениваю шутки, плачу голдой. Слабо — койчу, братан. Сильно — дада, братан.',
});

await call('getWebhookInfo', {});
