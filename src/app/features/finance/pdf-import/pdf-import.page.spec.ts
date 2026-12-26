import { registerLocaleData } from '@angular/common';
import localePt from '@angular/common/locales/pt';
import { ApplicationRef, LOCALE_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of, Subject } from 'rxjs';
import { vi } from 'vitest';

import { ImportChoice, ImportDraft, ImportItem, PdfImportApi } from './pdf-import-api.service';
import { PdfImportPage } from './pdf-import.page';

registerLocaleData(localePt);

const entry = (over: Partial<ImportItem['entry']> = {}): ImportItem['entry'] => ({
  kind: 'EXPENSE',
  transactionDate: '2026-12-09',
  description: 'Mercado',
  amountCents: 2230,
  category: 'OTHER',
  ...over,
});

function item(
  id: string,
  over: Partial<ImportItem> = {},
  entryOver: Partial<ImportItem['entry']> = {},
) {
  const base = entry(entryOver);
  return {
    id,
    entry: base,
    reviewToken: id + '-token',
    matchCount: 0,
    matches: [],
    ...over,
  } satisfies ImportItem;
}

function matched(id: string, entryOver: Partial<ImportItem['entry']> = {}): ImportItem {
  const base = entry(entryOver);
  return {
    id,
    entry: base,
    reviewToken: id + '-token',
    matchCount: 1,
    matches: [
      { id: 'm-' + id, source: 'EXISTING', reason: 'SAME_DATE_AMOUNT_DESCRIPTION', entry: base },
    ],
  };
}

function draft(items: ImportItem[], receipt: ImportDraft['receipt'] = null): ImportDraft {
  return {
    id: 'draft-1',
    documentKind: 'STATEMENT',
    status: receipt ? 'CONFIRMED' : 'REVIEW',
    expiresAt: null,
    unparsedRows: 0,
    items: receipt ? [] : items,
    receipt,
  };
}

// 45 fictitious lines: 12 incomes (i % 4 === 3) and 33 expenses.
const manyItems = Array.from({ length: 45 }, (_, i) =>
  item(
    'n' + i,
    { matchCount: 0 },
    {
      kind: i % 4 === 3 ? 'INCOME' : 'EXPENSE',
      description: 'Linha ' + String(i + 1).padStart(2, '0'),
      amountCents: 1000 + i * 137,
      transactionDate: '2026-12-01',
    },
  ),
);

function brl(cents: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
    .format(Math.abs(cents) / 100)
    .replace(/\s/g, ' ');
}

