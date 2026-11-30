import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConnectionPool, BigInt as SqlBigInt } from 'mssql';
import { createReadStream, createWriteStream } from 'node:fs';
import { finished } from 'node:stream/promises';
import * as ExcelJS from 'exceljs';
import { mkdtemp, rm, rmdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { EmailService } from '../infra/email/email.service';
import { S3Service } from '../infra/s3/s3.service';
import { DatabaseConfigDto, BackupRequestDto } from './dto';
import { laboratoryExportSql } from './laboratorio.sql';

@Injectable()
export class LaboratorioBackupService {
  private readonly logger = new Logger(LaboratorioBackupService.name);

  constructor(private readonly s3: S3Service, private readonly emailService: EmailService) {}

  iniciar(dto: BackupRequestDto) {
    if (!Number.isSafeInteger(dto.clinicaId) || dto.clinicaId <= 0) throw new BadRequestException('Informe o ID da clínica.');
    const [bucket, ...pastas] = dto.bucketName.split('/');
    if (!bucket.trim()) throw new BadRequestException('Informe o bucket do backup.');
    const prefixo = dto.s3Prefix || pastas.join('/');
    const protocolo = randomUUID();
    this.logger.log(`🔄 Iniciando backup de laboratório da clínica ${dto.clinicaId} (protocolo ${protocolo})...`);
    void this.entregar(dto, bucket, prefixo, protocolo).catch(async error => {
      this.logger.error(`❌ Erro no backup de laboratório ${protocolo}: ${error.message}`);
      try {
        await this.emailService.sendEmail(dto.email, 'Falha no backup de laboratório', `<p>O backup de laboratório não foi entregue. Informe o protocolo ${protocolo} ao suporte Dontus.</p>`);
      } catch (erroEmail) {
        this.logger.error(`❌ Erro ao enviar o e-mail de falha do backup ${protocolo}: ${erroEmail.message}`);
      }
    });
    return { success: true, protocolo, email: dto.email, message: 'Backup de laboratório iniciado. A entrega será feita por e-mail.' };
  }

  private async entregar(dto: BackupRequestDto, bucket: string, prefixo: string, protocolo: string) {
    const diretorio = await mkdtemp(join(tmpdir(), 'dontus-laboratorio-'));
    const nome = `laboratorio-${dto.clinicaId}.xlsx`;
    const arquivo = join(diretorio, nome);
    try {
      this.logger.log('📝 Gerando Excel de laboratório (STREAMING)...');
      await this.gerar(dto.clinicaId, dto.dbConfig, arquivo);
      this.logger.log('✅ Excel finalizado com sucesso');
      this.logger.log('☁️ Preparando upload para S3 (STREAM)...');
      const chave = [prefixo, 'backup-temp', dto.dbConfig.database, protocolo, nome].filter(Boolean).join('/');
      this.logger.log(`📁 Arquivo no S3: ${bucket}/${chave}`);
      this.logger.log('📤 Enviando Excel via stream...');
      const stream = createReadStream(arquivo);
      try {
        await this.s3.uploadObjectStream(bucket, chave, stream, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      } finally {
        stream.destroy();
      }
      this.logger.log('✅ Excel enviado com sucesso');
      const url = await this.s3.getPresignedUrl(bucket, chave, 604800);
      const anexo = (await stat(arquivo)).size <= 5 * 1024 * 1024 ? { filename: nome, path: arquivo } : undefined;
      const mensagem = `<p>O backup de laboratório da clínica ${dto.clinicaId} está pronto.</p><p>${anexo ? 'O arquivo segue em anexo. ' : ''}<a href="${url.replace(/&/g, '&amp;')}">Baixar o backup de laboratório</a> (link válido por até 7 dias).</p><p>A planilha Excel contém abas com o detalhe, o histórico, os resumos e os cadastros do laboratório.</p><p>Protocolo: ${protocolo}</p>`;
      this.logger.log(`📧 Enviando e-mail ${anexo ? 'com o arquivo em anexo' : 'somente com o link'}...`);
      await this.emailService.sendEmail(dto.email, 'Backup de laboratório Dontus', mensagem, anexo);
      this.logger.log(`✅ Backup de laboratório finalizado e e-mail enviado (protocolo ${protocolo})`);
    } finally {
      await rm(arquivo, { force: true });
      await rmdir(diretorio);
    }
  }

  private async gerar(clinicaId: number, config: DatabaseConfigDto, arquivo: string): Promise<void> {

    const pool = new ConnectionPool({
      ...config,
      options: {
        encrypt: process.env.DB_ENCRYPT === 'true',
        trustServerCertificate: process.env.DB_TRUST_CERT === 'true',
      },
      requestTimeout: 600000,
    });
    try {
      this.logger.log(`🔌 Conectando no banco ${config.database}...`);
      await pool.connect();
      this.logger.log('🔍 Executando as consultas de laboratório...');
      const request = pool.request().input('clinica', SqlBigInt, clinicaId);
      const rows = request.toReadableStream();
      const query = request.query(laboratoryExportSql);
      try {
        await Promise.all([query, this.escreverPlanilha(rows, arquivo)]);
      } catch (error) {
        request.cancel();
        if (error.number === 50001) throw new NotFoundException('Clínica inexistente.');
        throw error;
      }
    } finally {
      await pool.close();
    }
  }

  private async escreverPlanilha(rows: AsyncIterable<Record<string, any>>, arquivo: string) {
    const stream = createWriteStream(arquivo, { flags: 'wx', mode: 0o600 });
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream, useStyles: true });
    let sheet: ExcelJS.Worksheet | undefined;
    let columns: string[] = [];
    let table = '';
    let part = 0;
    let count = 0;

    function abrirAba() {
      sheet?.commit();
      part++;
      const suffix = part === 1 ? '' : '_' + part;
      const aba = workbook.addWorksheet(table.slice(0, 31 - suffix.length) + suffix, { views: [{ state: 'frozen', ySplit: 1 }] });
      aba.columns = columns.map(key => ({ key, width: Math.max(15, key.length + 2) }));
      const header = aba.addRow(columns);
      header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4472C4' } };
      header.alignment = { vertical: 'middle', horizontal: 'center' };
      header.commit();
      aba.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
      count = 1;
      return aba;
    }

    let registros = 0;
    const registrarAba = () => {
      if (!table) return;
      this.logger.log(`📊 ${table}: ${registros} registros`);
      this.logger.log(registros === 0 ? `⚠️ Aba "${table}" vazia, pulando...` : `✅ Aba "${table}" criada com ${registros} registros`);
    };

    const escrever = async () => {
      for await (const row of rows) {
        if (row.tabela !== undefined) {
          registrarAba();
          registros = 0;
          table = row.tabela;
          this.logger.log(`🔍 Processando tabela: ${table}...`);
          columns = row.colunas.split(' ');
          part = 0;
          sheet?.commit();
          sheet = undefined;
          continue;
        }
        if (!table) throw new Error('Registro sem tabela no backup de laboratório.');
        if (!sheet || count === 1048576) sheet = abrirAba();
        const linha = sheet.addRow(columns.map(key => row[key]));
        columns.forEach((key, index) => {
          if (row[key] instanceof Date) linha.getCell(index + 1).numFmt = 'dd/mm/yyyy hh:mm';
        });
        linha.commit();
        count++;
        registros++;
      }
      registrarAba();
      sheet?.commit();
      await workbook.commit();
    };

    try {
      await Promise.all([finished(stream), escrever()]);
    } finally {
      stream.destroy();
    }
  }
}
