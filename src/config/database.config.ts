import type { TypeOrmModuleOptions } from '@nestjs/typeorm';

import { appConfig } from './env';
import { NewListingEntity } from '../new-listings/entities/new-listing.entity';
import { FuturesSymbolEntity } from '../futures-symbols/entities/futures-symbol.entity';
import { WatchlistEntity } from '../watchlist/entities/watchlist.entity';
import { KlineEntity } from '../kline/entities/kline.entity';
import { VolumeProfileEntity } from '../volume-profile/entities/volume-profile.entity';
import { OpenInterestSnapshotEntity } from '../open-interest-history/entities/open-interest-snapshot.entity';
import { PumpAlertEntity } from '../pump-detector/entities/pump-alert.entity';
import { DumpAlertEntity } from '../dump-detector/entities/dump-alert.entity';
import { PreMoveSignalEntity } from '../pre-move-detector/entities/pre-move-signal.entity';
import { SafeSellSignalEntity } from '../safe-sell/entities/safe-sell-signal.entity';
import { ChartLayoutEntity } from '../chart-layout/entities/chart-layout.entity';

export const databaseConfig: TypeOrmModuleOptions = {
  type: 'mysql',
  host: appConfig.database.host,
  port: appConfig.database.port,
  username: appConfig.database.username,
  password: appConfig.database.password,
  database: appConfig.database.database,
  entities: [
    FuturesSymbolEntity,
    WatchlistEntity,
    KlineEntity,
    VolumeProfileEntity,
    NewListingEntity,
    OpenInterestSnapshotEntity,
    PumpAlertEntity,
    DumpAlertEntity,
    PreMoveSignalEntity,
    SafeSellSignalEntity,
    ChartLayoutEntity,
  ],
  synchronize: true,
};
