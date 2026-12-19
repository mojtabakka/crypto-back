import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import { appConfig } from '../config/env';

@Injectable()
export class TelegramService {
  private readonly logger = new Logger(TelegramService.name);
  private readonly botToken = appConfig.telegram.botToken;
  private readonly botUsername = appConfig.telegram.botUsername;
  private readonly apiUrl = `https://api.telegram.org/bot${this.botToken}`;
  private lastError: string | null = null;

  getLastError(): string | null {
    return this.lastError;
  }

  private describeError(error: unknown): string {
    if (axios.isAxiosError(error)) {
      const description = (error.response?.data as { description?: string } | undefined)
        ?.description;
      if (description) return description;
    }
    return error instanceof Error ? error.message : String(error);
  }

  async sendMessage(chatId: string, text: string): Promise<boolean> {
    try {
      await axios.post(`${this.apiUrl}/sendMessage`, {
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      });
      this.lastError = null;
      return true;
    } catch (error) {
      const msg = this.describeError(error);
      this.lastError = msg;
      this.logger.error(`Telegram send failed: ${msg}`);
      return false;
    }
  }

  async sendMessageWithKeyboard(
    chatId: string,
    text: string,
    keyboard: Array<Array<{ text: string; callback_data: string }>>,
  ): Promise<boolean> {
    try {
      await axios.post(`${this.apiUrl}/sendMessage`, {
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: {
          inline_keyboard: keyboard,
        },
      });
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.error(`Telegram send with keyboard failed: ${msg}`);
      return false;
    }
  }

  async answerCallbackQuery(
    callbackQueryId: string,
    text?: string,
  ): Promise<boolean> {
    try {
      await axios.post(`${this.apiUrl}/answerCallbackQuery`, {
        callback_query_id: callbackQueryId,
        text,
      });
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.error(`Telegram answer callback failed: ${msg}`);
      return false;
    }
  }

  async setWebhook(url: string): Promise<boolean> {
    try {
      await axios.post(`${this.apiUrl}/setWebhook`, { url });
      this.logger.log(`Telegram webhook set: ${url}`);
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.error(`Telegram setWebhook failed: ${msg}`);
      return false;
    }
  }

  async deleteWebhook(): Promise<boolean> {
    try {
      await axios.post(`${this.apiUrl}/deleteWebhook`);
      this.logger.log('Telegram webhook deleted');
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.error(`Telegram deleteWebhook failed: ${msg}`);
      return false;
    }
  }

  async getWebhookInfo(): Promise<any> {
    try {
      const response = await axios.get(`${this.apiUrl}/getWebhookInfo`);
      return response.data;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.error(`Telegram getWebhookInfo failed: ${msg}`);
      return null;
    }
  }

  async sendIchimokuSignals(
    chatId: string,
    interval: string,
    exchange: string,
    result: {
      totalScanned: number;
      matches: Array<{
        symbol: string;
        price: number;
        barsAgo: number;
        score: number;
      }>;
    },
  ): Promise<boolean> {
    const { matches, totalScanned } = result;

    if (matches.length === 0) {
      return this.sendMessageWithKeyboard(
        chatId,
        `<b>📊 Ichimoku Combined Scan</b>\n` +
          `<b>Interval:</b> ${interval}\n` +
          `<b>Exchange:</b> ${exchange.toUpperCase()}\n` +
          `<b>Scanned:</b> ${totalScanned} symbols\n` +
          `<b>Signals:</b> No bullish Ichimoku signals found.\n` +
          `<i>${new Date().toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' })}</i>`,
        this.getQuickScanKeyboard(),
      );
    }

    const header =
      `<b>📊 Ichimoku Combined Scan</b>\n` +
      `<b>Interval:</b> ${interval}\n` +
      `<b>Exchange:</b> ${exchange.toUpperCase()}\n` +
      `<b>Scanned:</b> ${totalScanned} symbols\n` +
      `<b>Signals found:</b> ${matches.length}\n\n`;

    const lines = matches.map(
      (s) =>
        `• <b>${s.symbol}</b> — <i>$${s.price.toLocaleString()}</i> ` +
        `(cross ${s.barsAgo} bars ago, score ${s.score})`,
    );

    const footer = `\n\n<i>${new Date().toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' })}</i>`;

    const MAX_MESSAGE_LENGTH = 3800;
    let current = header;
    const messages: string[] = [];

    for (const line of lines) {
      if (
        current.length + line.length + 1 + footer.length >
        MAX_MESSAGE_LENGTH
      ) {
        messages.push(current + footer);
        current = header;
      }
      current += line + '\n';
    }
    messages.push(current + footer);

    let success = true;
    for (let i = 0; i < messages.length; i++) {
      const isLast = i === messages.length - 1;
      const sent = isLast
        ? await this.sendMessageWithKeyboard(
            chatId,
            messages[i],
            this.getQuickScanKeyboard(),
          )
        : await this.sendMessage(chatId, messages[i]);
      if (!sent) success = false;
    }
    return success;
  }

