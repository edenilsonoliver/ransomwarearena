/**
 * Cabecalhos de seguranca (CSP e vizinhos) e sanitizacao de saida (T106).
 *
 * POR QUE ESTE MODULO EXISTE
 * Nenhum FR de `spec.md` cita CSP ou sanitizacao nominalmente (a spec tem 70 FRs
 * e nenhum deles e sobre cabecalhos HTTP). O que existe e a obrigacao de FR-070:
 * nenhuma "marcacao de pagina" pode expor gabarito, e o campo livre de
 * justificativa (FR-048, ate 1.000 caracteres) e o UNICO texto escrito por um
 * jogador que depois e exibido a outras pessoas no debriefing. Esses dois fatos
 * juntos definem o escopo aqui: travar o que a pagina pode carregar/executar, e
 * garantir que texto de origem humana nunca vire marcacao ativa.
 *
 * POLITICA DE CSP
 * O servico e unico e serve a SPA construida da MESMA origem da API
 * (research.md secao 6). Isso permite uma politica estrita de verdade:
 *   - `default-src 'self'`: tudo vem da propria origem;
 *   - SEM `unsafe-inline` e SEM `unsafe-eval` em `script-src`. A build do Vite
 *     emite modulo externo (`<script type="module" src=...>`) e CSS Modules em
 *     arquivo separado — nao ha script nem estilo inline a liberar;
 *   - `connect-src 'self'` cobre o WebSocket de mesma origem; `ws:`/`wss:` da
 *     mesma origem sao aceitos por `'self'` nos navegadores atuais, mas o
 *     esquema e adicionado explicitamente para ambiente de desenvolvimento, em
 *     que o Vite roda em outra porta;
 *   - `img-src 'self' data:`: os sprites sao PNG locais; `data:` cobre icone
 *     embutido;
 *   - `frame-ancestors 'none'` + `object-src 'none'`: nada de enquadrar o jogo
 *     nem de plugin;
 *   - `base-uri 'self'` e `form-action 'self'`: fecham injecao de base/destino.
 *
 * `style-src` inclui `'unsafe-inline'` APENAS quando explicitamente habilitado
 * por ambiente (ver `cspHeaderValue`), porque o dev server do Vite injeta estilo
 * inline para HMR. Em producao a politica fica estrita.
 */

/** Resultado pronto para `reply.header(name, value)`. */
export type SecurityHeaders = Record<string, string>;

export interface CspOptions {
  /**
   * `true` em desenvolvimento: libera estilo inline e conexao com o dev server.
   * Em producao fica `false` — a politica estrita e o padrao, nao a excecao.
   */
  development?: boolean;
  /** Origens extra de conexao (ex.: dev server do Vite em outra porta). */
  extraConnectSources?: string[];
}

/** Monta o valor do header `Content-Security-Policy`. */
export function cspHeaderValue(options: CspOptions = {}): string {
  const dev = options.development ?? false;
  const connect = ["'self'", 'ws:', 'wss:', ...(options.extraConnectSources ?? [])];

  const directives: [string, string[]][] = [
    ['default-src', ["'self'"]],
    ['script-src', ["'self'"]],
    ['style-src', dev ? ["'self'", "'unsafe-inline'"] : ["'self'"]],
    // Sprites pixel art locais; `data:` cobre favicon/placeholder embutido.
    ['img-src', ["'self'", 'data:']],
    ['font-src', ["'self'", 'data:']],
    ['media-src', ["'self'", 'data:']],
    ['connect-src', connect],
    ['object-src', ["'none'"]],
    ['frame-ancestors', ["'none'"]],
    ['base-uri', ["'self'"]],
    ['form-action', ["'self'"]],
  ];

  return directives.map(([name, values]) => `${name} ${values.join(' ')}`).join('; ');
}

/**
 * Conjunto completo de cabecalhos de seguranca da resposta.
 *
 * `Cache-Control: no-store` nao vale para TODA resposta: aplicado apenas as
 * rotas de API (ver `isApiPath`), porque os assets estaticos da SPA devem poder
 * ser cacheados pelo navegador.
 */
