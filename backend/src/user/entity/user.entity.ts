import { Column, Entity, Index, OneToMany, OneToOne } from 'typeorm';
import { BaseModel } from '../../common/entity/base.entity';
import { encryptedTransformer } from '../../common/utils/encryption.util';
import { ChurchModel } from '../../churches/entity/church.entity';
import { UserRole } from '../const/user-role.enum';
import { SystemRole } from '../const/system-role.enum';
import { ChurchJoinModel } from '../../church-join/entity/church-join.entity';
import { Exclude, Expose } from 'class-transformer';
import { ChurchUserModel } from '../../church-user/entity/church-user.entity';
import { SubscriptionModel } from '../../subscription/entity/subscription.entity';
import { PaymentMethodModel } from '../../payment-method/entity/payment-method.entity';
import { OrderModel } from '../../order/entity/order.entity';
import { DeviceModel } from '../../notification/entity/device.entity';

export const ME_GROUP = 'me';

@Entity()
export class UserModel extends BaseModel {
  @Index()
  @Column()
  @Expose({ groups: [ME_GROUP] }) // 내 정보 조회에서만 응답에 포함
  provider: string;

  @Column()
  @Exclude()
  providerId: string;

  @Column()
  name: string;

  @Column({ transformer: encryptedTransformer })
  mobilePhone: string;

  @Index()
  @Exclude()
  @Column({
    length: 64,
    select: false,
    comment: '휴대폰 번호 검색용 해시',
  })
  mobilePhoneHash?: string;

  @Column({ default: false })
  mobilePhoneVerified: boolean;

  @Column({ default: false })
  privacyPolicyAgreed: boolean;

  @OneToMany(() => DeviceModel, (deviceModel) => deviceModel.user)
  devices: DeviceModel[];

  @OneToOne(() => ChurchModel)
  ownedChurch: ChurchModel;

  @Column({
    default: UserRole.NONE,
    comment:
      '서비스 내의 role (owner: 교회 소유자, member: 교회 가입자, none: 소속X)',
  })
  role: UserRole;

  // 어드민(/admin) 권한. 교회 안의 역할인 role 과 다르며, API 응답에 나가지 않도록 조회에서 제외
  @Column({ default: SystemRole.USER, select: false })
  systemRole: SystemRole;

  // 무료 체험 여부
  @Column({ default: false })
  hasUsedFreeTrial: boolean;

  // 구독 이력
  @OneToMany(() => SubscriptionModel, (subscription) => subscription.user)
  subscriptions: SubscriptionModel[];

  @OneToMany(() => PaymentMethodModel, (paymentMethod) => paymentMethod.user)
  paymentMethods: PaymentMethodModel[];

  @OneToMany(() => OrderModel, (order) => order.user)
  orders: OrderModel[];

  @OneToMany(() => ChurchUserModel, (churchUser) => churchUser.user)
  churchUser: ChurchUserModel[];

  @OneToMany(() => ChurchJoinModel, (joinRequest) => joinRequest.user)
  joinRequest: ChurchJoinModel;
}
