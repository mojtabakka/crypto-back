function numberFromEnv(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Central place for environment configuration.
 * Values keep their previous defaults so behaviour does not change.
 */
export const appConfig = {
  port: (() => {
    const parsed = numberFromEnv(process.env.PORT, 3005);
    return parsed > 0 ? parsed : 3005;
  })(),
  database: {
    host: process.env.DB_HOST || 'localhost',
    port: numberFromEnv(process.env.DB_PORT, 3306),
    username: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'crypto_volume',
  },
  redis: {
    url: process.env.REDIS_URL || 'redis://localhost:6379',
  },
  coinglass: {
    apiKey: process.env.COINGLASS_API_KEY,
  },
  telegram: {
    chatId: process.env.TELEGRAM_CHAT_ID || '',
    botToken:
      process.env.TELEGRAM_BOT_TOKEN ||
      '9046153053:AAF5DKIHEr4j6sNX3M2lY1IciyZKbtZeSc8',
    botUsername: process.env.TELEGRAM_BOT_USERNAME || 'mr_binovabot',
    webhookUrl: process.env.TELEGRAM_WEBHOOK_URL,
  },
  news: {
    coinMarketCalApiKey:
      process.env.CMC_API_KEY || 'cmc_live_019f6f114b7983c7860b0909e12c660f',
  },
} as const;
