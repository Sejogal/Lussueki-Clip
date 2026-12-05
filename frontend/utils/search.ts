// utils/search.ts
//
// Busca por relevância, sem biblioteca externa. Em vez de exigir substring
// exata, pontua cada item em camadas (título idêntico > começa pela query >
// contém a query > tokens da query batem com palavras do título, com
// tolerância a erros de digitação > query só na sinopse) e ordena do mais
// relevante pro menos relevante.
//
// A tolerância a erros de digitação (distância de edição) só entra quando
// os testes de substring acima falham, e é calculada palavra-a-palavra (não
// título inteiro contra query inteira) — títulos e tokens de busca são
// curtos, então mesmo com milhares de itens (ex. IPTV) o custo fica O(n) na
// prática, sem explosão quadrática.

export function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let previousRow = Array.from({ length: b.length + 1 }, (_, j) => j);
  let currentRow = new Array(b.length + 1).fill(0);

  for (let i = 1; i <= a.length; i++) {
    currentRow[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const substitutionCost = a[i - 1] === b[j - 1] ? 0 : 1;
      currentRow[j] = Math.min(
        previousRow[j] + 1, // remoção
        currentRow[j - 1] + 1, // inserção
        previousRow[j - 1] + substitutionCost // substituição
      );
    }
    [previousRow, currentRow] = [currentRow, previousRow];
  }

  return previousRow[b.length];
}

// Quanto maior a palavra, mais erros de digitação toleramos (em proporção).
function fuzzyThreshold(length: number): number {
  if (length <= 3) return 0;
  if (length <= 5) return 1;
  if (length <= 8) return 2;
  return 3;
}

// Pontuação (0..1) de o quanto um token da busca combina com uma palavra do
// título: igual > um contém o outro > dentro da distância de edição
// tolerada > não combina (0).
function tokenWordScore(token: string, word: string): number {
  if (token === word) return 1;
  if (word.includes(token) || token.includes(word)) return 0.85;

  const distance = levenshteinDistance(token, word);
  const threshold = fuzzyThreshold(Math.min(token.length, word.length));
  if (distance === 0) return 1;
  if (distance <= threshold) return distance === 1 ? 0.65 : 0.4;
  return 0;
}

export function matchScore(title: string, query: string, synopsis?: string): number | null {
  const normalizedTitle = normalizeText(title);
  const normalizedQuery = normalizeText(query);
  if (!normalizedQuery) return null;

  if (normalizedTitle === normalizedQuery) return 100;
  if (normalizedTitle.startsWith(normalizedQuery)) return 90;
  if (normalizedTitle.includes(normalizedQuery)) return 70;

  const tokens = normalizedQuery.split(' ').filter(Boolean);
  const titleWords = normalizedTitle.split(' ').filter(Boolean);
  if (tokens.length > 0 && titleWords.length > 0) {
    let totalScore = 0;
    let matchedTokens = 0;
    for (const token of tokens) {
      let best = 0;
      for (const word of titleWords) {
        const score = tokenWordScore(token, word);
        if (score > best) best = score;
        if (best === 1) break;
      }
      if (best > 0) matchedTokens++;
      totalScore += best;
    }
    if (matchedTokens > 0) {
      const average = totalScore / tokens.length;
      const base = matchedTokens === tokens.length ? 35 : 15;
      return base + average * 30;
    }
  }

  if (synopsis && normalizeText(synopsis).includes(normalizedQuery)) return 10;

  return null;
}

export function rankBySimilarity<T>(
  items: T[],
  query: string,
  getText: (item: T) => { title: string; synopsis?: string }
): T[] {
  return items
    .map((item, index) => {
      const { title, synopsis } = getText(item);
      return { item, index, score: matchScore(title, query, synopsis) };
    })
    .filter((entry): entry is { item: T; index: number; score: number } => entry.score !== null)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.item);
}
