import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsString,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

export class CheckoutSelectionDto {
  @ValidateIf(
    (o) => o.productId === undefined || o.selectedCartItemIds !== undefined,
  )
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsString({ each: true })
  @Matches(/^[1-9]\d*$/, { each: true })
  selectedCartItemIds?: string[];

  @ValidateIf((o) => o.productId !== undefined || o.quantity !== undefined)
  @IsString()
  @Matches(/^[1-9]\d*$/)
  productId?: string;

  @ValidateIf((o) => o.productId !== undefined || o.quantity !== undefined)
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  quantity?: number;
}
