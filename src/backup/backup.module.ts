import { LaboratorioBackupController } from './laboratorio-backup.controller';
import { LaboratorioBackupService } from './laboratorio-backup.service';
import { Module } from '@nestjs/common';
import { BackupController } from './backup.controller';
import { BackupService } from './backup.service';
import { BackupRepository } from './backup.repository';
import { DatabaseInfraModule } from '../infra/database/sql/sqlModule';
import { S3Module } from '../infra/s3/s3.module';
import { EmailService } from '../infra/email/email.service';

@Module({
  imports: [DatabaseInfraModule, S3Module],
  controllers: [BackupController, LaboratorioBackupController],
  providers: [LaboratorioBackupService, BackupService, BackupRepository, EmailService],
  exports: [BackupService],
})
export class BackupModule {}
