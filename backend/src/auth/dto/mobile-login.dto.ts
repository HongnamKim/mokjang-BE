import { IsEnum, IsNotEmpty, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { SsoEnum } from '../const/enum/sso.enum';

export class MobileLoginDto {
  @ApiProperty({
    description: 'OAuth 제공사',
    enum: SsoEnum,
    required: true,
  })
  @IsEnum(SsoEnum)
  provider: SsoEnum;

  @ApiProperty({
    description:
      '소셜 로그인 SDK 에서 받은 토큰 (google / apple: ID 토큰, kakao / naver: access 토큰)',
    required: true,
  })
  @IsString()
  @IsNotEmpty()
  token: string;
}
