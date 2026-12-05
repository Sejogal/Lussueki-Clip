export function getFriendlyErrorMessage(error: unknown, fallback = 'Não foi possível concluir esta ação. Tente novamente.'): string {
  const message = String(error instanceof Error ? error.message : error).toLowerCase();
  if (/network request failed|failed to fetch|networkerror|timeout|timed out|tempo esgotado/.test(message)) {
    return 'Não foi possível conectar agora. Verifique a internet e tente novamente.';
  }
  if (/\b401\b|\b403\b|unauthori[sz]ed|forbidden/.test(message)) {
    return 'Não foi possível acessar este conteúdo. Tente entrar novamente.';
  }
  if (/\b404\b|not found|não encontrado/.test(message)) {
    return 'Este conteúdo não está disponível no momento.';
  }
  if (/\b5\d\d\b|server error|internal server/.test(message)) {
    return 'O serviço está temporariamente indisponível. Tente novamente mais tarde.';
  }
  return fallback;
}
