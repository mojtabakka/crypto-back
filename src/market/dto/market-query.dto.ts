import { IsIn, IsOptional, IsString, Matches } from 'class-validator';

export class MarketQueryDto {
  @IsString()
  @IsIn([
    '1m',
    '3m',
    '5m',
    '15m',
    '30m',
    '1h',
    '2h',
    '4h',
    '6h',
    '8h',
    '12h',
    '1d',
    '3d',
    '1w',
    '1M',
  ])
  interval: string = '15m';

  @IsOptional()
  @IsString()
  @Matches(/^(\d+(h|d|w|M|y)|all)$/, {
    message: 'range must be like 24h, 30d, 90d, 1y, 10y or all',
  })
  range?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d+$/, { message: 'startTime must be a unix timestamp in ms' })
  startTime?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d+$/, { message: 'endTime must be a unix timestamp in ms' })
  endTime?: string;
}
