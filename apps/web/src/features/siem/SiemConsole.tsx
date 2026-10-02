/**
 * T075 — Console do SIEM (FR-042, FR-043, FR-044).
 *
 * Tabela paginada (50 linhas), filtros por intervalo/host/usuario/IP/fonte/
 * categoria/texto, painel de detalhes do evento selecionado e selecao de
 * evidencias por ID para vincular ao painel de investigacao.
 *
 * GUARDRAIL: este componente consome apenas o DTO publico da rota. Nao existe
 * campo de classificacao de pista nem gabarito — o jogador correlaciona os
 * dados por conta propria, que e exatamente o exercicio.
 */
import { useEffect, useState } from 'react';
import { LOG_SOURCES, type PublicAsset } from '@acme/contracts';
import { SiemTerminalSprite } from '../../design/sprites/SiemTerminalSprite.js';
import { initMotionPreferences, readMotionPreference } from '../../design/motion-preferences.js';

/** Linha de log como entregue por `GET /runs/:runId/logs`. */
export interface SiemLogRow {
  logId: string;
  assetId: string;
  hostname: string;
  timestampUtc: string;
  source: string;
  eventType: string;
  summary: string;
  structured: Record<string, string>;
}

export interface SiemFilters {
  assetId?: string;
  user?: string;
  ip?: string;
  source?: string;
  eventType?: string;
  text?: string;
  fromGameMs?: number;
  toGameMs?: number;
}

export interface SiemConsoleProps {
  assets: PublicAsset[];
  rows: SiemLogRow[];
  total: number;
  /** Pagina atual em base 1, como exibida ao usuario. */
  page: number;
  pageSize: number;
  hasMore: boolean;
  eventTypes: string[];
  filters: SiemFilters;
  /** Ids ja marcados como evidencia no painel de investigacao. */
  selectedEvidenceIds: string[];
  busy?: boolean;
  onFiltersChange(next: SiemFilters): void;
  onApplyFilters(): void;
  onClearFilters(): void;
  onPageChange(nextPage: number): void;
  onToggleEvidence(logId: string): void;
}

/** Horario local legivel; o valor bruto permanece no painel de detalhes. */
function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toISOString().replace('T', ' ').slice(0, 19);
}

