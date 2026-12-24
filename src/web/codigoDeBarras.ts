/**
 * CÓDIGO DE BARRAS da etiqueta (Code 128), desenhado a partir do NÚMERO do pacote: é o que a Esteira mostra para o
 * celular bipar mesmo quando a foto da etiqueta saiu tremida. Função pura: devolve as larguras das barras.
 */

/** Larguras (barra, espaço, barra, espaço, barra, espaço) dos símbolos 0 a 105, e a parada (106). */
const SIMBOLOS = (
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 ' +
  '123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 ' +
  '232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 ' +
  '313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 ' +
  '111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
  '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 ' +
  '114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112'
).split(' ');

const INICIO_B = 104;
const INICIO_C = 105;
const TROCA_PARA_B = 100;
const PARADA = 106;

/** Os símbolos do Code 128 para um texto: pares de dígitos no modo C (mais curto e mais fácil de ler), o resto no B. */
export function simbolosCode128(texto: string): number[] {
  if (!/^[\x20-\x7e]+$/.test(texto)) return []; // só o que cabe numa etiqueta
  const valores: number[] = [];
  const digitosNoComeco = /^\d*/.exec(texto)![0].length;
  let i = 0;
  if (digitosNoComeco >= 4) {
    valores.push(INICIO_C);
    for (; i + 1 < digitosNoComeco; i += 2) valores.push(Number(texto.slice(i, i + 2)));
    if (i < texto.length) valores.push(TROCA_PARA_B);
  } else {
    valores.push(INICIO_B);
  }
  for (; i < texto.length; i++) valores.push(texto.charCodeAt(i) - 32);
  const soma = valores.reduce((s, v, n) => s + v * Math.max(1, n), 0);
  return [...valores, soma % 103, PARADA];
}

/** Barras pretas como [posição, largura] em módulos, e a largura total (sem a margem branca, que é de quem desenha). */
export function barras(texto: string): { barras: [number, number][]; largura: number } {
  const lista: [number, number][] = [];
  let x = 0;
  for (const s of simbolosCode128(texto)) {
    [...SIMBOLOS[s]].forEach((w, n) => {
      if (n % 2 === 0) lista.push([x, Number(w)]);
      x += Number(w);
    });
  }
  return { barras: lista, largura: x };
}
