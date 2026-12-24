/** Como o HUB chama cada transportadora. A da J&T é a mesma do JT-Extractor: o print e a foto são o mesmo pacote. */
export const TRANSPORTADORAS = ['jtexpress', 'anjun', 'jadlog', 'correios', 'outra'] as const;
export type Transportadora = (typeof TRANSPORTADORAS)[number];

const NOMES: Record<Transportadora, string> = { jtexpress: 'J&T', anjun: 'Anjun', jadlog: 'Jadlog', correios: 'Correios', outra: 'Outra transportadora' };
/** O nome que a pessoa reconhece (e que diz em qual app dar a baixa). */
export const nomeDaTransportadora = (t: string): string => NOMES[t as Transportadora] ?? t;
