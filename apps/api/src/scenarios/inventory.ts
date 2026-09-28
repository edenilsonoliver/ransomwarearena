/**
 * Inventario fixo dos 13 ativos (secao 5 do documento fonte / FR-016).
 *
 * Estes dados NAO sao segredo: hostname, IP simulado e usuario ficticio sao
 * exibidos ao jogador ao inspecionar um ativo (FR-018). O que e segredo e qual
 * deles foi sorteado como paciente zero.
 */
import type { AssetRole } from '@acme/contracts';

export interface InventoryEntry {
  inventoryCode: string;
  sector: string;
  hostname: string;
  ip: string;
  fictionalUser: string;
  role: AssetRole;
}

export const OFFICE_INVENTORY: readonly InventoryEntry[] = Object.freeze([
  { inventoryCode: 'FIN-01', sector: 'Financeiro', hostname: 'ACME-FIN-01', ip: '10.10.10.11', fictionalUser: 'ana.lima', role: 'BUSINESS_PC' },
  { inventoryCode: 'FIN-02', sector: 'Financeiro', hostname: 'ACME-FIN-02', ip: '10.10.10.12', fictionalUser: 'bruno.costa', role: 'BUSINESS_PC' },
  { inventoryCode: 'FIN-03', sector: 'Financeiro', hostname: 'ACME-FIN-03', ip: '10.10.10.13', fictionalUser: 'carla.souza', role: 'BUSINESS_PC' },
  { inventoryCode: 'CTB-01', sector: 'Contabilidade', hostname: 'ACME-CTB-01', ip: '10.10.20.11', fictionalUser: 'diego.alves', role: 'BUSINESS_PC' },
  { inventoryCode: 'CTB-02', sector: 'Contabilidade', hostname: 'ACME-CTB-02', ip: '10.10.20.12', fictionalUser: 'elisa.rocha', role: 'BUSINESS_PC' },
  { inventoryCode: 'RH-01', sector: 'Recursos Humanos', hostname: 'ACME-RH-01', ip: '10.10.30.11', fictionalUser: 'fabio.melo', role: 'BUSINESS_PC' },
  { inventoryCode: 'RH-02', sector: 'Recursos Humanos', hostname: 'ACME-RH-02', ip: '10.10.30.12', fictionalUser: 'gabriela.luz', role: 'BUSINESS_PC' },
  { inventoryCode: 'RH-03', sector: 'Recursos Humanos', hostname: 'ACME-RH-03', ip: '10.10.30.13', fictionalUser: 'henrique.dias', role: 'BUSINESS_PC' },
  { inventoryCode: 'RH-04', sector: 'Recursos Humanos', hostname: 'ACME-RH-04', ip: '10.10.30.14', fictionalUser: 'isabela.reis', role: 'BUSINESS_PC' },
  { inventoryCode: 'SEC-01', sector: 'Secretaria', hostname: 'ACME-SEC-01', ip: '10.10.40.11', fictionalUser: 'joana.nunes', role: 'BUSINESS_PC' },
  { inventoryCode: 'TI-SEC', sector: 'TI', hostname: 'ACME-TI-SEC', ip: '10.10.90.10', fictionalUser: 'operador.seguranca', role: 'SECURITY_CONSOLE' },
  { inventoryCode: 'TI-SIEM', sector: 'TI', hostname: 'ACME-TI-SIEM', ip: '10.10.90.20', fictionalUser: 'analista.siem', role: 'SIEM_CONSOLE' },
  { inventoryCode: 'ERP-01', sector: 'Servidores', hostname: 'ACME-ERP-01', ip: '10.10.80.10', fictionalUser: 'svc.erp', role: 'ERP' },
]);

/** Os 10 PCs de negocio — universo de sorteio do paciente zero (FR-019). */
export const BUSINESS_PC_CODES: readonly string[] = Object.freeze(
  OFFICE_INVENTORY.filter((e) => e.role === 'BUSINESS_PC').map((e) => e.inventoryCode),
);

/** Arquivos ficticios pre-existentes por setor, para o explorador (FR-037). */
export function seedFilesFor(entry: InventoryEntry): string[] {
  switch (entry.role) {
    case 'ERP':
      return ['erp_backup_log.txt', 'balancete.csv'];
    case 'SECURITY_CONSOLE':
    case 'SIEM_CONSOLE':
      return ['politica_seguranca.pdf'];
    default:
      return ['relatorio_mensal.xlsx', 'contatos.csv', 'anotacoes.txt'];
  }
}
