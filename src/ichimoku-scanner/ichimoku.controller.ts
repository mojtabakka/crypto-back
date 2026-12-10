import { Controller, Get, Post, Query } from '@nestjs/common';
import { IchimokuScannerService } from './ichimoku.service';
import type {
  IchimokuKumoTwistScanResult,
  IchimokuNearCloudBottomScanResult,
  IchimokuScanResult,
  IchimokuThickCloudPullbackScanResult,
} from './types/ichimoku.types';

@Controller('ichimoku-scanner')
export class IchimokuScannerController {
  constructor(private readonly scanner: IchimokuScannerService) {}

  @Get('scan')
  async scan(
    @Query('symbols') symbols?: string,
    @Query('limit') limit?: string,
    @Query('interval') interval?: string,
    @Query('exchange') exchange?: string,
    @Query('scanId') scanId?: string,
  ): Promise<IchimokuScanResult> {
    return this.scanner.scan({
      symbols,
      limit: limit ? Number(limit) : undefined,
      interval,
      exchange,
      scanId,
    });
  }

  @Get('near-cloud-bottom')
  async nearCloudBottom(
    @Query('symbols') symbols?: string,
    @Query('limit') limit?: string,
    @Query('interval') interval?: string,
    @Query('exchange') exchange?: string,
    @Query('thresholdPct') thresholdPct?: string,
  ): Promise<IchimokuNearCloudBottomScanResult> {
    return this.scanner.scanNearCloudBottom({
      symbols,
      limit: limit ? Number(limit) : undefined,
      interval,
      exchange,
      thresholdPct: thresholdPct ? Number(thresholdPct) : undefined,
    });
  }

  @Get('thick-cloud-pullback')
  async thickCloudPullback(
    @Query('symbols') symbols?: string,
    @Query('limit') limit?: string,
    @Query('interval') interval?: string,
    @Query('exchange') exchange?: string,
    @Query('minCloudThicknessPct') minCloudThicknessPct?: string,
    @Query('touchTolerancePct') touchTolerancePct?: string,
    @Query('breakoutLookbackBars') breakoutLookbackBars?: string,
    @Query('scanId') scanId?: string,
  ): Promise<IchimokuThickCloudPullbackScanResult> {
    return this.scanner.scanThickCloudPullback({
      symbols,
      limit: limit ? Number(limit) : undefined,
      interval,
      exchange,
      minCloudThicknessPct: minCloudThicknessPct
        ? Number(minCloudThicknessPct)
        : undefined,
      touchTolerancePct: touchTolerancePct
        ? Number(touchTolerancePct)
        : undefined,
      breakoutLookbackBars: breakoutLookbackBars
        ? Number(breakoutLookbackBars)
        : undefined,
      scanId,
    });
  }

  @Post('cancel')
  cancel(@Query('scanId') scanId: string) {
    return this.scanner.cancel(scanId);
  }

  @Get('multi-tf-cloud-bottom')
  async multiTfCloudBottom(
    @Query('symbols') symbols?: string,
    @Query('limit') limit?: string,
    @Query('exchange') exchange?: string,
    @Query('thresholdPct') thresholdPct?: string,
    @Query('scanId') scanId?: string,
  ): Promise<any> {
    return this.scanner.scanMultiTfCloudBottom({
      symbols,
      limit: limit ? Number(limit) : undefined,
      exchange,
      thresholdPct: thresholdPct ? Number(thresholdPct) : undefined,
      scanId,
    });
  }

  @Get('kumo-twist')
  async kumoTwist(
    @Query('symbols') symbols?: string,
    @Query('limit') limit?: string,
    @Query('interval') interval?: string,
    @Query('exchange') exchange?: string,
    @Query('lookbackBars') lookbackBars?: string,
  ): Promise<IchimokuKumoTwistScanResult> {
    return this.scanner.scanKumoTwists({
      symbols,
      limit: limit ? Number(limit) : undefined,
      interval,
      exchange,
      lookbackBars: lookbackBars ? Number(lookbackBars) : undefined,
    });
  }
}
