import { Module } from '@nestjs/common';
import { CarteController } from './carte.controller.js';
import { CarteService } from './carte.service.js';

@Module({
  controllers: [CarteController],
  providers: [CarteService],
})
export class CarteModule {}
