import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseModel } from '../../common/entity/base.entity';
import { encryptedTransformer } from '../../common/utils/encryption.util';
import { VisitationMetaModel } from './visitation-meta.entity';

@Entity()
export class VisitationDetailModel extends BaseModel {
  @Index()
  @Column()
  visitationMetaId: number;

  @ManyToOne(
    () => VisitationMetaModel,
    (visitingMeta) => visitingMeta.visitationDetails,
    { onDelete: 'CASCADE' },
  )
  @JoinColumn({ name: 'visitationMetaId' })
  visitationMeta: VisitationMetaModel;

  @Column({ default: '', transformer: encryptedTransformer })
  visitationContent: string;

  @Column({ default: '', transformer: encryptedTransformer })
  visitationPray: string;

  /*@Index()
  @Column()
  memberId: number;

  @ManyToOne(() => MemberModel, (member) => member.visitationDetails)
  @JoinColumn({ name: 'memberId' })
  member: MemberModel;*/
}
