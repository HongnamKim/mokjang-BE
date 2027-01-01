import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { TempUserModel } from '../entity/temp-user.entity';
import { Transactional } from '@nestjs-cls/transactional';
import { UserModel } from '../../user/entity/user.entity';
import { OauthDto } from '../dto/oauth.dto';
import { AuthType } from '../const/enum/auth-type.enum';
import { TokenService } from './token.service';
import { RequestVerificationCodeDto } from '../dto/request-verification-code.dto';
import { ConfigService } from '@nestjs/config';
import { VerifyCodeDto } from '../dto/verify-code.dto';
import { RegisterUserDto } from '../../user/dto/request/register-user.dto';
import {
  AuthException,
  SignInException,
  VerifyException,
} from '../const/exception/auth.exception';
import { JwtRefreshPayload, JwtTemporalPayload } from '../type/jwt';
import { TestEnvironment } from '../const/enum/test-environment.enum';
import {
  BetaVerificationMessage,
  SignInVerificationMessage,
} from '../const/verification-message.const';
import { CreateUserDto } from '../../user/dto/create-user.dto';
import { UpdateTempUserDto } from '../../user/dto/update-temp-user.dto';
import { ENV_VARIABLE_KEY } from '../../common/const/env.const';
import { MessageService } from '../../common/service/message.service';
import {
  IUSER_DOMAIN_SERVICE,
  IUserDomainService,
} from '../../user/user-domain/interface/user-domain.service.interface';
import {
  ITEMP_USER_DOMAIN_SERVICE,
  ITempUserDomainService,
} from '../temp-user-domain/service/interface/temp-user.service.interface';
import { VERIFICATION_CODE_LENGTH } from '../../mobile-verification/const/verification.constraint';
import { DateUtils } from '../../common/utils/date-utils.util';
import { Cron, CronExpression } from '@nestjs/schedule';
import { TIME_ZONE } from '../../common/const/time-zone.const';
import {
  IDEVICE_DOMAIN_SERVICE,
  IDeviceDomainService,
} from '../../notification/notification-domain/interface/device-domain.service.interface';

@Injectable()
export class AuthService {
  constructor(
    private readonly configService: ConfigService,
    private readonly tokenService: TokenService,
    private readonly messagesService: MessageService,

    @Inject(IUSER_DOMAIN_SERVICE)
    private readonly userDomainService: IUserDomainService,
    @Inject(ITEMP_USER_DOMAIN_SERVICE)
    private readonly tempUserDomainService: ITempUserDomainService,
    @Inject(IDEVICE_DOMAIN_SERVICE)
    private readonly deviceDomainService: IDeviceDomainService,
  ) {}

  private readonly logger = new Logger(AuthService.name);

  @Transactional()
  async loginUser(oauthDto: OauthDto) {
    if (!oauthDto.provider || !oauthDto.providerId) {
      throw new BadRequestException(AuthException.MISSING_OAUTH_DATA);
    }

    const user = await this.userDomainService.findUserModelByOAuth(
      oauthDto.provider,
      oauthDto.providerId,
    );

    return user
      ? this.handleRegisteredUser(user)
      : this.handleNewUser(oauthDto);
  }

  async rotateToken(token: JwtRefreshPayload) {
    try {
      await this.userDomainService.findUserById(token.id);
    } catch (error) {
      // 탈퇴한 사용자는 401 로 응답해야 앱이 세션을 비우고 로그아웃한다
      if (error instanceof NotFoundException) {
        throw new UnauthorizedException(AuthException.USER_NOT_FOUND);
      }
      throw error;
    }

    return this.tokenService.rotateToken(token);
  }

  async logoutUser(userId: number, deviceId?: string) {
    const user = await this.userDomainService.findUserById(userId);

    if (deviceId) {
      await this.deviceDomainService.deleteDeviceToken(user, deviceId);
    }
  }

  private handleRegisteredUser(user: UserModel) {
    const accessToken = this.tokenService.signToken(user.id, AuthType.ACCESS);
    const refreshToken = this.tokenService.signToken(user.id, AuthType.REFRESH);

    return {
      accessToken,
      refreshToken,
    };
  }

  private async handleNewUser(oauthDto: OauthDto) {
    let tempUser = await this.tempUserDomainService.findTempUserModelByOAuth(
      oauthDto.provider,
      oauthDto.providerId,
    );

    if (!tempUser) {
      tempUser = await this.tempUserDomainService.createTempUser(
        oauthDto.provider,
        oauthDto.providerId,
      );
    }

    const token = this.tokenService.signToken(tempUser.id, AuthType.TEMP);

    return {
      temporal: token,
    };
  }

