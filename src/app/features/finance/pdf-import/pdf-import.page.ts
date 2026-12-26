import { CurrencyPipe, DatePipe, Location } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { catchError, finalize, map, Observable, throwError } from 'rxjs';

import {
  Decision,
  ImportChoice,
  ImportDraft,
  ImportItem,
  ImportMatch,
  PdfImportApi,
  PdfKind,
} from './pdf-import-api.service';
import { pdfImportReadFailureMessage } from './pdf-import-error';

type ImportStage = 'choose' | 'review' | 'confirm' | 'done' | 'resume';

interface ImportStep {
  key: 'document' | 'review' | 'confirm';
  number: number;
  label: string;
  done: boolean;
  current: boolean;
}

@Component({
  imports: [CurrencyPipe, DatePipe, FormsModule, RouterLink],
  templateUrl: './pdf-import.page.html',
  styleUrl: './pdf-import.page.scss',
})
export class PdfImportPage {
  private readonly api = inject(PdfImportApi);
  private readonly location = inject(Location);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly draftId = signal(
    inject(ActivatedRoute).snapshot.queryParamMap.get('rascunho'),
  );
  protected readonly draft = signal<ImportDraft | null>(null);
  protected readonly busy = signal('');
  protected readonly error = signal('');
  protected readonly summary = signal(false);
  protected readonly needsRefresh = signal(false);
  protected readonly editing = signal<ImportItem | null>(null);
  protected readonly affected = signal(new Set<string>());
  protected readonly decisions = signal(new Map<string, ImportChoice>());
  protected readonly choices = computed(() =>
    (this.draft()?.items ?? []).flatMap((item) => {
      const saved = this.decisions().get(item.id);
      if (saved) return [saved];
      return this.requiresChoice(item)
        ? []
        : [{ itemId: item.id, reviewToken: item.reviewToken, decision: 'IMPORT' as const }];
    }),
  );
  protected readonly pending = computed(
    () => (this.draft()?.items.length ?? 0) - this.choices().length,
  );
  protected readonly importCount = computed(
    () => this.choices().filter((choice) => choice.decision === 'IMPORT').length,
  );
  /** The items behind the total and the confirmation payload: same `choices()` source, only IMPORT. */
  protected readonly importLines = computed(() => {
    const items = new Map((this.draft()?.items ?? []).map((item) => [item.id, item]));
    return this.choices().flatMap((choice) => {
      const item = items.get(choice.itemId);
      return choice.decision === 'IMPORT' && item ? [item] : [];
    });
  });
  protected readonly skipCount = computed(
    () => this.choices().filter((choice) => choice.decision === 'SKIP').length,
  );
  /**
   * Net sum of the lines shown in the confirmation summary: the same `importLines()` (IMPORT choices only)
   * that become the confirmation payload, incomes added and expenses subtracted.
   */
  protected readonly importNetCents = computed(() =>
    this.importLines().reduce(
      (total, item) =>
        total + (item.entry.kind === 'INCOME' ? item.entry.amountCents : -item.entry.amountCents),
      0,
    ),
  );
  protected readonly importNetAbsolute = computed(() => Math.abs(this.importNetCents()));
  protected readonly importNetSign = computed(() =>
    this.importNetCents() > 0 ? '+' : this.importNetCents() < 0 ? '−' : '',
  );
  /** The one real position of the import flow; "retomar" and "concluída" are the two non-linear states. */
  protected readonly stage = computed<ImportStage>(() => {
    const draft = this.draft();
    if (!draft) return this.draftId() ? 'resume' : 'choose';
    if (draft.receipt) return 'done';
    return this.summary() ? 'confirm' : 'review';
  });
  protected readonly steps = computed<ImportStep[]>(() => {
    const steps: ImportStep[] = [
      { key: 'document', number: 1, label: 'Escolha o documento', done: false, current: false },
      { key: 'review', number: 2, label: 'Revise os lançamentos', done: false, current: false },
      { key: 'confirm', number: 3, label: 'Confirme a importação', done: false, current: false },
    ];
    switch (this.stage()) {
      case 'choose':
        steps[0].current = true;
        break;
      case 'resume':
        steps[0].done = true;
        steps[1].label = 'Retomar importação';
        steps[1].current = true;
        break;
      case 'review':
        steps[0].done = true;
        steps[1].current = true;
        break;
      case 'confirm':
        steps[0].done = true;
        steps[1].done = true;
        steps[2].current = true;
        break;
      case 'done':
        steps[0].done = true;
        steps[1].done = true;
        steps[2].done = true;
        steps[2].current = true;
        steps[2].label = 'Importação concluída';
        break;
    }
    return steps;
  });
  protected readonly reason: Record<ImportMatch['reason'], string> = {
    SAME_DATE_AMOUNT_DESCRIPTION: 'Mesma data, valor e descrição',
    SAME_DATE_AND_AMOUNT: 'Mesma data e valor',
    NEAR_DATE_AMOUNT_DESCRIPTION: 'Data próxima, mesmo valor e descrição',
  };

