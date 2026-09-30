/**
 * T071 — As tres familias de cenario (FR-045, FR-046, FR-047).
 *
 * Cada familia descreve a cadeia DECISIVA de um vetor de entrada: qual canal
 * origina a acao inicial, como o artefato aparece na execucao e que ruido
 * benigno deve existir naquele canal em TODA rodada.
 *
 * GUARDRAIL (FR-047): nada aqui rotula a resposta. Os textos descrevem fatos
 * observaveis ("anexo aberto", "dispositivo removivel montado") — nunca
 * "paciente zero", "vetor correto" ou "arquivo vencedor". O nome tecnico do
 * vetor (`PHISHING`/`USB`/`PIRATED_SOFTWARE`) NUNCA e escrito em um evento: e
 * por isso que os textos abaixo sao redigidos em portugues de operacao.
 *
 * GUARDRAIL (privacidade): este modulo vive em `apps/api/src/scenarios/` e nao e
 * importavel por `apps/web` nem por `packages/contracts`.
 */
import type { AttackVector, LogSource } from '@acme/contracts';

/** Um evento-modelo da cadeia decisiva, antes de receber host/tempo/ids. */
export interface ChainEventTemplate {
  source: LogSource;
  eventType: string;
  /** Resumo legivel; recebe substituicoes de `{user}`, `{host}`, `{ip}`, etc. */
  summary: string;
  /** Campos estruturados adicionais especificos da familia. */
  extra?: Readonly<Record<string, string>>;
}

/** Ruido benigno de um canal: precisa ser plausivel e nao conclusivo. */
export interface BenignTemplate {
  source: LogSource;
  eventType: string;
  summary: string;
}

export interface VectorTemplate {
  /**
   * Fonte do elo de acao inicial. E a assinatura investigavel da familia: por
   * ela o jogador distingue os tres vetores.
   */
  decisiveSource: LogSource;
  /** Nome ficticio do artefato distribuidor observado na execucao. */
  artifactName: string;
  /** Processo pai plausivel para o canal. */
  parentProcess: string;
  /** Acao inicial atribuida ao usuario ficticio do host de origem. */
  initialAction: ChainEventTemplate;
  /** Eventos de apoio do MESMO canal, que reforcam a cadeia sem entrega-la. */
  corroborating: readonly ChainEventTemplate[];
}

/**
 * Familias de cenario. As tres tem a MESMA quantidade de elos decisivos, para
 * que o volume de pistas nao denuncie o vetor (FR-042).
 */
const TEMPLATES = {
  PHISHING: Object.freeze({
    decisiveSource: 'MAIL',
    artifactName: 'nota_fiscal_2731.xlsm',
    parentProcess: 'excel.exe',
    initialAction: <ChainEventTemplate>{
      source: 'MAIL',
      eventType: 'MAIL_ATTACHMENT_OPENED',
      summary:
        'Usuario {user} abriu o anexo {artifact} da mensagem "Cobranca em atraso - NF 2731" em {host}',
      extra: Object.freeze({
        senderDomain: 'cobrancas-acme-financeiro.com',
        attachmentName: '{artifact}',
        spfResult: 'SOFTFAIL',
      }),
    },
    corroborating: Object.freeze(<ChainEventTemplate[]>[
      {
        source: 'MAIL',
        eventType: 'MAIL_DELIVERED',
        summary:
          'Mensagem externa entregue a {user} com anexo {artifact} e remetente de dominio recem-registrado',
        extra: Object.freeze({
          senderDomain: 'cobrancas-acme-financeiro.com',
          dkimResult: 'NONE',
        }),
      },
      {
        source: 'ENDPOINT',
        eventType: 'OFFICE_MACRO_ENABLED',
        summary: 'Macro habilitada manualmente em {artifact} na estacao {host} por {user}',
        extra: Object.freeze({ parentProcess: 'excel.exe' }),
      },
    ]),
  }),

  USB: Object.freeze({
    decisiveSource: 'USB',
    artifactName: 'orcamento_revisado.scr',
    parentProcess: 'explorer.exe',
    initialAction: <ChainEventTemplate>{
      source: 'USB',
      eventType: 'REMOVABLE_MEDIA_FILE_EXECUTED',
      summary:
        'Usuario {user} executou {artifact} a partir do dispositivo removivel montado em {host}',
      extra: Object.freeze({
        deviceSerial: 'RMD-7731-ACME',
        volumeLabel: 'ORCAMENTOS',
        mountPoint: 'E:\\',
      }),
    },
    corroborating: Object.freeze(<ChainEventTemplate[]>[
      {
        source: 'USB',
        eventType: 'REMOVABLE_MEDIA_MOUNTED',
        summary: 'Dispositivo removivel de serie desconhecida montado em {host} na sessao de {user}',
        extra: Object.freeze({ deviceSerial: 'RMD-7731-ACME', firstSeen: 'true' }),
      },
      {
        source: 'ENDPOINT',
        eventType: 'PROCESS_FROM_REMOVABLE_VOLUME',
        summary: 'Processo iniciado a partir de volume removivel E:\\ em {host}',
        extra: Object.freeze({ parentProcess: 'explorer.exe' }),
      },
    ]),
  }),

  PIRATED_SOFTWARE: Object.freeze({
    decisiveSource: 'BROWSER',
    artifactName: 'instalador_pacote_office_ativado.exe',
    parentProcess: 'chrome.exe',
    initialAction: <ChainEventTemplate>{
      source: 'BROWSER',
      eventType: 'UNSIGNED_INSTALLER_DOWNLOADED_AND_RUN',
      summary:
        'Usuario {user} baixou e executou {artifact} de portal de downloads nao corporativo em {host}',
      extra: Object.freeze({
        downloadHost: 'baixar-programas-gratis.example',
        signatureStatus: 'UNSIGNED',
        referrerCategory: 'SOFTWARE_SHARING',
      }),
    },
    corroborating: Object.freeze(<ChainEventTemplate[]>[
      {
        source: 'BROWSER',
        eventType: 'DOWNLOAD_COMPLETED',
        summary: 'Download de {artifact} concluido em {host} a partir de dominio sem reputacao',
        extra: Object.freeze({
          downloadHost: 'baixar-programas-gratis.example',
          signatureStatus: 'UNSIGNED',
        }),
      },
      {
        source: 'ENDPOINT',
        eventType: 'INSTALLER_ELEVATED',
        summary: 'Instalador sem assinatura obteve elevacao de privilegio em {host}',
        extra: Object.freeze({ parentProcess: 'chrome.exe' }),
      },
    ]),
  }),
} satisfies Record<AttackVector, VectorTemplate>;

