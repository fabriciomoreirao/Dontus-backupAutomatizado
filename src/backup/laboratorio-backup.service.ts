import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConnectionPool, BigInt as SqlBigInt } from 'mssql';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { DatabaseConfigDto } from './dto';
import { laboratoryExportSql } from './laboratorio.sql';

@Injectable()
export class LaboratorioBackupService {
  async gerar(matrizId: string, config: DatabaseConfigDto, arquivo: string): Promise<void> {
    if (BigInt(matrizId) > 9223372036854775807n) throw new BadRequestException('ID de matriz fora do intervalo.');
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
