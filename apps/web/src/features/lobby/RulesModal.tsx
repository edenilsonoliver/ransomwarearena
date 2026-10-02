/**
 * T099 — Modal obrigatorio de regras (FR-057, FR-058, secao 9 do documento fonte).
 *
 * Abre automaticamente na primeira entrada do jogador no lobby de cada sessao,
 * com visual de tela de resgate ficticia, titulo "ACME SOB ATAQUE" e o selo
 * "EXERCICIO SIMULADO — NENHUM ARQUIVO REAL SERA AFETADO".
 *
 * Controles: checkbox de leitura, botao "Li as regras e estou pronto", opcao
 * "Ativar sons", ajuste de volume e "Reduzir animacoes".
 *
 * Acessibilidade: foco inicial NO TITULO, `role="dialog"`/`aria-modal`, foco
 * preso no dialogo enquanto obrigatorio, `Esc` fecha apenas no modo ajuda e o
 * foco volta ao elemento que abriu (FR-059).
 *
 * GUARDRAIL (testado em `tests/e2e/rules-modal-no-leak.spec.ts`): o texto abaixo
 * NUNCA cita o nome do marcador de protecao, o caminho exato da solucao, a
 * identidade do paciente zero nem o vetor sorteado. Ele fala de "protecao
 * correta" e "forma de entrada" de forma generica — descobrir quais sao e
 * exatamente o exercicio.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  readMotionPreference,
  setReducedMotion,
  type MotionPreference,
} from '../../design/motion-preferences.js';
import { soundSystem, type SoundState } from '../../design/sound-system.js';

/** Titulo e selo, literais da secao 9. */
export const RULES_TITLE = 'ACME SOB ATAQUE';
export const RULES_BADGE = 'EXERCICIO SIMULADO — NENHUM ARQUIVO REAL SERA AFETADO';

/**
 * Texto das regras, paragrafo a paragrafo, refletindo o jogo como ele funciona
 * (secao 9 do documento fonte, atualizada). Exportado para permitir assercao
 * automatizada de ausencia de segredos.
 */
export const RULES_PARAGRAPHS: readonly string[] = Object.freeze([
  'Uma intrusao atingiu a ACME. Ha atividade suspeita na rede, e seus arquivos correm risco. Sua equipe tem ate 20 minutos para conter o ataque e investigar o que aconteceu.',
  'Quando uma maquina comecar a piscar, voces terao 10 segundos para agir. Depois disso, ela sera criptografada e ficara indisponivel. Os ataques podem vir em rajadas: ate 3 maquinas podem comecar a piscar quase ao mesmo tempo, com apenas milissegundos de diferenca, e cada uma tem os seus proprios 10 segundos. Dividam as tarefas e nao percam tempo.',
  'Para conter uma maquina em alerta, criem e ativem uma regra de bloqueio no firewall, acessivel na sala de TI, ou abram o computador e desativem sua placa de rede.',
  'Cada isolamento pelo firewall vale 10 pontos. Pela placa de rede, 5 pontos. A mesma maquina pontua uma unica vez, mesmo que seja isolada de novo. O isolamento so fica disponivel durante o alerta.',
  'Isolar nao resolve de vez. Depois de um tempo sorteado, que muda a cada maquina e a cada isolamento, o agente malicioso desfaz o bloqueio: um aviso aparece na tela, a maquina volta a ficar suscetivel e logo em seguida pode ser atacada de novo. Fiquem atentos aos avisos.',
  'Usem o SIEM para correlacionar horarios, usuarios e eventos. Registrem no painel de investigacao o paciente zero e a forma de entrada do ataque. Vincular evidencias ao diagnostico e opcional. Um diagnostico correto vale 500 pontos adicionais. A equipe tem 3 tentativas, com 60 segundos de espera depois de cada erro.',
  'Ha uma fraqueza neste ataque que pode ser descoberta pela investigacao. A protecao correta e definitiva: uma maquina protegida deixa de ser atacada, mesmo que o isolamento dela seja desfeito. Aplicar a protecao correta a todos os PCs e ao ERP ainda nao criptografados vale 500 pontos. Maquinas isoladas tambem precisam dessa protecao. A rodada termina com vitoria quando a protecao estiver completa E o diagnostico do SIEM estiver correto; caso contrario, segue ate o fim do tempo.',
  'O ERP e o ultimo alvo. Sua criptografia encerra a rodada com derrota. Uma estacao que parece normal pode conter pistas importantes; aparencia nao comprova ausencia de comprometimento.',
  'Os integrantes compartilham acoes e pontuacao em tempo real. Dividam as tarefas. O encerramento da rodada congela a pontuacao.',
  'A classificacao da sessao sera definida pelos pontos. O tempo comeca quando o facilitador iniciar a partida. Voces podem reabrir estas regras pelo botao "Ajuda".',
]);

