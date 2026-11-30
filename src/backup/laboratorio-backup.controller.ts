import { Body, Controller, Post, Res, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiProduces, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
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
  @ApiOperation({ summary: 'Baixar o laboratório por matriz ou de todas as clínicas do banco com matrizId igual a 0' })
  @ApiProduces('application/gzip')
  async exportar(@Body() dto: LaboratorioBackupDto, @Res() response: Response) {
    const diretorio = await mkdtemp(join(tmpdir(), 'dontus-laboratorio-'));
    const nome = `laboratorio-${dto.matrizId}.json.gz`;
    const arquivo = join(diretorio, nome);
    try {
      await this.backup.gerar(dto.matrizId, dto.dbConfig, arquivo);
      if (response.destroyed) return;
      response.status(200).attachment(nome).type('application/gzip').set('Cache-Control', 'no-store');
      await pipeline(createReadStream(arquivo), response);
    } finally {
      await rm(arquivo, { force: true });
      await rmdir(diretorio);
    }
  }
}
