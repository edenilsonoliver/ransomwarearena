/**
 * Tela de resgate ficticia (T060) — FR-041.
 *
 * Ao abrir um ativo criptografado, TODA a interacao e substituida por esta tela:
 * sem acoes de rede, sem criacao de arquivos, sem qualquer mecanismo de
 * recuperacao, pagamento ou link externo. Apenas o botao de fechar.
 */
export interface RansomScreenProps {
  hostname: string;
  onClose(): void;
}

export function RansomScreen({ hostname, onClose }: RansomScreenProps): JSX.Element {
  return (
    <section
      className="acme-crt-frame acme-state-encrypted"
      style={{ color: 'var(--acme-danger)', background: '#1a0508' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="ransom-title"
      data-testid="ransom-screen"
      // T101: `Esc` fecha a tela de resgate, como qualquer sobreposicao (FR-059).
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <p
        style={{
          fontSize: 12,
          letterSpacing: '0.1em',
          color: 'var(--acme-alert)',
          margin: 0,
        }}
      >
        EXERCICIO SIMULADO
      </p>
      <h2 id="ransom-title" style={{ color: 'var(--acme-danger)' }}>
        Arquivos deste computador foram criptografados
      </h2>
      <p>
        <strong>{hostname}</strong> esta indisponivel pelo restante da rodada. Nao ha acoes
        possiveis neste host.
      </p>
      <p style={{ fontSize: 13, color: 'var(--acme-danger)', opacity: 0.7 }}>
        Esta e uma tela ficticia de um exercicio de treinamento. Nenhum arquivo real foi afetado e
        nao existe pagamento, contato ou recuperacao neste cenario.
      </p>
      {/* Unico controle disponivel. */}
      <button type="button" onClick={onClose} data-testid="ransom-close" autoFocus>
        Fechar
      </button>
    </section>
  );
}