export interface RulesModalProps {
  /**
   * `mandatory`: primeira entrada no lobby — so sai com leitura confirmada.
   * `help`:      reaberto pelo botao "Ajuda" — fecha livremente, sem pausar o
   *              cronometro (FR-058).
   */
  mode: 'mandatory' | 'help';
  /** Aviso de tempo em andamento para entrante tardio (FR-012). */
  matchAlreadyRunning?: boolean;
  /** Confirmacao de leitura ja registrada no servidor nesta sessao. */
  alreadyConfirmed?: boolean;
  busy?: boolean;
  /** Erro devolvido pelo servidor ao registrar prontidao. */
  error?: string | null;
  /**
   * Confirmacao de leitura. Registra prontidao no servidor; o cronometro
   * continua sendo iniciado somente pelo facilitador (FR-011).
   */
  onConfirm?(): void;
  /** Fechar — disponivel sempre no modo ajuda; no obrigatorio, so apos confirmar. */
  onClose?(): void;
}

/** Seletor dos elementos focaveis usados para prender o foco no dialogo. */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function RulesModal({
  mode,
  matchAlreadyRunning = false,
  alreadyConfirmed = false,
  busy = false,
  error = null,
  onConfirm,
  onClose,
}: RulesModalProps): JSX.Element {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  /** Elemento que tinha o foco antes de abrir — o foco volta para ele (FR-059). */
  const openerRef = useRef<Element | null>(null);

  const [read, setRead] = useState(alreadyConfirmed);
  const [motion, setMotion] = useState<MotionPreference>(() => readMotionPreference());
  const [sound, setSound] = useState<SoundState>(() => soundSystem.state);

  const confirmed = alreadyConfirmed;
  const canDismiss = mode === 'help' || confirmed;

  // Foco inicial no titulo (secao 9). O titulo recebe `tabIndex={-1}` para poder
  // ser focado programaticamente sem entrar na ordem de tabulacao.
  useEffect(() => {
    openerRef.current = globalThis.document?.activeElement ?? null;
    titleRef.current?.focus();
    return () => {
      // Retorno de foco ao fechar (FR-059).
      const opener = openerRef.current;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  /** Prende o foco no dialogo e trata `Esc`. */
  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Escape') {
        // No modo obrigatorio o modal NAO e dispensavel antes da leitura
        // confirmada — fechar por Esc burlaria FR-057.
        if (canDismiss) {
          event.preventDefault();
          onClose?.();
        }
        return;
      }
      if (event.key !== 'Tab') return;

      const nodes = dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE);
      if (!nodes || nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const active = globalThis.document?.activeElement;

      // Ciclo fechado: do ultimo volta ao primeiro e vice-versa.
      if (!event.shiftKey && active === last) {
        event.preventDefault();
        first?.focus();
      } else if (event.shiftKey && (active === first || active === titleRef.current)) {
        event.preventDefault();
        last?.focus();
      }
    },
    [canDismiss, onClose],
  );

  return (
    <div
      // Camada de fundo: bloqueia o conteudo atras enquanto o modal esta aberto.
      data-testid="rules-modal-overlay"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(10, 12, 20, 0.86)',
        display: 'grid',
        placeItems: 'center',
        padding: 'var(--acme-gap)',
        zIndex: 100,
        overflow: 'auto',
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        data-testid="rules-modal"
        data-mode={mode}
        className="acme-panel acme-ransom-frame"
        onKeyDown={handleKeyDown}
        style={{
          maxWidth: 720,
          width: '100%',
          maxHeight: '90vh',
          overflowY: 'auto',
          borderColor: 'var(--acme-danger)',
        }}
      >
        {/* Selo de simulacao — primeiro elemento lido, antes de qualquer alarme. */}
        <p
          data-testid="rules-modal-badge"
          style={{
            margin: 0,
            fontSize: 12,
            letterSpacing: '0.1em',
            color: 'var(--acme-alert)',
            fontFamily: 'var(--acme-font-pixel)',
          }}
        >
          {RULES_BADGE}
        </p>

        <h2
          id={titleId}
          ref={titleRef}
          tabIndex={-1}
          data-testid="rules-modal-title"
          style={{ color: 'var(--acme-danger)', marginTop: 4 }}
        >
          {RULES_TITLE}
        </h2>

        {matchAlreadyRunning && (
          <p
            role="status"
            data-testid="rules-modal-late-join"
            style={{
              border: '2px solid var(--acme-alert)',
              borderRadius: 'var(--acme-radius)',
              padding: 8,
              fontSize: 13,
            }}
          >
            A partida ja esta em andamento e o tempo da sua equipe ja esta correndo. Sua entrada nao
            pausa o cronometro da equipe.
          </p>
        )}

        <div id={descriptionId} data-testid="rules-modal-body" style={{ fontSize: 14 }}>
          {RULES_PARAGRAPHS.map((paragraph) => (
            <p key={paragraph.slice(0, 32)}>{paragraph}</p>
          ))}
        </div>

        <p style={{ fontSize: 12, color: 'var(--acme-furniture)' }}>
          Este e um exercicio de treinamento. Nenhum arquivo real e afetado, e nao existe pagamento,
          contato externo ou recuperacao neste cenario.
        </p>

        {/* --------------------------- Preferencias --------------------------- */}
        <fieldset
          style={{
            border: '2px solid var(--acme-furniture)',
            borderRadius: 'var(--acme-radius)',
            display: 'grid',
            gap: 8,
          }}
        >
          <legend style={{ fontSize: 13 }}>Preferencias de acessibilidade</legend>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
            <input
              type="checkbox"
              data-testid="rules-modal-sound"
              checked={sound.enabled}
              // Este `onChange` E o gesto do usuario: e o unico caminho para criar
              // o AudioContext. Nenhum som toca antes disto (FR-061).
              onChange={(e) => setSound(soundSystem.setEnabled(e.target.checked))}
            />
            Ativar sons
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
            <span style={{ minWidth: 60 }}>Volume</span>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              data-testid="rules-modal-volume"
              aria-label="Volume dos efeitos sonoros"
              value={Math.round(sound.volume * 100)}
              onChange={(e) => setSound(soundSystem.setVolume(Number(e.target.value) / 100))}
            />
            <span aria-hidden="true" style={{ fontSize: 12 }}>
              {Math.round(sound.volume * 100)}%
            </span>
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
            <input
              type="checkbox"
              data-testid="rules-modal-reduced-motion"
              checked={motion.reducedMotion}
              onChange={(e) => setMotion(setReducedMotion(e.target.checked))}
            />
            Reduzir animacoes
          </label>
          <p style={{ fontSize: 12, color: 'var(--acme-furniture)', margin: 0 }}>
            Com animacoes reduzidas, o alerta usa contorno fixo em vez de pulsacao. O tempo
            disponivel para agir e exatamente o mesmo.
          </p>
        </fieldset>

        {/* --------------------------- Confirmacao ---------------------------- */}
        {mode === 'mandatory' && (
          <>
            <label
              style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, marginTop: 8 }}
            >
              <input
                type="checkbox"
                data-testid="rules-modal-read"
                checked={read}
                disabled={confirmed}
                onChange={(e) => setRead(e.target.checked)}
              />
              Li e entendi as regras do exercicio
            </label>

            <button
              type="button"
              data-testid="rules-modal-confirm"
              disabled={!read || busy || confirmed}
              onClick={() => onConfirm?.()}
              style={{ marginTop: 8 }}
            >
              {confirmed ? 'Prontidao confirmada' : 'Li as regras e estou pronto'}
            </button>

            <p style={{ fontSize: 12, color: 'var(--acme-furniture)' }}>
              A confirmacao registra sua prontidao. O cronometro comeca somente quando o facilitador
              iniciar a partida oficialmente.
            </p>
          </>
        )}

        {/* No modo ajuda o fechamento e livre e NAO pausa o cronometro (FR-058). */}
        {canDismiss && onClose && (
          <button type="button" data-testid="rules-modal-close" onClick={onClose}>
            {mode === 'help' ? 'Voltar ao jogo' : 'Fechar regras'}
          </button>
        )}

        {mode === 'help' && (
          <p style={{ fontSize: 12, color: 'var(--acme-furniture)' }}>
            Reabrir as regras nao pausa o cronometro da sua equipe.
          </p>
        )}

        {error && (
          <p role="alert" style={{ color: 'var(--acme-danger)', fontSize: 13 }}>
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
