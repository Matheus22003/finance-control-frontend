import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';

export type PdfKind = 'STATEMENT' | 'CARD_BILL';
export type Decision = 'IMPORT' | 'SKIP';

export interface ImportEntry {
  kind: 'INCOME' | 'EXPENSE';
  transactionDate: string;
  description: string;
  amountCents: number;
  category: string | null;
}

export interface ImportMatch {
  id: string;
  source: 'EXISTING' | 'BATCH';
  reason: 'SAME_DATE_AMOUNT_DESCRIPTION' | 'SAME_DATE_AND_AMOUNT' | 'NEAR_DATE_AMOUNT_DESCRIPTION';
  entry: ImportEntry;
}

export interface ImportItem {
  id: string;
  entry: ImportEntry;
  reviewToken: string;
  matchCount: number;
  matches: ImportMatch[];
}

export interface ImportDraft {
  id: string;
  documentKind: PdfKind;
  status: 'REVIEW' | 'CONFIRMED';
  expiresAt: string | null;
  unparsedRows: number;
  items: ImportItem[];
  receipt: {
    confirmedAt: string;
    saved: { itemId: string; transactionId: string; kind: ImportEntry['kind'] }[];
    skippedCount: number;
  } | null;
}

export interface ImportChoice {
  itemId: string;
  reviewToken: string;
  decision: Decision;
}

@Injectable({ providedIn: 'root' })
export class PdfImportApi {
  private readonly http = inject(HttpClient);
  private readonly path = '/api/v1/finance/imports';

  upload(file: File, kind: PdfKind, periodEnd: string) {
    return this.http.post<ImportDraft>(this.path, file, {
      headers: { 'Content-Type': 'application/pdf' },
      params: periodEnd ? { kind, periodEnd } : { kind },
    });
  }

  get(id: string) {
    return this.http.get<ImportDraft>(this.draftPath(id));
  }

  edit(id: string, item: ImportItem, entry: ImportEntry) {
    return this.http.put<ImportDraft>(
      this.draftPath(id) + '/items/' + encodeURIComponent(item.id),
      {
        reviewToken: item.reviewToken,
        entry,
      },
    );
  }

  confirm(id: string, choices: ImportChoice[]) {
    return this.http.post<NonNullable<ImportDraft['receipt']>>(this.draftPath(id) + '/confirm', {
      choices,
    });
  }

  private draftPath(id: string) {
    return this.path + '/' + encodeURIComponent(id);
  }
}