export function securityHeaders(options: CspOptions = {}): SecurityHeaders {
  return {
    'Content-Security-Policy': cspHeaderValue(options),
    // Sem MIME sniffing: um .json nunca sera interpretado como script.
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    // Nenhum referrer para fora: a URL pode conter ids de rodada.
    'Referrer-Policy': 'no-referrer',
    // O jogo nao usa camera, microfone, geolocalizacao nem pagamento.
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
}

/** True para caminhos de API/WebSocket, que nunca devem ser cacheados. */
export function isApiPath(url: string): boolean {
  const path = url.split('?')[0] ?? url;
  return path.startsWith('/api') || path.startsWith('/ws');
}

// --- Sanitizacao de saida ---

/**
 * Caracteres escapados e por que cada um:
 *   & primeiro (senao reescreve os escapes seguintes), < > fecham tag,
 *   " ' fecham atributo, / fecha tag em `</script>`.
 */
const HTML_ESCAPES: Readonly<Record<string, string>> = Object.freeze({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '/': '&#x2F;',
});

/**
 * Escapa HTML em texto de saida.
 *
 * Nota de arquitetura: o React ja escapa o que renderiza como texto, e a API
 * devolve JSON (nao HTML). Esta funcao e defesa em profundidade para os tres
 * lugares em que texto de origem nao-confiavel atravessa o sistema e poderia
 * acabar em marcacao: linhas de log do SIEM, nomes de arquivo criados pelo
 * jogador e a justificativa livre do diagnostico (FR-048). A API continua
 * guardando o texto ORIGINAL no banco; o escape acontece na fronteira de saida,
 * para que a evidencia do treinamento nao fique corrompida no armazenamento.
 */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"'/]/g, (char) => HTML_ESCAPES[char] ?? char);
}

/**
 * Remove caracteres de controle (exceto tab/LF/CR) e normaliza o texto.
 * Caractere de controle em linha de log e o vetor classico de "log injection":
 * um `\r` permite forjar uma linha inteira no console do facilitador.
 */
export function stripControlChars(value: string): string {
  // eslint-disable-next-line no-control-regex -- remocao deliberada de controles
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

export interface SanitizeTextOptions {
  /** Corta o texto neste tamanho (ex.: 1.000 da justificativa, FR-048). */
  maxLength?: number;
  /** `false` mantem quebras de linha (padrao: colapsa para uma linha). */
  collapseWhitespace?: boolean;
}

/**
 * Sanitizacao de texto para exibicao: remove controles, opcionalmente colapsa
 * espacos, corta no limite e escapa HTML — nesta ordem. O corte vem ANTES do
 * escape de proposito: cortar depois poderia partir uma entidade (`&amp;`) ao
 * meio e produzir saida invalida.
 */
export function sanitizeText(value: string, options: SanitizeTextOptions = {}): string {
  let out = stripControlChars(value);
  if (options.collapseWhitespace ?? true) {
    out = out.replace(/\s+/g, ' ').trim();
  }
  if (options.maxLength !== undefined && out.length > options.maxLength) {
    out = out.slice(0, options.maxLength);
  }
  return escapeHtml(out);
}

/** Limite da justificativa livre do diagnostico (FR-048). */
export const JUSTIFICATION_MAX_LENGTH = 1000;

/** Sanitiza a justificativa do diagnostico preservando quebras de linha. */
export function sanitizeJustification(value: string): string {
  return sanitizeText(value, {
    maxLength: JUSTIFICATION_MAX_LENGTH,
    collapseWhitespace: false,
  });
}

/**
 * Sanitiza um nome de arquivo virtual criado pelo jogador.
 * Alem do escape, barra separadores de caminho: o "arquivo" e um registro de
 * banco, nao um arquivo real, mas um nome com `../` exibido na UI confunde o
 * participante e sujaria qualquer export futuro.
 */
export function sanitizeFileName(value: string): string {
  return sanitizeText(value.replace(/[\\/]+/g, '_'), { maxLength: 255 });
}

/** Sanitiza uma linha de log do SIEM antes de sair na resposta. */
export function sanitizeLogLine(value: string): string {
  return sanitizeText(value, { maxLength: 2000 });
}

/**
 * Sanitiza recursivamente os campos de texto de um objeto de saida.
 * Usado como ultima rede antes de serializar colecoes de logs/arquivos.
 */
export function sanitizeOutputDeep<T>(value: T, depth = 0): T {
  if (depth >= 8) return value;
  if (typeof value === 'string') return sanitizeText(value, { maxLength: 2000 }) as unknown as T;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeOutputDeep(item, depth + 1)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      out[key] = sanitizeOutputDeep(inner, depth + 1);
    }
    return out as unknown as T;
  }
  return value;
}
