import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ChurchUserModel } from '../church-user/entity/church-user.entity';
import { ChurchesModule } from '../churches/churches.module';
import { ChurchModel } from '../churches/entity/church.entity';
import { MemberModel } from '../members/entity/member.entity';
import { UserModel } from '../user/entity/user.entity';
import { AdminAuthController } from './controller/admin-auth.controller';
import { AdminController } from './controller/admin.controller';
import { AdminLogModel } from './entity/admin-log.entity';
import { AdminAuthService } from './service/admin-auth.service';
import { AdminService } from './service/admin.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      UserModel,
      ChurchModel,
      MemberModel,
      ChurchUserModel,
      AdminLogModel,
    ]),
    ChurchesModule,
  ],
  controllers: [AdminAuthController, AdminController],
  providers: [AdminAuthService, AdminService],
})
export class AdminModule {}
