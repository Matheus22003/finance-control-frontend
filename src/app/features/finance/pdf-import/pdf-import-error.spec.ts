import { pdfImportReadFailureMessage } from './pdf-import-error';

describe('pdfImportReadFailureMessage', () => {
  it.each([
    ['PDF_PASSWORD_REQUIRED', /senha para abrir/],
    ['PDF_NO_SUPPORTED_ROWS', /nenhum lançamento foi reconhecido/],
    ['PDF_UNREADABLE', /texto selecionável/],
  ])('explains %s in an actionable way', (code, expected) => {
    expect(pdfImportReadFailureMessage(code)).toMatch(expected);
  });

  it('falls back to the generic guidance for an unknown code', () => {
    const generic = pdfImportReadFailureMessage(undefined);
    expect(generic).toBe(pdfImportReadFailureMessage('SOMETHING_ELSE'));
    expect(generic).toMatch(/texto selecionável e sem senha/);
  });
});
