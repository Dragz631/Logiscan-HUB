/** Ícones do HUB: um traço só, mesma espessura, desenhados aqui (nada baixado). */
const TRACOS = {
  patio: 'M3 20V8l9-5 9 5v12M7 20v-8h10v8M7 16h10',
  esteira: 'M3 17h18M6 21h.01M12 21h.01M18 21h.01M8 13V6h8v7zM12 6v3',
  ajudantes: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M16 3.5a4 4 0 0 1 0 7M22 21v-2a5 5 0 0 0-3-4.5',
  triagem: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM17 14v6M14 17h6',
  importar: 'M12 3v11M7 10l5 5 5-5M4 20h16',
  associacoes: 'M8 5h12M8 12h12M8 19h12M4 5h.01M4 12h.01M4 19h.01',
  cargas: 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10',
  dias: 'M4 6h16v15H4zM4 10h16M8 3v5M16 3v5',
  inventario: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5L21 21',
  regioes: 'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14',
  arquivo: 'M21 4L3 11l6 2.5L19 6l-7.5 8.5V20l3-4 4 2.5z',
  mais: 'M12 5v14M5 12h14',
  menos: 'M5 12h14',
  desce: 'M6 9l6 6 6-6',
  certo: 'M5 12.5l4.5 4.5L19 7.5',
} as const;

export const Icone = ({ d }: { d: keyof typeof TRACOS }) => (
  <svg className="icone" viewBox="0 0 24 24" aria-hidden="true"><path d={TRACOS[d]} /></svg>
);
