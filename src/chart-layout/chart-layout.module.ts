import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ChartLayoutEntity } from './entities/chart-layout.entity';
import { ChartLayoutService } from './chart-layout.service';
import { ChartLayoutController } from './chart-layout.controller';

@Module({
  imports: [TypeOrmModule.forFeature([ChartLayoutEntity])],
  controllers: [ChartLayoutController],
  providers: [ChartLayoutService],
  exports: [ChartLayoutService],
})
export class ChartLayoutModule {}