  protected file?: File;
  protected kind: PdfKind = 'STATEMENT';
  protected periodEnd = '';
  protected editDescription = '';
  protected editDate = '';
  protected editKind: 'INCOME' | 'EXPENSE' = 'EXPENSE';
  protected editAmount: number | null = null;

  constructor() {
    const id = this.draftId();
    if (id) this.reload(id);
  }

  protected selectFile(input: HTMLInputElement) {
    this.file = input.files?.[0];
    this.error.set('');
  }

  protected upload() {
    const file = this.file;
    if (this.busy() || !file) return;
    if (!/\.pdf$/i.test(file.name) || !file.size || file.size > 5 * 1024 * 1024) {
      this.error.set('Escolha um arquivo PDF de até 5 MiB.');
      return;
    }
    this.request('Lendo o PDF…', this.api.upload(file, this.kind, this.periodEnd), (draft) => {
      this.file = undefined;
      this.applyDraft(draft);
      this.focusStep();
    });
  }

  protected requiresChoice(item: ImportItem) {
    return item.matchCount > 0 || this.affected().has(item.id);
  }

  protected choose(item: ImportItem, decision: Decision) {
    this.decisions.update((choices) =>
      new Map(choices).set(item.id, {
        itemId: item.id,
        reviewToken: item.reviewToken,
        decision,
      }),
    );
  }

  protected startEdit(item: ImportItem) {
    this.editDescription = item.entry.description;
    this.editDate = item.entry.transactionDate;
    this.editKind = item.entry.kind;
    this.editAmount = item.entry.amountCents / 100;
    this.editing.set(item);
    this.focusStep('#import-edit-title');
  }

  protected closeEdit(item: ImportItem) {
    this.editing.set(null);
    this.focusStep('#edit-' + CSS.escape(item.id));
  }

  protected saveEdit() {
    const item = this.editing();
    const id = this.draftId();
    if (!item || !id || this.busy()) return;
    const amount = this.editAmount ?? 0;
    const amountCents = Math.round(amount * 100);
    const description = this.editDescription.trim();
    if (
      !description ||
      !this.editDate ||
      !Number.isSafeInteger(amountCents) ||
      amountCents < 1 ||
      Math.abs(amount * 100 - amountCents) > 0.000001
    ) {
      this.error.set(
        'Preencha a descrição, a data e um valor positivo com até duas casas decimais.',
      );
      return;
    }
    this.request(
      'Conferindo correspondências…',
      this.withConflictRecovery(
        id,
        this.api.edit(id, item, {
          kind: this.editKind,
          transactionDate: this.editDate,
          description,
          amountCents,
          category: this.editKind === 'EXPENSE' ? (item.entry.category ?? 'OTHER') : null,
        }),
      ),
      (draft) => {
        this.applyDraft(draft);
        this.closeEdit(item);
      },
    );
  }

  protected showSummary(show: boolean) {
    this.summary.set(show);
    this.focusStep();
  }