export const VECTOR_TEMPLATES: Readonly<Record<AttackVector, VectorTemplate>> =
  Object.freeze(TEMPLATES);

/**
 * Ruido benigno OBRIGATORIO nos tres canais de vetor (FR-046).
 *
 * Isto e o que impede a deducao por simples presenca de canal: toda rodada tem
 * e-mail com anexo, pendrive montado e instalacao de software, independente do
 * vetor sorteado.
 */
export const BENIGN_CHANNEL_TEMPLATES: readonly BenignTemplate[] = Object.freeze([
  // Canal de e-mail.
  {
    source: 'MAIL',
    eventType: 'MAIL_DELIVERED',
    summary: 'Mensagem interna entregue a {user} com anexo folha_ponto.xlsx',
  },
  {
    source: 'MAIL',
    eventType: 'MAIL_ATTACHMENT_OPENED',
    summary: 'Usuario {user} abriu o anexo ata_reuniao.docx em {host}',
  },
  {
    source: 'MAIL',
    eventType: 'MAIL_QUARANTINED',
    summary: 'Mensagem promocional retida em quarentena antes da entrega a {user}',
  },
  // Canal de dispositivo removivel.
  {
    source: 'USB',
    eventType: 'REMOVABLE_MEDIA_MOUNTED',
    summary: 'Dispositivo removivel corporativo montado em {host} na sessao de {user}',
  },
  {
    source: 'USB',
    eventType: 'REMOVABLE_MEDIA_FILE_COPIED',
    summary: 'Usuario {user} copiou balancete_trimestral.xlsx para dispositivo removivel em {host}',
  },
  {
    source: 'USB',
    eventType: 'REMOVABLE_MEDIA_EJECTED',
    summary: 'Dispositivo removivel ejetado com seguranca em {host}',
  },
  // Canal de instalacao de software / navegador.
  {
    source: 'BROWSER',
    eventType: 'DOWNLOAD_COMPLETED',
    summary: 'Download de leitor_pdf_corporativo.msi concluido em {host} a partir do portal interno',
  },
  {
    source: 'BROWSER',
    eventType: 'SIGNED_INSTALLER_RUN',
    summary: 'Instalador assinado pela area de TI executado em {host}',
  },
  {
    source: 'BROWSER',
    eventType: 'WEB_CATEGORY_ALLOWED',
    summary: 'Usuario {user} acessou portal de noticias classificado como permitido em {host}',
  },
]);

/** Ruido operacional de fundo, fora dos tres canais de vetor. */
export const BACKGROUND_TEMPLATES: readonly BenignTemplate[] = Object.freeze([
  {
    source: 'ENDPOINT',
    eventType: 'ANTIVIRUS_SIGNATURE_UPDATED',
    summary: 'Assinaturas de antivirus atualizadas em {host}',
  },
  {
    source: 'ENDPOINT',
    eventType: 'USER_LOGON',
    summary: 'Usuario {user} autenticou-se em {host}',
  },
  {
    source: 'ENDPOINT',
    eventType: 'SCHEDULED_TASK_RUN',
    summary: 'Tarefa agendada de inventario executada em {host}',
  },
  {
    source: 'ENDPOINT',
    eventType: 'PRINT_JOB_SUBMITTED',
    summary: 'Usuario {user} enviou documento para a impressora do setor em {host}',
  },
  {
    source: 'NETWORK',
    eventType: 'DNS_QUERY',
    summary: 'Consulta DNS para servico corporativo a partir de {ip}',
  },
  {
    source: 'NETWORK',
    eventType: 'FILE_SHARE_ACCESS',
    summary: 'Acesso de leitura ao compartilhamento do setor a partir de {ip}',
  },
  {
    source: 'NETWORK',
    eventType: 'ERP_SESSION_OPENED',
    summary: 'Sessao do ERP aberta por {user} a partir de {ip}',
  },
  {
    source: 'FIREWALL',
    eventType: 'CONNECTION_ALLOWED',
    summary: 'Conexao de saida permitida de {ip} para servico corporativo',
  },
  {
    source: 'FIREWALL',
    eventType: 'CONNECTION_BLOCKED',
    summary: 'Conexao de saida bloqueada por politica a partir de {ip}',
  },
]);
