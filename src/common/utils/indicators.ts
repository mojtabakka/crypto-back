/** Simple moving average over the last `period` prices. */
export function calculateSMA(prices: number[], period: number): number | null {
  if (prices.length < period) return null;
  const slice = prices.slice(-period);
  return slice.reduce((sum, price) => sum + price, 0) / period;
}

/** Exponential moving average over all prices. */
export function calculateEMA(prices: number[], period: number): number | null {
  if (prices.length < period) return null;
  const multiplier = 2 / (period + 1);
  let ema =
    prices.slice(0, period).reduce((sum, price) => sum + price, 0) / period;
  for (let i = period; i < prices.length; i++) {
    ema = (prices[i] - ema) * multiplier + ema;
  }
  return ema;
}

/** Exponential moving average series aligned with the input prices. */
export function calculateEMASeries(
  prices: number[],
  period: number,
): (number | null)[] {
  if (prices.length < period) return prices.map(() => null);
  const multiplier = 2 / (period + 1);
  const series: (number | null)[] = [];
  let ema =
    prices.slice(0, period).reduce((sum, price) => sum + price, 0) / period;
  for (let i = 0; i < period - 1; i++) series.push(null);
  series.push(ema);
  for (let i = period; i < prices.length; i++) {
    ema = (prices[i] - ema) * multiplier + ema;
    series.push(ema);
  }
  return series;
}