describe('PdfImportPage — resumo e barra de passos (UX-014, UX-013)', () => {
  let api: { get: ReturnType<typeof vi.fn>; confirm: ReturnType<typeof vi.fn> };
  let currentDraft: ImportDraft;

  async function setup(query: Record<string, string> = {}, preview?: ImportDraft) {
    TestBed.resetTestingModule();
    currentDraft = preview ?? draft([]);
    TestBed.configureTestingModule({
      imports: [PdfImportPage],
      providers: [
        provideRouter([]),
        { provide: LOCALE_ID, useValue: 'pt-BR' },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap(query) } },
        },
        { provide: PdfImportApi, useValue: api },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(PdfImportPage);
    fixture.detectChanges();
    TestBed.inject(ApplicationRef).tick();
    if (query['rascunho']) expect(api.get).toHaveBeenCalledWith('draft-1');
    api.get.mock.calls.length = 0;
    return fixture;
  }

  function element(fixture: ReturnType<typeof TestBed.createComponent>): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  function stepStates(root: HTMLElement) {
    return [...root.querySelectorAll('.import-steps li')].map((li) => ({
      label: li.querySelector('.step-label')?.textContent?.trim(),
      current: li.classList.contains('current'),
      done: li.classList.contains('done'),
      ariaCurrent: li.getAttribute('aria-current'),
    }));
  }

  function choice(root: HTMLElement, index: number, decision: 'IMPORT' | 'SKIP') {
    const radios = root.querySelectorAll<HTMLInputElement>('.entry fieldset input[type="radio"]');
    const radio = radios[index * 2 + (decision === 'IMPORT' ? 0 : 1)];
    radio.click();
    radio.dispatchEvent(new Event('change'));
  }

  async function toSummary(fixture: ReturnType<typeof TestBed.createComponent>) {
    const root = element(fixture);
    (root.querySelector('.panel .actions .primary-button') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    return root;
  }

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    api = {
      get: vi.fn(() => of(currentDraft)),
      confirm: vi.fn((_id: string, choices: ImportChoice[]) =>
        of({
          confirmedAt: '2026-12-26T12:00:00Z',
          saved: choices
            .filter((choice) => choice.decision === 'IMPORT')
            .map((choice) => ({
              itemId: choice.itemId,
              transactionId: 't-' + choice.itemId,
              kind: 'EXPENSE' as const,
            })),
          skippedCount: choices.filter((choice) => choice.decision === 'SKIP').length,
        }),
      ),
    };
  });

  it('lists only the lines that will be imported and shows their net total before saving', async () => {
    const items = [
      item('a', {}, { description: 'Salário', kind: 'INCOME', amountCents: 250000 }),
      matched('b', { description: 'Padaria', amountCents: 1890 }),
      item('c', {}, { description: 'Mercado', amountCents: 12345 }),
      matched('d', { description: 'Ônibus repetido', amountCents: 500 }),
    ];
    const fixture = await setup({ rascunho: 'draft-1' }, draft(items));
    const root = element(fixture);

    // Resolve the two conflicts: keep Padaria, ignore Ônibus repetido.
    choice(root, 1, 'IMPORT');
    choice(root, 3, 'SKIP');
    fixture.detectChanges();
    await fixture.whenStable();
    await toSummary(fixture);

    const lines = [...root.querySelectorAll('.summary-line')];
    expect(lines.map((line) => line.querySelector('strong')?.textContent?.trim())).toEqual([
      'Salário',
      'Padaria',
      'Mercado',
    ]);
    const amounts = lines.map((line) =>
      line.querySelector('.summary-amount')?.textContent?.replace(/\s+/g, ' ').trim(),
    );
    expect(amounts).toEqual(['+ ' + brl(250000), '− ' + brl(1890), '− ' + brl(12345)]);
    // Ignored line is neither listed nor summed; the ignored count stays visible.
    expect(root.textContent).not.toContain('Ônibus repetido');
    expect(root.textContent).toContain('3 a salvar · 1 a ignorar');
    // 2500.00 − 18.90 − 123.45 = 2357.65 (income added, expenses subtracted).
    const expectedTotal = '+ ' + brl(250000 - 1890 - 12345);
    expect(
      root.querySelector('[data-import-total]')?.textContent?.replace(/\s+/g, ' ').trim(),
    ).toBe(expectedTotal);
    expect(
      root.querySelector('.summary-total-value')?.textContent?.replace(/\s+/g, ' ').trim(),
    ).toBe(expectedTotal);

    // The confirmation payload is exactly the list and count shown above.
    (root.querySelector('.panel .actions .primary-button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(api.confirm).toHaveBeenCalledWith('draft-1', [
      { itemId: 'a', reviewToken: 'a-token', decision: 'IMPORT' },
      { itemId: 'b', reviewToken: 'b-token', decision: 'IMPORT' },
      { itemId: 'c', reviewToken: 'c-token', decision: 'IMPORT' },
      { itemId: 'd', reviewToken: 'd-token', decision: 'SKIP' },
    ]);
    expect(root.querySelector('.import-steps li:last-child')?.textContent).toContain(
      'Importação concluída',
    );
  });

  it('shows a negative total sign when expenses exceed incomes and no sign when they cancel out', async () => {
    const negative = await setup(
      { rascunho: 'draft-1' },
      draft([
        item('a', {}, { kind: 'INCOME', amountCents: 1000 }),
        item('b', {}, { amountCents: 1500 }),
      ]),
    );
    const root = element(negative);
    await toSummary(negative);
    expect(
      root.querySelector('[data-import-total]')?.textContent?.replace(/\s+/g, ' ').trim(),
    ).toBe('− ' + brl(500));
    expect(root.querySelector('.summary-amount')?.textContent).toContain('+');
    negative.destroy();

    const zero = await setup(
      { rascunho: 'draft-1' },
      draft([
        item('a', {}, { kind: 'INCOME', amountCents: 1000 }),
        item('b', {}, { amountCents: 1000 }),
      ]),
    );
    const zeroRoot = element(zero);
    await toSummary(zero);
    const total = zeroRoot
      .querySelector('[data-import-total]')
      ?.textContent?.replace(/\s+/g, ' ')
      .trim();
    expect(total).toBe(brl(0));
    expect(total?.startsWith('+')).toBe(false);
    expect(total?.startsWith('−')).toBe(false);
  });

  it('keeps the confirm button reachable inside the page with a 45-line import', async () => {
    const fixture = await setup({ rascunho: 'draft-1' }, draft(manyItems));
    const root = await toSummary(fixture);
    const lines = [...root.querySelectorAll('.summary-line')];
    expect(lines).toHaveLength(45);
    expect(root.querySelector('.summary-list')?.getAttribute('aria-label')).toBe(
      'Lançamentos que vão entrar',
    );
    expect(root.textContent).toContain('Total a salvar');

    let expected = 0;
    for (let i = 0; i < 45; i++) {
      const cents = 1000 + i * 137;
      expected += i % 4 === 3 ? cents : -cents;
    }
    expect(
      root.querySelector('[data-import-total]')?.textContent?.replace(/\s+/g, ' ').trim(),
    ).toBe((expected < 0 ? '− ' : expected > 0 ? '+ ' : '') + brl(Math.abs(expected)));

    (root.querySelector('.panel .actions .primary-button') as HTMLButtonElement).click();
    fixture.detectChanges();
    const sent = api.confirm.mock.calls[0][1] as ImportChoice[];
    expect(sent).toHaveLength(45);
    expect(sent.every((c) => c.decision === 'IMPORT')).toBe(true);
    const sentSum = sent.reduce((total, c) => {
      const found = manyItems.find((entry) => entry.id === c.itemId)!;
      return (
        total + (found.entry.kind === 'INCOME' ? found.entry.amountCents : -found.entry.amountCents)
      );
    }, 0);
    expect(sentSum).toBe(expected);
  });

  it('says clearly when every line was marked to ignore', async () => {
    const fixture = await setup({ rascunho: 'draft-1' }, draft([matched('a')]));
    const root = element(fixture);
    choice(root, 0, 'SKIP');
    fixture.detectChanges();
    await fixture.whenStable();
    await toSummary(fixture);
    expect(root.querySelectorAll('.summary-line')).toHaveLength(0);
    expect(root.textContent).toContain('Nenhum lançamento vai entrar');
    expect(root.textContent).toContain('0 a salvar · 1 a ignorar');
    expect(
      (root.querySelector('.panel .actions .primary-button') as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it('marks the current step across all five real states without inventing steps', async () => {
    // 1. Escolha do documento (no draft id in the URL: nothing is loaded)
    const choose = await setup();
    expect(stepStates(element(choose))).toEqual([
      { label: 'Escolha o documento', current: true, done: false, ariaCurrent: 'step' },
      { label: 'Revise os lançamentos', current: false, done: false, ariaCurrent: null },
      { label: 'Confirme a importação', current: false, done: false, ariaCurrent: null },
    ]);
    choose.destroy();

    // 2. Revisão
    const review = await setup({ rascunho: 'draft-1' }, draft([item('a')]));
    const root = element(review);
    expect(stepStates(root)).toEqual([
      { label: 'Escolha o documento', current: false, done: true, ariaCurrent: null },
      { label: 'Revise os lançamentos', current: true, done: false, ariaCurrent: 'step' },
      { label: 'Confirme a importação', current: false, done: false, ariaCurrent: null },
    ]);

    // 3. Confirmação
    await toSummary(review);
    expect(stepStates(root)).toEqual([
      { label: 'Escolha o documento', current: false, done: true, ariaCurrent: null },
      { label: 'Revise os lançamentos', current: false, done: true, ariaCurrent: null },
      { label: 'Confirme a importação', current: true, done: false, ariaCurrent: 'step' },
    ]);

    // Going back keeps the marked step on the review and the decisions stay selected.
    (root.querySelectorAll('.panel .actions .secondary-button')[0] as HTMLButtonElement).click();
    review.detectChanges();
    await review.whenStable();
    expect(stepStates(root)[1]).toMatchObject({ current: true, ariaCurrent: 'step' });
    const checked = [
      ...root.querySelectorAll<HTMLInputElement>('.entry fieldset input[type="radio"]'),
    ]
      .filter((radio) => radio.checked)
      .map((radio) => radio.name);
    expect(checked).toEqual(['decision-0']);

    // 4. Importação concluída
    await toSummary(review);
    (root.querySelector('.panel .actions .primary-button') as HTMLButtonElement).click();
    review.detectChanges();
    await review.whenStable();
    expect(stepStates(root)).toEqual([
      { label: 'Escolha o documento', current: false, done: true, ariaCurrent: null },
      { label: 'Revise os lançamentos', current: false, done: true, ariaCurrent: null },
      { label: 'Importação concluída', current: true, done: true, ariaCurrent: 'step' },
    ]);
    review.destroy();

    // 5. Retomar importação: reload with ?rascunho while the draft request is still in flight.
    api.get.mockReturnValue(new Subject<ImportDraft>().asObservable());
    const resume = await setup({ rascunho: 'draft-1' });
    expect(stepStates(element(resume))).toEqual([
      { label: 'Escolha o documento', current: false, done: true, ariaCurrent: null },
      { label: 'Retomar importação', current: true, done: false, ariaCurrent: 'step' },
      { label: 'Confirme a importação', current: false, done: false, ariaCurrent: null },
    ]);
    expect(element(resume).textContent).toContain('Retomar importação');
  });

  it('keeps the step bar on the review after reloading a draft in the middle of the flow', async () => {
    // A reload loads the draft: the decisions are gone, the review is the current step, the summary is not shown.
    const fixture = await setup({ rascunho: 'draft-1' }, draft([item('a'), item('b')]));
    const root = element(fixture);
    expect(stepStates(root)[1]).toMatchObject({ label: 'Revise os lançamentos', current: true });
    expect(root.querySelector('.summary-list')).toBeNull();
    expect(root.querySelector('.summary-total')).toBeNull();
  });
});
