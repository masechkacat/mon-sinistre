import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CarteCommune } from '@mon-sinistre/contracts';
import { Public } from 'src/auth/public.decorator.js';
import { CarteService } from './carte.service.js';
import { CarteCommuneResponseDto } from './dto/carte-commune-response.dto.js';

@Public()
@ApiTags('carte')
@Controller('carte')
export class CarteController {
  constructor(private readonly carte: CarteService) {}

  @Get()
  @ApiOperation({
    summary: 'List every commune recognised as catastrophe naturelle lately',
    description:
      'Public endpoint, no parameters: one item per commune a recognising ' +
      'arrêté named in the last 12 months.',
  })
  @ApiOkResponse({ type: CarteCommuneResponseDto, isArray: true })
  communes(): Promise<CarteCommune[]> {
    return this.carte.communes();
  }
}
