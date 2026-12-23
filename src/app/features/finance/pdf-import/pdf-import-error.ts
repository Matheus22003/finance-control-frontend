const DEFAULT_READ_FAILURE =
  'Não foi possível ler os lançamentos. Tente outro PDF com texto selecionável e sem senha.';

/** Mensagem acionável para o 422 da importação, conforme o código devolvido pelo serviço. */
export function pdfImportReadFailureMessage(code: unknown): string {
  switch (code) {
    case 'PDF_PASSWORD_REQUIRED':
      return 'Este PDF pede senha para abrir. Baixe novamente o extrato ou a fatura sem senha e envie de novo.';
    case 'PDF_NO_SUPPORTED_ROWS':
      return 'O PDF abriu, mas nenhum lançamento foi reconhecido. Confira se é um extrato ou uma fatura em reais e informe o fim do período quando as datas vierem sem ano.';
    case 'PDF_UNREADABLE':
      return 'Não foi possível ler o texto deste PDF. Use um PDF com texto selecionável, e não uma foto ou digitalização.';
    default:
      return DEFAULT_READ_FAILURE;
  }
}
