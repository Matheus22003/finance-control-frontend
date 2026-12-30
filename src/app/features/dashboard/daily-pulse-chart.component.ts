import { CurrencyPipe } from '@angular/common';
import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  viewChildren,
} from '@angular/core';

import { DailyPulsePoint } from '../../core/api/finance-control-api.service';

interface PulseBar {
  day: number;
  xDesktop: number;
  xMobile: number;
  upDesktopH: number;
  dnDesktopH: number;
  upMobileH: number;
  dnMobileH: number;
  income: number;
  expense: number;
}

interface PulseTick {
  label: string;
  xDesktop: number;
  xMobile: number;
  isToday: boolean;
}

@Component({
  selector: 'app-daily-pulse-chart',
  imports: [CurrencyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="pulso surface-card" aria-labelledby="pulso-heading">
      <header class="pulso-head">
        <div>
          <h2 id="pulso-heading">Pulso de {{ monthLabel() }}</h2>
          <p>Escala em raiz quadrada</p>
        </div>
        <ul class="pulso-legend">
          <li>
            <span class="key up" aria-hidden="true"></span>
            Entradas <b>{{ totalIncome() | currency: 'BRL' }}</b>
          </li>
          <li>
            <span class="key dn" aria-hidden="true"></span>
            Saídas <b>{{ totalExpenses() | currency: 'BRL' }}</b>
          </li>
          @if (todayDay(); as today) {
            <li class="today-legend">
              <span class="key td" aria-hidden="true"></span>
              Hoje, dia {{ today }}
            </li>
          }
        </ul>
      </header>

      <svg
        #pulseSvg
        class="pulse m"
        viewBox="-7 0 382 182"
        role="img"
        [attr.aria-label]="ariaSummary()"
      >
        @if (todayXMobile(); as tx) {
          <rect class="today" [attr.x]="tx - 5" y="6" width="10" height="140" rx="10" />
        }
        <line class="zero" x1="2" y1="94" x2="356" y2="94" />
        @for (bar of bars(); track bar.day) {
          @if (bar.upMobileH > 0) {
            <rect
              class="up"
              [attr.x]="bar.xMobile - 4"
              [attr.y]="94 - bar.upMobileH"
              width="8"
              [attr.height]="bar.upMobileH"
              rx="4"
            />
          }
          @if (bar.dnMobileH > 0) {
            <rect
              class="dn"
              [attr.x]="bar.xMobile - 4"
              y="94"
              width="8"
              [attr.height]="bar.dnMobileH"
              rx="4"
            />
          }
        }
        <g class="x">
          @for (tick of mobileTicks(); track tick.label) {
            <text
              class="tick"
              [class.is-today]="tick.isToday"
              [attr.x]="tick.xMobile"
              y="170"
              text-anchor="middle"
            >
              {{ tick.label }}
            </text>
          }
        </g>
      </svg>

      <svg
        #pulseSvg
        class="pulse d"
        viewBox="0 0 1040 183"
        role="img"
        [attr.aria-label]="ariaSummary()"
      >
        @if (todayXDesktop(); as tx) {
          <rect class="today" [attr.x]="tx - 14.75" y="6" width="29.5" height="142" rx="10" />
        }
        @for (gx of guideLines(); track gx) {
          <line class="guide" [attr.x1]="gx" y1="16" [attr.x2]="gx" y2="149" />
        }
        <line class="zero" x1="2" y1="92" x2="1036" y2="92" />
        @for (bar of bars(); track bar.day) {
          @if (bar.upDesktopH > 0) {
            <rect
              class="up"
              [attr.x]="bar.xDesktop - 9"
              [attr.y]="92 - bar.upDesktopH"
              width="18"
              [attr.height]="bar.upDesktopH"
              rx="4"
            />
          }
          @if (bar.dnDesktopH > 0) {
            <rect
              class="dn"
              [attr.x]="bar.xDesktop - 9"
              y="92"
              width="18"
              [attr.height]="bar.dnDesktopH"
              rx="4"
            />
          }
        }
        <g class="x">
          @for (tick of ticks(); track tick.label) {
            <text
              class="tick"
              [class.is-today]="tick.isToday"
              [attr.x]="tick.xDesktop"
              y="174"
              text-anchor="middle"
            >
              {{ tick.label }}
            </text>
          }
        </g>
      </svg>

      <p class="pulso-note">
        @if (bars().length > 0) {
          Entradas sobem em verde e saídas descem em coral, proporcionais à raiz quadrada de cada dia.
        } @else {
          Ainda sem movimentações diárias registradas em {{ monthLabel() }}.
        }
      </p>
    </section>
  `,
  styles: `
    .pulso {
      padding: 20px 24px 16px;
      margin-bottom: 20px;
    }

    .pulso-head {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px 16px;
      margin-bottom: 12px;
    }

    .pulso-head h2 {
      margin: 0;
      font-size: 1.08rem;
      font-weight: 700;
      letter-spacing: -0.02em;
    }

    .pulso-head p {
      margin: 2px 0 0;
      color: var(--text-secondary);
      font-size: 0.82rem;
    }

    .pulso-legend {
      display: flex;
      flex-wrap: wrap;
      gap: 8px 22px;
      margin: 0;
      padding: 0;
      list-style: none;
      color: var(--text-secondary);
      font-size: 0.84rem;
    }

    .pulso-legend li {
      display: inline-flex;
      align-items: center;
      gap: 7px;
    }

    .pulso-legend b {
      color: var(--text-primary);
      font-weight: 650;
    }

    .pulso-legend .today-legend {
      color: var(--action-link);
      font-weight: 600;
    }

    .key {
      width: 10px;
      height: 10px;
      border-radius: 2px;
      flex: none;
    }

    .key.up {
      background: var(--status-positive);
    }

    .key.dn {
      background: var(--status-negative);
    }

    .key.td {
      background: var(--pulse-today);
      border: 1px solid var(--focus-ring);
    }

    .pulse {
      display: block;
      width: 100%;
      height: auto;
    }

    .pulse.m {
      display: none;
    }

    .pulse text {
      fill: var(--text-secondary);
      font-size: var(--axis, 13px);
      font-weight: 500;
    }

    .pulse .tick.is-today {
      fill: var(--action-link);
      font-weight: 750;
    }

    .pulse .guide {
      stroke: var(--border-subtle);
      stroke-dasharray: 3 5;
      stroke-width: 1;
    }

    .pulse .zero {
      stroke: var(--border-strong);
      stroke-width: 1;
      opacity: 0.65;
    }

    .pulse .today {
      fill: var(--pulse-today);
      stroke: var(--focus-ring);
      stroke-width: 1.5;
    }

    .pulse .up {
      fill: var(--status-positive);
    }

    .pulse .dn {
      fill: var(--status-negative);
    }

    @media (prefers-reduced-motion: no-preference) {
      .pulse .up,
      .pulse .dn {
        transform-box: fill-box;
        animation: pulse-grow 420ms cubic-bezier(0.16, 1, 0.3, 1) both;
      }

      .pulse .up {
        transform-origin: center bottom;
      }

      .pulse .dn {
        transform-origin: center top;
      }

      @keyframes pulse-grow {
        from {
          transform: scaleY(0);
        }
        to {
          transform: scaleY(1);
        }
      }
    }

    .pulso-note {
      margin: 10px 0 0;
      padding-top: 12px;
      border-top: 1px solid var(--border-subtle);
      color: var(--text-secondary);
      font-size: 0.84rem;
    }

    @media (max-width: 624px) {
      .pulso {
        padding: 16px;
      }

      .pulse.d {
        display: none;
      }

      .pulse.m {
        display: block;
      }
    }
  `,
})
export class DailyPulseChartComponent implements AfterViewInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly svgs = viewChildren<ElementRef<SVGSVGElement>>('pulseSvg');

  readonly points = input<DailyPulsePoint[]>([]);
  readonly referenceMonth = input.required<string>();
  readonly monthLabel = input.required<string>();
  readonly totalIncome = input<number>(0);
  readonly totalExpenses = input<number>(0);

  protected readonly daysInMonth = computed(() => {
    const [year, month] = this.referenceMonth().split('-').map(Number);
    if (!Number.isInteger(year) || !Number.isInteger(month)) return 31;
    return new Date(year, month, 0).getDate();
  });

  protected readonly todayDay = computed(() => {
    const now = new Date();
    const current = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    return current === this.referenceMonth() ? now.getDate() : null;
  });

  protected readonly bars = computed<PulseBar[]>(() => {
    const items = this.points();
    const maxVal = Math.max(1, ...items.flatMap((p) => [p.income, p.expense]));
    const maxSqrt = Math.sqrt(maxVal);
    const totalDays = this.daysInMonth();

    return items
      .filter((p) => p.day >= 1 && p.day <= totalDays && (p.income > 0 || p.expense > 0))
      .map((p) => ({
        day: p.day,
        xDesktop: this.dayToXDesktop(p.day, totalDays),
        xMobile: this.dayToXMobile(p.day, totalDays),
        upDesktopH: p.income > 0 ? Math.max(8, (Math.sqrt(p.income) / maxSqrt) * 80) : 0,
        dnDesktopH: p.expense > 0 ? Math.max(8, (Math.sqrt(p.expense) / maxSqrt) * 52) : 0,
        upMobileH: p.income > 0 ? Math.max(8, (Math.sqrt(p.income) / maxSqrt) * 70) : 0,
        dnMobileH: p.expense > 0 ? Math.max(8, (Math.sqrt(p.expense) / maxSqrt) * 46) : 0,
        income: p.income,
        expense: p.expense,
      }));
  });

  protected readonly mobileTicks = computed<PulseTick[]>(() => {
    const totalDays = this.daysInMonth();
    const today = this.todayDay();
    const unique = [...new Set([1, 5, 10, 15, 20, 25, totalDays])].sort((a, b) => a - b);
    return unique.map((day) => ({
      label: String(day),
      xDesktop: this.dayToXDesktop(day, totalDays),
      xMobile: this.dayToXMobile(day, totalDays),
      isToday: today === day,
    }));
  });

  protected readonly ticks = computed<PulseTick[]>(() => {
    const totalDays = this.daysInMonth();
    const today = this.todayDay();
    const baseDays = [1, 5, 10, 15, 20, 25];
    if (today && !baseDays.includes(today) && today < totalDays && totalDays - today >= 2) {
      baseDays.push(today);
    } else if (totalDays >= 30 && !baseDays.includes(29) && (!today || today !== 29)) {
      baseDays.push(29);
    }
    baseDays.push(totalDays);
    const unique = [...new Set(baseDays)].sort((a, b) => a - b);
    return unique.map((day) => ({
      label: String(day),
      xDesktop: this.dayToXDesktop(day, totalDays),
      xMobile: this.dayToXMobile(day, totalDays),
      isToday: today === day,
    }));
  });

  protected readonly guideLines = computed(() =>
    [5, 10, 15, 20, 25].map((day) => this.dayToXDesktop(day, this.daysInMonth())),
  );

  protected readonly todayXDesktop = computed(() => {
    const today = this.todayDay();
    return today ? this.dayToXDesktop(today, this.daysInMonth()) : null;
  });

  protected readonly todayXMobile = computed(() => {
    const today = this.todayDay();
    return today ? this.dayToXMobile(today, this.daysInMonth()) : null;
  });

  protected readonly ariaSummary = computed(
    () =>
      `Pulso diário de ${this.monthLabel()}: entradas para cima nos dias de receita e saídas para baixo nos dias de despesa.`,
  );

  ngAfterViewInit(): void {
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      for (const { target, contentRect } of entries) {
        const svg = target as SVGSVGElement;
        if (contentRect.width > 0 && svg.viewBox?.baseVal?.width) {
          svg.style.setProperty('--axis', `${(13 * svg.viewBox.baseVal.width) / contentRect.width}px`);
        }
      }
    });
    for (const ref of this.svgs()) observer.observe(ref.nativeElement);
    this.destroyRef.onDestroy(() => observer.disconnect());
  }

  private dayToXDesktop(day: number, totalDays: number): number {
    if (totalDays <= 1) return 16.8;
    return +(16.8 + ((day - 1) / (totalDays - 1)) * (1023.2 - 16.8)).toFixed(1);
  }

  private dayToXMobile(day: number, totalDays: number): number {
    if (totalDays <= 1) return 10;
    return +(10 + ((day - 1) / (totalDays - 1)) * (352 - 10)).toFixed(1);
  }
}
