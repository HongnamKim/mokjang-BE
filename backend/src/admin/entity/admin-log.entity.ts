import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseModel } from '../../common/entity/base.entity';
import { ChurchModel } from '../../churches/entity/church.entity';
import { UserModel } from '../../user/entity/user.entity';
import { ADMIN_REASON_MAX_LENGTH } from '../const/admin.const';

// 어드민에서 교회 설정을 바꾼 기록
@Entity()
export class AdminLogModel extends BaseModel {
  @Index()
  @Column()
  churchId: number;

  @ManyToOne(() => ChurchModel, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'churchId' })
  church: ChurchModel;

  @Column({ nullable: true })
  adminUserId: number | null;

  @ManyToOne(() => UserModel, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'adminUserId' })
  adminUser: UserModel | null;

  @Column({ comment: '예: 교인 한도 500명 → 800명' })
  content: string;

  @Column({ length: ADMIN_REASON_MAX_LENGTH })
  reason: string;
}
