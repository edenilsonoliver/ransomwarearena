/**
 * T100 — Controle de ajuda (FR-058).
 *
 * Reabre o modal de regras durante a partida. O cronometro NAO e pausado: pausar
 * a sessao e prerrogativa exclusiva do facilitador (FR-013) e o tempo de jogo e
 * decidido pelo servidor (FR-063) — este componente nao tem nenhum meio de
 * interferir nele, por construcao.
 *
 * O modal reaberto vem no modo `help`: fecha livremente (`Esc` ou botao) e o foco
 * retorna a este botao, que e o elemento que o abriu (FR-059).
 */
import { useState } from 'react';
import { RulesModal } from '../lobby/RulesModal.js';
import { soundSystem } from '../../design/sound-system.js';

export interface HelpButtonProps {
  /** Aviso de tempo em andamento, quando a rodada da equipe esta ativa. */
  matchAlreadyRunning?: boolean;
  /** Rotulo alternativo; o default e "Ajuda", como citado no texto das regras. */
  label?: string;
}

export function HelpButton({
  matchAlreadyRunning = false,
  label = 'Ajuda',
}: HelpButtonProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(() => soundSystem.state.enabled);

  return (
    <>
      <button
        type="button"
        data-testid="help-button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        {label}
      </button>

      {open && (
        <RulesModal
          mode="help"
          matchAlreadyRunning={matchAlreadyRunning}
          // Nas regras reabertas a leitura ja foi confirmada no lobby: o dialogo
          // e puramente informativo e dispensavel.
          alreadyConfirmed
          onClose={() => {
            setOpen(false);
            // O modal pode ter mudado a preferencia de som; refletir no rotulo.
            setSoundEnabled(soundSystem.state.enabled);
          }}
        />
      )}

      {/* Silenciar rapidamente sem reabrir o modal — feedback textual no proprio
          rotulo, nunca so por icone. */}
      <button
        type="button"
        data-testid="help-sound-toggle"
        aria-pressed={soundEnabled}
        // Este clique tambem e um gesto do usuario: e um ponto legitimo de
        // ativacao do audio (FR-061).
        onClick={() => setSoundEnabled(soundSystem.setEnabled(!soundEnabled).enabled)}
      >
        {soundEnabled ? 'Sons: ligados' : 'Sons: desligados'}
      </button>
    </>
  );
}
