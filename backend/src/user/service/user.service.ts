import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { QueryRunner } from 'typeorm';
import { Transactional, TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterTypeOrm } from '@nestjs-cls/transactional-adapter-typeorm';
import {
  IUSER_DOMAIN_SERVICE,
  IUserDomainService,
} from '../user-domain/interface/user-domain.service.interface';
import {
  ICHURCH_JOIN_REQUESTS_DOMAIN_SERVICE,
  IChurchJoinRequestDomainService,
} from '../../church-join/church-join-domain/interface/church-join-requests-domain.service.interface';
import { ChurchJoinRequestStatusEnum } from '../../church-join/const/church-join-request-status.enum';
import { UserModel } from '../entity/user.entity';
import {
  ICHURCH_USER_DOMAIN_SERVICE,
  IChurchUserDomainService,
} from '../../church-user/church-user-domain/service/interface/church-user-domain.service.interface';
import { ChurchUserRole, UserRole } from '../const/user-role.enum';
import { UserException } from '../const/exception/user.exception';
import { AppleRevokeService } from './apple-revoke.service';
import { SsoEnum } from '../../auth/const/enum/sso.enum';
import { DeleteUserDto } from '../dto/request/delete-user.dto';
import { UpdateUserInfoDto } from '../dto/request/update-user-info.dto';
import { PatchUserResponseDto } from '../dto/response/patch-user-response.dto';
import { UpdateUserMobilePhoneDto } from '../dto/request/update-user-mobile-phone.dto';
import {
  IMOBILE_VERIFICATION_DOMAIN_SERVICE,
  IMobileVerificationDomainService,
} from '../../mobile-verification/mobile-verification-domain/interface/mobile-verification-domain.service.interface';
import { VerificationType } from '../../mobile-verification/const/verification-type.enum';
import { MessageService } from '../../common/service/message.service';
import { VerifyUserMobilePhoneDto } from '../dto/request/verify-user-mobile-phone.dto';
import { UpdatePhoneVerificationMessage } from '../../auth/const/verification-message.const';

@Injectable()
export class UserService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterTypeOrm>,

    @Inject(IUSER_DOMAIN_SERVICE)
    private readonly userDomainService: IUserDomainService,
    @Inject(IMOBILE_VERIFICATION_DOMAIN_SERVICE)
    private readonly mobileVerificationDomainService: IMobileVerificationDomainService,
    private readonly messageService: MessageService,

    @Inject(ICHURCH_JOIN_REQUESTS_DOMAIN_SERVICE)
    private readonly churchJoinRequestsDomainService: IChurchJoinRequestDomainService,
    @Inject(ICHURCH_USER_DOMAIN_SERVICE)
    private readonly churchUserDomainService: IChurchUserDomainService,

    private readonly appleRevokeService: AppleRevokeService,
  ) {}

  private readonly logger = new Logger(UserService.name);

  async getUserById(id: number) {
    return this.userDomainService.findUserWithChurchUserById(id);
  }

  async getMyJoinRequest(userId: number, qr?: QueryRunner) {
    const user = await this.userDomainService.findUserWithChurchUserById(
      userId,
      qr,
    );

    return this.churchJoinRequestsDomainService.findMyChurchJoinRequest(
      user,
      qr,
    );
  }

  async updateUserInfo(user: UserModel, dto: UpdateUserInfoDto) {
    await this.userDomainService.updateUserInfo(user, dto);

    const updatedUser = await this.userDomainService.findUserWithChurchUserById(
      user.id,
    );

    return new PatchUserResponseDto(updatedUser);
  }

  @Transactional()
  async updateUserMobilePhone(user: UserModel, dto: UpdateUserMobilePhoneDto) {
    if (user.mobilePhone === dto.mobilePhone) {
      throw new ConflictException('기존과 동일한 휴대전화 번호입니다.');
    }

    const verification =
      await this.mobileVerificationDomainService.createMobileVerification(
        user,
        VerificationType.UPDATE_MOBILE_PHONE,
        dto.mobilePhone,
      );

    // 운영에서는 isTest 여도 인증번호를 응답에 싣지 않고 문자로 보낸다
    if (dto.isTest && process.env.NODE_ENV !== 'production') {
      return verification.verificationCode;
    }

    return this.messageService.sendMessage(
      dto.mobilePhone,
      UpdatePhoneVerificationMessage(verification.verificationCode), //`[에클리] 인증번호: ${verification.verificationCode}`,
    );
  }

  async verifyMobilePhone(
    user: UserModel,
    dto: VerifyUserMobilePhoneDto,
    //qr: QueryRunner,
  ) {
    const result = await this.txHost.withTransaction(async () => {
      try {
        const newMobilePhone =
          await this.mobileVerificationDomainService.verifyMobileVerification(
            user,
            VerificationType.UPDATE_MOBILE_PHONE,
            dto.inputCode,
          );

        await this.userDomainService.updateUserMobilePhone(
          user,
          newMobilePhone,
        );

        const updatedUser =
          await this.userDomainService.findUserWithChurchUserById(user.id);

        return { response: new PatchUserResponseDto(updatedUser) };
      } catch (error) {
        if (error instanceof ConflictException) {
          return { conflict: error };
        }
        throw error;
      }
    });

    if ('conflict' in result) {
      throw result.conflict;
    }

    return result.response;
  }

  async cancelMyJoinRequest(userId: number, qr?: QueryRunner) {
    const user = await this.userDomainService.findUserWithChurchUserById(
      userId,
      qr,
    );

    const joinRequest =
      await this.churchJoinRequestsDomainService.findMyPendingChurchJoinRequest(
        user,
        qr,
      );

    await this.churchJoinRequestsDomainService.updateChurchJoinRequest(
      joinRequest,
      ChurchJoinRequestStatusEnum.CANCELED,
      qr,
    );

    return this.churchJoinRequestsDomainService.findMyChurchJoinRequestById(
      user,
      joinRequest.id,
      qr,
    );
  }

  async getMyPendingJoinRequest(userId: number) {
    const user =
      await this.userDomainService.findUserWithChurchUserById(userId);

    return this.churchJoinRequestsDomainService.findMyPendingChurchJoinRequest(
      user,
    );
  }

  @Transactional()
  async leaveChurch(user: UserModel) {
    const churchUser =
      await this.churchUserDomainService.findChurchUserByUserId(user.id);

    await this.churchUserDomainService.leaveChurch(churchUser);
    await this.userDomainService.updateUserRole(user, { role: UserRole.NONE });

    return {
      success: true,
      timestamp: new Date(),
    };
  }

  @Transactional()
  async deleteUser(user: UserModel, dto: DeleteUserDto) {
    if (user.churchUser[0]?.role === ChurchUserRole.OWNER) {
      throw new ConflictException(UserException.OWNER_CANNOT_WITHDRAW);
    }

    if (user.provider === SsoEnum.apple) {
      if (dto.appleAuthorizationCode) {
        await this.appleRevokeService.revoke(
          dto.appleAuthorizationCode,
          user.providerId,
        );
      } else {
        this.logger.warn(`애플 연결을 끊지 않고 탈퇴 (회원 번호 ${user.id})`);
      }
    }

    await this.mobileVerificationDomainService.deleteMobileVerifications(user);
    await this.userDomainService.deleteUser(user);

    return {
      success: true,
      timestamp: new Date(),
    };
  }
}