  async sendChikouPullbackSignals(
    chatId: string,
    interval: string,
    exchange: string,
    result: {
      totalScanned: number;
      matches: Array<{
        symbol: string;
        price: number;
        breakoutLevel: number;
        pullbackDistancePct: number;
        barsSinceCross: number;
        chikouValue: number;
        cloudTop: number;
      }>;
    },
  ): Promise<boolean> {
    const { matches, totalScanned } = result;

    if (matches.length === 0) {
      return this.sendMessage(
        chatId,
        `<b>📉 Chikou Pullback Scan</b>\n` +
          `<b>Interval:</b> ${interval}\n` +
          `<b>Exchange:</b> ${exchange.toUpperCase()}\n` +
          `<b>Scanned:</b> ${totalScanned} symbols\n` +
          `<b>Signals:</b> No Chikou pullback signals found.\n` +
          `<i>${new Date().toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' })}</i>`,
      );
    }

    const header =
      `<b>📉 Chikou Pullback Scan</b>\n` +
      `<b>Interval:</b> ${interval}\n` +
      `<b>Exchange:</b> ${exchange.toUpperCase()}\n` +
      `<b>Scanned:</b> ${totalScanned} symbols\n` +
      `<b>Signals found:</b> ${matches.length}\n\n`;

    const lines = matches.map(
      (s) =>
        `• <b>${s.symbol}</b> — <i>$${s.price.toLocaleString()}</i> ` +
        `(breakout $${s.breakoutLevel.toLocaleString()}, pullback ${s.pullbackDistancePct.toFixed(2)}%, ${s.barsSinceCross} bars ago)`,
    );

    const footer = `\n\n<i>${new Date().toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' })}</i>`;

    const MAX_MESSAGE_LENGTH = 3800;
    let current = header;
    const messages: string[] = [];

    for (const line of lines) {
      if (
        current.length + line.length + 1 + footer.length >
        MAX_MESSAGE_LENGTH
      ) {
        messages.push(current + footer);
        current = header;
      }
      current += line + '\n';
    }
    messages.push(current + footer);

    let success = true;
    for (let i = 0; i < messages.length; i++) {
      const sent = await this.sendMessage(chatId, messages[i]);
      if (!sent) success = false;
    }
    return success;
  }

  async sendOiIncreasingSignals(
    chatId: string,
    timeframe: string,
    exchange: string,
    result: {
      totalScanned: number;
      matches: Array<{ symbol: string; price: number; oiChangePct: number }>;
    },
  ): Promise<{ sent: boolean; error?: string }> {
    const { matches, totalScanned } = result;

    if (matches.length === 0) {
      const sent = await this.sendMessage(
        chatId,
        `<b>📈 OI Increasing Scan</b>\n` +
          `<b>Window:</b> ${timeframe}\n` +
          `<b>Exchange:</b> ${exchange.toUpperCase()}\n` +
          `<b>Scanned:</b> ${totalScanned} symbols\n` +
          `<b>Signals:</b> No coins with rising OI found.\n` +
          `<i>${new Date().toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' })}</i>`,
      );
      return sent ? { sent } : { sent, error: this.lastError ?? undefined };
    }

    const header =
      `<b>📈 OI Increasing Scan</b>\n` +
      `<b>Window:</b> ${timeframe}\n` +
      `<b>Exchange:</b> ${exchange.toUpperCase()}\n` +
      `<b>Scanned:</b> ${totalScanned} symbols\n` +
      `<b>Signals found:</b> ${matches.length}\n\n`;

    const lines = matches.map(
      (s) =>
        `• <b>${s.symbol}</b> — <i>$${s.price.toLocaleString()}</i> ` +
        `(OI ${s.oiChangePct >= 0 ? '+' : ''}${s.oiChangePct.toFixed(2)}%)`,
    );

    const footer = `\n\n<i>${new Date().toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' })}</i>`;

    const MAX_MESSAGE_LENGTH = 3800;
    let current = header;
    const messages: string[] = [];

    for (const line of lines) {
      if (
        current.length + line.length + 1 + footer.length >
        MAX_MESSAGE_LENGTH
      ) {
        messages.push(current + footer);
        current = header;
      }
      current += line + '\n';
    }
    messages.push(current + footer);

    let success = true;
    let error: string | undefined;
    for (const message of messages) {
      const sent = await this.sendMessage(chatId, message);
      if (!sent) {
        success = false;
        error = error ?? this.lastError ?? undefined;
      }
    }
    return success ? { sent: true } : { sent: false, error };
  }

  async sendScanError(
    chatId: string,
    interval: string,
    error: string,
  ): Promise<boolean> {
    return this.sendMessage(
      chatId,
      `<b>❌ Ichimoku Scan Error</b>\n` +
        `<b>Interval:</b> ${interval}\n` +
        `<b>Error:</b> ${error}\n` +
        `<i>${new Date().toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' })}</i>`,
    );
  }

  private getQuickScanKeyboard(): Array<
    Array<{ text: string; callback_data: string }>
  > {
    return [
      [
        { text: '🔍 Skān ۴ساعت', callback_data: 'scan_4h_binance' },
        { text: '📅 Skān روزانه', callback_data: 'scan_1d_binance' },
      ],
      [
        { text: '📆 Skān هفتگی', callback_data: 'scan_1w_binance' },
        { text: '🔁 تغییر صرافی', callback_data: 'change_exchange' },
      ],
    ];
  }
}
