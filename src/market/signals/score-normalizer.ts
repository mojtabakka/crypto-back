export class ScoreNormalizer {
  // ==========================================
  // Positive / Negative Limits
  // ==========================================

  /*
   * Real score bounds (priceOi 60 + volume 10 + funding 10 + OI value 15)
   * are +95 and -95, so both sides use the same limit.
   */

  private readonly POSITIVE_MAX = 95;

  private readonly NEGATIVE_MAX = 95;

  // ==========================================
  // Normalize
  // ==========================================

  normalize(score: number): number {
    // ------------------------------------------
    // Positive
    // ------------------------------------------

    if (score > 0) {
      const normalized = (score / this.POSITIVE_MAX) * 100;

      return Number(Math.min(normalized, 100).toFixed(2));
    }

    // ------------------------------------------
    // Negative
    // ------------------------------------------

    if (score < 0) {
      const normalized = (score / this.NEGATIVE_MAX) * 100;

      return Number(Math.max(normalized, -100).toFixed(2));
    }

    // ------------------------------------------
    // Neutral
    // ------------------------------------------

    return 0;
  }
}
