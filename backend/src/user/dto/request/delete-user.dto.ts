import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class DeleteUserDto {
  @ApiProperty({
    description:
      '애플 회원만 사용. 탈퇴 직전 애플 인증에서 받은 authorizationCode',
    required: false,
  })
  @IsOptional()
  @IsString()
  appleAuthorizationCode?: string;
}
