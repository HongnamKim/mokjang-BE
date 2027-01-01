import { ApiProperty } from '@nestjs/swagger';
import { Length } from 'class-validator';
import { VERIFICATION_CODE_LENGTH } from '../../mobile-verification/const/verification.constraint';

export class VerifyCodeDto {
  @ApiProperty({
    description: '인증 번호',
    example: '123456',
  })
  @Length(VERIFICATION_CODE_LENGTH, VERIFICATION_CODE_LENGTH)
  code: string;
}