  @Transactional()
  async requestVerificationCode(
    temporalToken: JwtTemporalPayload,
    dto: RequestVerificationCodeDto,
  ) {
    const tempUser = await this.tempUserDomainService.getTempUserById(
      temporalToken.id,
    );

    // 하루 요청 횟수 제한 검증
    const requestLimits = this.configService.getOrThrow<number>(
      ENV_VARIABLE_KEY.DAILY_VERIFY_REQUEST_LIMITS,
    );

    // 마지막 요청 날짜가 지난 경우, 요청 횟수 초기화
    if (DateUtils.isNewDay(new Date(), tempUser.requestedAt)) {
      tempUser.requestAttempts = 0;
      await this.tempUserDomainService.initRequestAttempt(tempUser);
    }

    // 요청 횟수가 초과된 경우
    if (tempUser.requestAttempts >= requestLimits) {
      // 마지막 인증 요청 날짜가 지나지 않은 경우 요청 횟수 초과
      if (!DateUtils.isNewDay(new Date(), tempUser.requestedAt)) {
        throw new BadRequestException(
          VerifyException.DAILY_LIMIT_EXCEEDED(requestLimits),
        );
      }
    }

    const code = Math.floor(Math.random() * 10 ** VERIFICATION_CODE_LENGTH)
      .toString()
      .padStart(VERIFICATION_CODE_LENGTH, '0');

    const updateTempUserDto: UpdateTempUserDto = {
      verificationCode: code,
      name: dto.name,
      mobilePhone: dto.mobilePhone,
      codeExpiresAt: this.getCodeExpiresAt(),
      isVerified: false,
      verificationAttempts: 0,
      requestAttempts: tempUser.requestAttempts + 1,
      requestedAt: new Date(),
    };

    await this.tempUserDomainService.updateTempUser(
      tempUser,
      updateTempUserDto,
    );

    const message =
      dto.isTest === TestEnvironment.BetaTest
        ? BetaVerificationMessage(code, dto.name, dto.mobilePhone)
        : SignInVerificationMessage(code);

    // 운영에서는 internalTest(생략 포함)여도 인증번호를 응답에 싣지 않고 문자로 보낸다
    if (
      dto.isTest === TestEnvironment.Production ||
      (dto.isTest === TestEnvironment.InternalTest &&
        process.env.NODE_ENV === 'production')
    ) {
      return this.messagesService.sendMessage(dto.mobilePhone, message);
    } else if (dto.isTest === TestEnvironment.BetaTest) {
      return Promise.all([
        // 관리자에게 전송
        this.messagesService.sendMessage(
          this.configService.getOrThrow(ENV_VARIABLE_KEY.BETA_TEST_TO_NUMBER),
          message,
        ),
        // 사용자에게 전송
        this.messagesService.sendMessage(
          dto.mobilePhone,
          SignInVerificationMessage(code),
        ),
      ]);
    } else {
      return message;
    }
  }

  private getCodeExpiresAt() {
    const expiresMinutes = this.configService.getOrThrow<number>(
      ENV_VARIABLE_KEY.VERIFY_EXPIRES_MINUTES,
    );

    const now = new Date();

    return new Date(now.getTime() + expiresMinutes * 60 * 1000);
  }

  async verifyCode(temporalToken: JwtTemporalPayload, dto: VerifyCodeDto) {
    const tempUser = await this.tempUserDomainService.getTempUserById(
      temporalToken.id,
    );

    // 검증 전처리
    this.validateVerificationAttempts(tempUser);

    if (tempUser.verificationCode !== dto.code) {
      await this.tempUserDomainService.incrementVerificationAttempts(tempUser);
      throw new BadRequestException(VerifyException.CODE_NOT_MATCH);
    }

    // 인증 성공 로직
    await this.tempUserDomainService.markAsVerified(tempUser);

    return {
      timestamp: new Date(),
      verified: true,
    };
  }

  private validateVerificationAttempts(tempUser: TempUserModel) {
    const verificationLimits = this.configService.getOrThrow<number>(
      ENV_VARIABLE_KEY.VERIFY_LIMITS,
    );

    if (tempUser.isVerified) {
      throw new BadRequestException(VerifyException.ALREADY_VERIFIED);
    }

    if (tempUser.verificationAttempts >= verificationLimits) {
      throw new BadRequestException(VerifyException.EXCEED_VERIFY_LIMITS);
    }

    if (tempUser.codeExpiresAt < new Date()) {
      throw new BadRequestException(VerifyException.CODE_EXPIRED);
    }
  }

  @Transactional()
  async signIn(temporalToken: JwtTemporalPayload, dto: RegisterUserDto) {
    const tempUser = await this.tempUserDomainService.getTempUserById(
      temporalToken.id,
    );

    if (!tempUser.isVerified) {
      throw new BadRequestException(
        SignInException.PHONE_VERIFICATION_REQUIRED,
      );
    }

    if (!dto.privacyPolicyAgreed) {
      throw new BadRequestException(SignInException.PRIVACY_POLICY_REQUIRED);
    }

    const createUserDto: CreateUserDto = {
      provider: tempUser.provider,
      providerId: tempUser.providerId,
      name: tempUser.name,
      mobilePhone: tempUser.mobilePhone,
      mobilePhoneVerified: tempUser.isVerified,
      privacyPolicyAgreed: dto.privacyPolicyAgreed,
    };

    const newUser = await this.userDomainService.createUser(createUserDto);

    await this.tempUserDomainService.deleteTempUser(tempUser);

    return this.handleRegisteredUser(newUser);
  }

  @Cron(CronExpression.EVERY_DAY_AT_4AM, { timeZone: TIME_ZONE.SEOUL })
  async cleanUpTempUsers() {
    const result = await this.tempUserDomainService.cleanUp();

    this.logger.log(`${result.affected}개의 TempUser 삭제`);

    return;
  }
}
