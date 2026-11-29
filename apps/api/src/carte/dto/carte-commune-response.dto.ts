import { ApiProperty } from '@nestjs/swagger';
import { RisqueCatnat, type CarteCommune } from '@mon-sinistre/contracts';

/** Swagger-only mirror of {@link CarteCommune}. */
export class CarteCommuneResponseDto implements CarteCommune {
  @ApiProperty({ example: '30189' })
  codeInsee: string;

  @ApiProperty({ enum: RisqueCatnat, isArray: true })
  risques: RisqueCatnat[];

  @ApiProperty({ enum: RisqueCatnat, isArray: true })
  risquesEnCours: RisqueCatnat[];

  @ApiProperty()
  enCours: boolean;
}