export function SiemConsole({
  assets,
  rows,
  total,
  page,
  pageSize,
  hasMore,
  eventTypes,
  filters,
  selectedEvidenceIds,
  busy,
  onFiltersChange,
  onApplyFilters,
  onClearFilters,
  onPageChange,
  onToggleEvidence,
}: SiemConsoleProps): JSX.Element {
  const [detailId, setDetailId] = useState<string | null>(null);
  const detail = rows.find((r) => r.logId === detailId) ?? null;
  const selected = new Set(selectedEvidenceIds);

  const [reducedMotion, setReducedMotion] = useState(() => readMotionPreference().reducedMotion);
  useEffect(
    () => initMotionPreferences((preference) => setReducedMotion(preference.reducedMotion)),
    [],
  );

  const patch = (next: Partial<SiemFilters>): void => {
    onFiltersChange({ ...filters, ...next });
  };

  return (
    <section
      className="acme-crt-frame acme-crt-frame--green"
      aria-label="Console do SIEM"
      data-testid="siem-console"
    >
      <h3 style={{ fontSize: 14, marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
        <SiemTerminalSprite size={28} animated={!reducedMotion} />
        Console do SIEM — <span data-testid="siem-total">{total}</span> eventos
      </h3>

      {/* ---------------------------- Filtros ---------------------------- */}
      <div
        style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, fontSize: 12 }}
      >
        <div>
          <label htmlFor="siem-source">Fonte</label>
          <select
            id="siem-source"
            data-testid="siem-filter-source"
            value={filters.source ?? ''}
            onChange={(e) => patch({ source: e.target.value || undefined })}
            style={{ width: '100%' }}
          >
            <option value="">Todas</option>
            {LOG_SOURCES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="siem-host">Host</label>
          <select
            id="siem-host"
            data-testid="siem-filter-host"
            value={filters.assetId ?? ''}
            onChange={(e) => patch({ assetId: e.target.value || undefined })}
            style={{ width: '100%' }}
          >
            <option value="">Todos</option>
            {assets.map((a) => (
              <option key={a.assetId} value={a.assetId}>
                {a.hostname}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="siem-event-type">Categoria</label>
          <select
            id="siem-event-type"
            data-testid="siem-filter-event-type"
            value={filters.eventType ?? ''}
            onChange={(e) => patch({ eventType: e.target.value || undefined })}
            style={{ width: '100%' }}
          >
            <option value="">Todas</option>
            {eventTypes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="siem-user">Usuario</label>
          <input
            id="siem-user"
            data-testid="siem-filter-user"
            value={filters.user ?? ''}
            onChange={(e) => patch({ user: e.target.value || undefined })}
            style={{ width: '100%' }}
          />
        </div>

        <div>
          <label htmlFor="siem-ip">IP</label>
          <input
            id="siem-ip"
            data-testid="siem-filter-ip"
            value={filters.ip ?? ''}
            onChange={(e) => patch({ ip: e.target.value || undefined })}
            style={{ width: '100%' }}
          />
        </div>

        <div>
          <label htmlFor="siem-text">Texto livre</label>
          <input
            id="siem-text"
            data-testid="siem-filter-text"
            value={filters.text ?? ''}
            onChange={(e) => patch({ text: e.target.value || undefined })}
            maxLength={200}
            style={{ width: '100%' }}
          />
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, margin: '8px 0' }}>
        <button
          type="button"
          onClick={onApplyFilters}
          disabled={busy}
          data-testid="siem-apply-filters"
        >
          Aplicar filtros
        </button>
        <button type="button" onClick={onClearFilters} disabled={busy} data-testid="siem-clear-filters">
          Limpar
        </button>
      </div>

      {/* ----------------------------- Tabela ---------------------------- */}
      <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
        <caption className="acme-visually-hidden">
          Eventos do SIEM, ordenados do mais antigo para o mais recente
        </caption>
        <thead>
          <tr>
            <th scope="col" style={{ textAlign: 'left' }}>
              Horario
            </th>
            <th scope="col" style={{ textAlign: 'left' }}>
              Fonte
            </th>
            <th scope="col" style={{ textAlign: 'left' }}>
              Host
            </th>
            <th scope="col" style={{ textAlign: 'left' }}>
              Tipo
            </th>
            <th scope="col" style={{ textAlign: 'left' }}>
              Resumo
            </th>
            <th scope="col" style={{ textAlign: 'left' }}>
              Evidencia
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={6} style={{ color: 'var(--acme-crt-green)', opacity: 0.65 }}>
                Nenhum evento corresponde aos filtros aplicados.
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              // T101: a linha e focavel e operavel por Enter/Espaco — antes o
              // detalhe do evento so abria com o mouse (FR-059).
              <tr
                key={row.logId}
                data-testid="siem-row"
                tabIndex={0}
                role="button"
                aria-pressed={row.logId === detailId}
                aria-label={`Abrir detalhe do evento ${row.eventType} em ${row.hostname}`}
                onClick={() => setDetailId(row.logId)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return;
                  // A tecla pertence ao controle interno (ex.: marcar evidencia)
                  // quando o foco nao esta na propria linha: nesse caso a linha
                  // nao deve interceptar nem chamar `preventDefault`, que
                  // cancelaria o clique sintetico do botao.
                  if (event.target !== event.currentTarget) return;
                  event.preventDefault();
                  setDetailId(row.logId);
                }}
                style={{
                  cursor: 'pointer',
                  background:
                    row.logId === detailId ? 'var(--acme-selection, rgba(0,0,0,0.06))' : undefined,
                }}
              >
                <td data-testid="siem-cell-time">{formatTime(row.timestampUtc)}</td>
                <td data-testid="siem-cell-source">{row.source}</td>
                <td data-testid="siem-cell-host">{row.hostname}</td>
                <td data-testid="siem-cell-type">{row.eventType}</td>
                <td>{row.summary}</td>
                <td>
                  <button
                    type="button"
                    data-testid="siem-select-evidence"
                    aria-pressed={selected.has(row.logId)}
                    onClick={(e) => {
                      // Nao abrir o detalhe ao marcar evidencia.
                      e.stopPropagation();
                      onToggleEvidence(row.logId);
                    }}
                  >
                    {selected.has(row.logId) ? 'Marcada' : 'Marcar'}
                  </button>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>

      {/* --------------------------- Paginacao --------------------------- */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, fontSize: 12 }}>
        <button
          type="button"
          onClick={() => onPageChange(page - 1)}
          disabled={page <= 1 || busy}
          data-testid="siem-prev-page"
        >
          Anterior
        </button>
        <span>
          Pagina <span data-testid="siem-page">{page}</span> ({pageSize} por pagina)
        </span>
        <button
          type="button"
          onClick={() => onPageChange(page + 1)}
          disabled={!hasMore || busy}
          data-testid="siem-next-page"
        >
          Proxima
        </button>
      </div>

      {/* ------------------------ Painel de detalhes --------------------- */}
      {/* Resultado da consulta anunciado uma vez, nao linha a linha. */}
      <p aria-live="polite" className="acme-visually-hidden" data-testid="siem-live-summary">
        {rows.length === 0
          ? 'Nenhum evento corresponde aos filtros aplicados.'
          : `${rows.length} evento(s) exibido(s) de ${total}, pagina ${page}.`}
      </p>

      {detail && (
        <div style={{ marginTop: 12 }} data-testid="siem-detail" aria-live="polite">
          <h4 style={{ fontSize: 13, marginBottom: 4 }}>Detalhe do evento</h4>
          <p style={{ fontSize: 12, margin: '0 0 6px' }}>{detail.summary}</p>
          <dl style={{ fontSize: 12, margin: 0 }} data-testid="siem-detail-structured">
            <dt style={{ color: 'var(--acme-crt-green)', opacity: 0.65 }}>Horario (UTC)</dt>
            <dd style={{ margin: '0 0 4px' }}>{detail.timestampUtc}</dd>
            {Object.entries(detail.structured).map(([key, value]) => (
              <div key={key}>
                <dt style={{ color: 'var(--acme-crt-green)', opacity: 0.65 }}>{key}</dt>
                <dd style={{ margin: '0 0 4px' }}>{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </section>
  );
}
