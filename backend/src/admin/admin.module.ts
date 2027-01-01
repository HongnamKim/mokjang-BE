import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserModel } from '../user/entity/user.entity';
import { AdminAuthController } from './controller/admin-auth.controller';
import { AdminAuthService } from './service/admin-auth.service';

@Module({
  imports: [TypeOrmModule.forFeature([UserModel])],
  controllers: [AdminAuthController],
  providers: [AdminAuthService],
})
export class AdminModule {}
