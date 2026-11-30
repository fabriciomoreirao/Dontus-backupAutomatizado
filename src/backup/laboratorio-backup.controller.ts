import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiAcceptedResponse, ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../common/guards/auth.guard';
import { LaboratorioBackupDto } from './dto';
import { LaboratorioBackupService } from './laboratorio-backup.service';

@ApiSecurity('s3-api-key')
@UseGuards(AuthGuard)
@ApiTags('backup')
@Controller('backup')
export class LaboratorioBackupController {
  constructor(private readonly backup: LaboratorioBackupService) {}

  @Post('laboratorio')
  @HttpCode(202)
  @ApiOperation({ summary: 'Enviar por e-mail o backup de laboratório com os IDs originais' })
  @ApiAcceptedResponse({ description: 'Solicitação recebida para processamento e entrega por e-mail.' })
  exportar(@Body() dto: LaboratorioBackupDto) {
    return this.backup.iniciar(dto);
  }
}
