import {
  IsNumber,
  IsString,
  IsNotEmpty,
  IsOptional,
  IsEmail,
  IsBoolean,
  IsInt,
  IsPositive,
  IsArray,
  ArrayNotEmpty,
  ArrayUnique,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

export class DatabaseConfigDto {
  @ApiProperty({ example: '172.21.32.127', description: 'Servidor SQL Server' })
  @IsString()
  @IsNotEmpty()
  server: string;

  @ApiProperty({ example: 's150004', description: 'Nome do banco de dados' })
  @IsString()
  @IsNotEmpty()
  database: string;

  @ApiProperty({ example: 's150004', description: 'Usuário do banco' })
  @IsString()
  @IsNotEmpty()
  user: string;

  @ApiProperty({ example: 's150004', description: 'Senha do banco' })
  @IsString()
  @IsNotEmpty()
  password: string;
}

export class BackupRequestDto {
  @ApiProperty({ example: 21, description: 'ID da clínica' })
  @IsNumber()
  @IsNotEmpty()
  clinicaId: number;

  @ApiProperty({ example: 'dontus-meow', description: 'Nome do bucket S3' })
  @IsString()
  @IsNotEmpty()
  bucketName: string;

  @ApiProperty({ example: 'suporte@dontus.com.br', description: 'Email para receber o link' })
  @IsEmail()
  @IsNotEmpty()
  email: string;

  @ApiProperty({
    example: 'minha-pasta/subpasta',
    description: 'Prefixo/pasta base no S3 (opcional)',
    required: false,
  })
  @IsString()
  @IsOptional()
  s3Prefix?: string;

  @ApiProperty({
    example: false,
    description: 'Importar imagens após o backup (opcional)',
    required: false,
    default: false,
  })
  @IsBoolean()
  @IsOptional()
  importarImagens?: boolean = false;

  @ApiProperty({
    example: false,
    description: 'Baixar os arquivos da aba Imagens para o disco local',
    required: false,
    default: true,
  })
  @IsBoolean()
  @IsOptional()
  baixarImagensLocal?: boolean = true;

  @ApiProperty({ type: DatabaseConfigDto, description: 'Configurações do banco de dados' })
  @IsNotEmpty()
  dbConfig: DatabaseConfigDto;
}

export class LaboratorioClinicaDto {
  @ApiProperty({ example: 210209, description: 'Código do cliente; banco, usuário, senha e pasta = s{codigo}' })
  @IsInt()
  @IsPositive()
  codigo: number;

  @ApiProperty({ example: 'BRAGANÇA', description: 'Nome exibido no e-mail e no arquivo' })
  @IsString()
  @IsNotEmpty()
  nome: string;

  @ApiProperty({ example: 1, required: false, default: 1, description: 'ID da clínica no banco' })
  @IsInt()
  @IsPositive()
  @IsOptional()
  clinicaId?: number = 1;
}

export class LaboratorioLoteRequestDto {
  @ApiProperty({ example: 'dontus-prod', description: 'Nome do bucket S3' })
  @IsString()
  @IsNotEmpty()
  bucketName: string;

  @ApiProperty({ example: 'suporte@dontus.com.br', description: 'Email que recebe todos os links' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: '172.21.32.127', description: 'Servidor SQL Server de todos os clientes' })
  @IsString()
  @IsNotEmpty()
  server: string;

  @ApiProperty({ type: [LaboratorioClinicaDto] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique((item: LaboratorioClinicaDto) => item.codigo, { message: 'Há código repetido na lista.' })
  @ValidateNested({ each: true })
  @Type(() => LaboratorioClinicaDto)
  clinicas: LaboratorioClinicaDto[];
}
