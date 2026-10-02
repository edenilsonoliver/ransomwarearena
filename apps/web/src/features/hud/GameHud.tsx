/**
 * HUD persistente (T064) — sincronizado por CLOCK_SYNC/SCORE_CHANGED/PRESENCE_CHANGED.
 *
 * A contagem regressiva e animada LOCALMENTE entre sincronizacoes, mas o tempo
 * autoritativo vem sempre do servidor (FR-063): o cliente nunca decide resultado.
 */
import { useEffect, useState } from 'react';
import type { RunSnapshot } from '@acme/contracts';
import type { ConnectionState } from '../../services/realtime-client.js';

export interface GameHudProps {
  snapshot: RunSnapshot;
  connection: ConnectionState;
  /** Tempo de jogo do ultimo CLOCK_SYNC recebido. */
  syncedGameTimeMs: number;
  paused: boolean;
}

function formatClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function GameHud({
  snapshot,
  connection,
  syncedGameTimeMs,
  paused,
}: GameHudProps): JSX.Element {
  // Interpolacao local do relogio entre CLOCK_SYNC — apenas visual.
  const [localGameTimeMs, setLocalGameTimeMs] = useState(syncedGameTimeMs);

  useEffect(() => {
    setLocalGameTimeMs(syncedGameTimeMs);
  }, [syncedGameTimeMs]);

  useEffect(() => {
    if (paused || snapshot.status !== 'ACTIVE') return;
    const timer = setInterval(() => setLocalGameTimeMs((t) => t + 1000), 1000);
    return () => clearInterval(timer);
  }, [paused, snapshot.status]);

  const remaining = snapshot.roundDurationMs - localGameTimeMs;
  const alerts = snapshot.assets.filter((a) => a.condition === 'ALERT');

  return (
    <header
      className="acme-crt-frame acme-crt-frame--green"
      aria-label="Painel da rodada"
      style={{
        display: 'flex',
        gap: 'var(--acme-gap)',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
      }}
    >
      <div>
        <strong data-testid="hud-team">{snapshot.teamName}</strong>
        <br />
        <span style={{ fontSize: 12, color: 'var(--acme-furniture)' }}>
          {snapshot.connectedTeammates.length} colega(s) conectado(s)
        </span>
      </div>

      <div>
        <span style={{ fontSize: 12, color: 'var(--acme-furniture)' }}>Tempo restante</span>
        <br />
        <strong
          data-testid="hud-clock"
          className="acme-text-glow-green"
          style={{ fontFamily: 'var(--acme-font-pixel)', fontSize: 22 }}
        >
          {formatClock(remaining)}
        </strong>
        {paused && <span style={{ fontSize: 12, color: 'var(--acme-alert)' }}> (pausado)</span>}
      </div>

      <div>
        <span style={{ fontSize: 12, color: 'var(--acme-furniture)' }}>Pontos</span>
        <br />
        <strong
          data-testid="hud-score"
          className="acme-text-glow-green"
          style={{ fontFamily: 'var(--acme-font-pixel)', fontSize: 18 }}
        >
          {snapshot.score}
        </strong>
      </div>

      <div>
        <span style={{ fontSize: 12, color: 'var(--acme-furniture)' }}>Ativos</span>
        <br />
        <span data-testid="hud-assets" style={{ fontSize: 13 }}>
          {snapshot.savedAssetsCount} salvos · {snapshot.lostAssetsCount} perdidos
        </span>
      </div>

      {/* Alertas ativos anunciados a leitores de tela. */}
      <div aria-live="assertive" data-testid="hud-alerts" style={{ fontSize: 13 }}>
        {alerts.length > 0 ? (
          <span style={{ color: 'var(--acme-alert)' }}>
            {alerts.length} alerta(s): {alerts.map((a) => a.hostname).join(', ')}
          </span>
        ) : (
          <span style={{ color: 'var(--acme-furniture)' }}>Nenhum alerta</span>
        )}
      </div>

      {/* Estado "Reconectando": nenhuma mutacao otimista enquanto isso. */}
      {connection !== 'connected' && (
        <div data-testid="hud-connection" style={{ fontSize: 13, color: 'var(--acme-danger)' }}>
          {connection === 'reconnecting' ? 'Reconectando…' : 'Conectando…'}
        </div>
      )}

      {snapshot.status !== 'ACTIVE' && (
        <div data-testid="hud-run-status" style={{ fontSize: 14 }}>
          {snapshot.status === 'WON_PROTECTION' && (
            <span style={{ color: 'var(--acme-success)' }}>
              Vitoria por protecao — {snapshot.lostAssetsCount} ativo(s) perdido(s)
            </span>
          )}
          {snapshot.status === 'LOST_ERP' && (
            <span style={{ color: 'var(--acme-danger)' }}>Derrota — ERP criptografado</span>
          )}
          {snapshot.status === 'TIMEOUT' && <span>Tempo encerrado</span>}
          {snapshot.status === 'CANCELLED' && <span>Sessao cancelada</span>}
        </div>
      )}
    </header>
  );
}