  protected confirm() {
    const draft = this.draft();
    if (!draft || !this.summary() || this.pending() || this.busy() || this.needsRefresh()) return;
    this.request(
      'Salvando lançamentos…',
      this.withConflictRecovery(
        draft.id,
        this.api
          .confirm(draft.id, this.choices())
          .pipe(
            map((receipt): ImportDraft => ({ ...draft, status: 'CONFIRMED', items: [], receipt })),
          ),
      ),
      (draft) => {
        this.applyDraft(draft);
        this.focusStep();
      },
      true,
    );
  }

  protected reload(id: string) {
    if (this.busy()) return;
    this.request('Consultando importação…', this.api.get(id), (draft) => {
      this.applyDraft(draft);
      this.focusStep();
    });
  }

  protected reset() {
    this.draft.set(null);
    this.draftId.set(null);
    this.decisions.set(new Map());
    this.affected.set(new Set());
    this.editing.set(null);
    this.summary.set(false);
    this.needsRefresh.set(false);
    this.error.set('');
    this.location.replaceState('/finance/importar');
    this.focusStep();
  }

  private applyDraft(draft: ImportDraft) {
    const previous = this.decisions();
    this.decisions.set(
      new Map(
        draft.items.flatMap((item) => {
          const choice = previous.get(item.id);
          return choice?.reviewToken === item.reviewToken ? [[item.id, choice] as const] : [];
        }),
      ),
    );
    this.draft.set(draft);
    this.draftId.set(draft.id);
    this.needsRefresh.set(false);
    this.summary.set(false);
    this.location.replaceState(
      '/finance/importar',
      new URLSearchParams({ rascunho: draft.id }).toString(),
    );
  }

  private withConflictRecovery(id: string, request: Observable<ImportDraft>) {
    return request.pipe(
      catchError((error: unknown) => {
        if (
          !(error instanceof HttpErrorResponse) ||
          error.status !== 409 ||
          error.error?.code !== 'IMPORT_REVIEW_CHANGED'
        )
          return throwError(() => error);
        this.needsRefresh.set(true);
        const ids: unknown = error.error.itemIds;
        if (Array.isArray(ids)) {
          const affected = new Set(ids.filter((item): item is string => typeof item === 'string'));
          this.affected.update((previous) => new Set([...previous, ...affected]));
          this.decisions.update(
            (previous) => new Map([...previous].filter(([key]) => !affected.has(key))),
          );
        }
        return this.api.get(id);
      }),
    );
  }

  private request(
    status: string,
    request: Observable<ImportDraft>,
    success: (draft: ImportDraft) => void,
    confirming = false,
  ) {
    this.error.set('');
    this.busy.set(status);
    request
      .pipe(
        takeUntilDestroyed(this.injector.get(DestroyRef)),
        finalize(() => this.busy.set('')),
      )
      .subscribe({
        next: (draft) => {
          const changed = this.needsRefresh();
          success(draft);
          if (changed && draft.status === 'REVIEW')
            this.error.set('O rascunho mudou. Confira as linhas com decisão pendente.');
        },
        error: (error: unknown) => {
          const http = error instanceof HttpErrorResponse ? error : null;
          if (http?.status === 404) {
            this.reset();
            this.error.set('Este rascunho expirou ou está indisponível. Envie o PDF novamente.');
          } else if (http?.status === 422) {
            this.error.set(this.readFailureMessage(http.error?.code));
          } else if (http?.status === 413) {
            this.error.set('O PDF ultrapassa o limite de 5 MiB.');
          } else if (http?.status === 429 || http?.error?.code === 'LEDGER_BUSY') {
            this.error.set('O serviço está ocupado. Tente novamente em instantes.');
          } else if (this.needsRefresh()) {
            this.error.set(
              'O rascunho mudou. Consulte a importação para carregar as decisões atualizadas.',
            );
          } else if (confirming) {
            this.error.set(
              'A confirmação ficou sem resposta. Consulte a importação ou tente confirmar novamente.',
            );
          } else {
            this.error.set('Não foi possível concluir esta etapa. Tente novamente.');
          }
        },
      });
  }

  private readFailureMessage(code: unknown): string {
    return pdfImportReadFailureMessage(code);
  }

  private focusStep(selector = '[data-import-step]') {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), {
      injector: this.injector,
    });
  }
}
