import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';

import { DailyPulseChartComponent } from './daily-pulse-chart.component';

describe('DailyPulseChartComponent', () => {
  it('renderiza o pulso com barras de entrada/saída e rótulo do dia 31 sem corte no eixo', () => {
    TestBed.configureTestingModule({
      imports: [DailyPulseChartComponent],
    });

    const fixture = TestBed.createComponent(DailyPulseChartComponent);
    fixture.componentRef.setInput('referenceMonth', '2026-12');
    fixture.componentRef.setInput('monthLabel', 'Dezembro de 2026');
    fixture.componentRef.setInput('totalIncome', 6050);
    fixture.componentRef.setInput('totalExpenses', 2323.15);
    fixture.componentRef.setInput('points', [
      { day: 5, income: 5200, expense: 1180 },
      { day: 29, income: 0, expense: 823.15 },
    ]);
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    const mobileSvg = host.querySelector('svg.pulse.m');
    const desktopSvg = host.querySelector('svg.pulse.d');

    expect(mobileSvg?.getAttribute('viewBox')).toBe('-7 0 382 182');
    expect(desktopSvg?.getAttribute('viewBox')).toBe('0 0 1040 183');
    expect(mobileSvg?.querySelectorAll('rect.up').length).toBe(1);
    expect(mobileSvg?.querySelectorAll('rect.dn').length).toBe(2);

    const tickTexts = [...(mobileSvg?.querySelectorAll('text.tick') ?? [])].map((el) =>
      el.textContent?.trim(),
    );
    expect(tickTexts).toContain('1');
    expect(tickTexts).toContain('31');
  });

  it('exibe mensagem neutra quando não há movimentações no mês', () => {
    TestBed.configureTestingModule({
      imports: [DailyPulseChartComponent],
    });

    const fixture = TestBed.createComponent(DailyPulseChartComponent);
    fixture.componentRef.setInput('referenceMonth', '2026-02');
    fixture.componentRef.setInput('monthLabel', 'Fevereiro de 2026');
    fixture.componentRef.setInput('points', []);
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('.pulso-note')?.textContent).toContain(
      'Ainda sem movimentações diárias registradas em Fevereiro de 2026',
    );
    const tickTexts = [...(host.querySelectorAll('svg.pulse.m text.tick') ?? [])].map((el) =>
      el.textContent?.trim(),
    );
    expect(tickTexts).toContain('28');
  });
});
