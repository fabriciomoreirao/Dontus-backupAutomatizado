import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConnectionPool, BigInt as SqlBigInt } from 'mssql';
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { mkdtemp, rm, rmdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { EmailService } from '../infra/email/email.service';
import { S3Service } from '../infra/s3/s3.service';
import { DatabaseConfigDto, LaboratorioBackupDto } from './dto';
import { laboratoryExportSql } from './laboratorio.sql';

@Injectable()
export class LaboratorioBackupService {
  private readonly logger = new Logger(LaboratorioBackupService.name);

  constructor(private readonly s3: S3Service, private readonly emailService: EmailService) {}

  iniciar(dto: LaboratorioBackupDto) {
    if (BigInt(dto.matrizId) > 9223372036854775807n) throw new BadRequestException('ID de matriz fora do intervalo.');
    const [bucket, ...pastas] = dto.bucketName.split('/');
    if (!bucket.trim()) throw new BadRequestException('Informe o bucket do backup.');
    const prefixo = dto.s3Prefix || pastas.join('/');
    const protocolo = randomUUID();
    void this.entregar(dto, bucket, prefixo, protocolo).catch(async error => {
      this.logger.error(`Falha na entrega do backup de laboratório ${protocolo}: ${error.message}`);
      try {
        await this.emailService.sendEmail(dto.email, 'Falha no backup de laboratório', `<p>O backup de laboratório não foi entregue. Informe o protocolo ${protocolo} ao suporte Dontus.</p>`);
      } catch (erroEmail) {
        this.logger.error(`Falha ao comunicar o erro do backup ${protocolo}: ${erroEmail.message}`);
      }
    });
    return { success: true, protocolo, email: dto.email, message: 'Backup de laboratório iniciado. A entrega será feita por e-mail.' };
  }

  private async entregar(dto: LaboratorioBackupDto, bucket: string, prefixo: string, protocolo: string) {
    const diretorio = await mkdtemp(join(tmpdir(), 'dontus-laboratorio-'));
    const nome = `laboratorio-${dto.matrizId}.json.gz`;
    const arquivo = join(diretorio, nome);
    try {
      await this.gerar(dto.matrizId, dto.dbConfig, arquivo);
      const chave = [prefixo, 'backup-temp', dto.dbConfig.database, protocolo, nome].filter(Boolean).join('/');
      const stream = createReadStream(arquivo);
      try {
        await this.s3.uploadObjectStream(bucket, chave, stream, 'application/gzip');
      } finally {
        stream.destroy();
      }
      const url = await this.s3.getPresignedUrl(bucket, chave, 604800);
      const anexo = (await stat(arquivo)).size <= 5 * 1024 * 1024 ? { filename: nome, path: arquivo } : undefined;
      const escopo = dto.matrizId === '0' ? 'todas as clínicas do banco' : `as unidades da matriz ${dto.matrizId}`;
      const mensagem = `<p>O backup de laboratório de ${escopo} está pronto.</p><p>${anexo ? 'O arquivo segue em anexo. ' : ''}<a href="${url.replace(/&/g, '&amp;')}">Baixar o backup de laboratório</a> (link válido por até 7 dias).</p><p>Descompacte o arquivo para importar o JSON. Cada tabela conserva os IDs originais e os campos que ligam seus registros.</p><p>Protocolo: ${protocolo}</p>`;
      await this.emailService.sendEmail(dto.email, 'Backup de laboratório Dontus', mensagem, anexo);
    } finally {
      await rm(arquivo, { force: true });
      await rmdir(diretorio);
    }
  }

  private async gerar(matrizId: string, config: DatabaseConfigDto, arquivo: string): Promise<void> {

    const pool = new ConnectionPool({
      ...config,
      options: {
        encrypt: process.env.DB_ENCRYPT === 'true',
        trustServerCertificate: process.env.DB_TRUST_CERT === 'true',
      },
      requestTimeout: 600000,
    });
    try {
      await pool.connect();
      const request = pool.request().input('matriz', SqlBigInt, matrizId);
      const rows = request.toReadableStream();
      const query = request.query(laboratoryExportSql);
      try {
        await Promise.all([query, pipeline(this.json(rows, matrizId), createGzip(), createWriteStream(arquivo, { flags: 'wx', mode: 0o600 }))]);
      } catch (error) {
        request.cancel();
        if (error.number === 50001) throw new NotFoundException('Matriz inexistente.');
        throw error;
      }
    } finally {
      await pool.close();
    }
  }

  private async *json(rows: AsyncIterable<{ tabela?: string; registro?: string }>, matrizId: string) {
    yield `{"versao":1,"matrizId":${JSON.stringify(matrizId)},"tabelas":{`;
    let tabelaAberta = false;
    let primeiraLinha = true;
    for await (const row of rows) {
      if (row.tabela !== undefined) {
        yield (tabelaAberta ? '],' : '') + JSON.stringify(row.tabela) + ':[';
        tabelaAberta = true;
        primeiraLinha = true;
      } else if (row.registro !== undefined) {
        yield (primeiraLinha ? '' : ',') + row.registro;
        primeiraLinha = false;
      }
    }
    yield (tabelaAberta ? ']' : '') + '}}';
  }
}
