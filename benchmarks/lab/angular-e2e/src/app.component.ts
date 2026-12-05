import { ChangeDetectionStrategy, Component } from '@angular/core'
import { ComposableScrollBenchComponent } from './composable-scroll.component'
import { LiveTicksSubBenchComponent } from './live-ticks-sub.component'
import { Resize100cBenchComponent } from './resize-100c.component'
import { ScrollFlexBenchComponent } from './scroll-flex.component'
import { parseParams } from './shared'

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    ScrollFlexBenchComponent,
    Resize100cBenchComponent,
    ComposableScrollBenchComponent,
    LiveTicksSubBenchComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (params.scenario === 'resize_100c_std') {
      <ng60-resize-100c mode="std" />
    } @else if (params.scenario === 'resize_100c_sub') {
      <ng60-resize-100c mode="sub" />
    } @else if (params.scenario === 'composable_scroll') {
      <ng60-composable-scroll />
    } @else if (params.scenario === 'live_ticks_sub') {
      <ng60-live-ticks-sub [controlled]="params.controlled" />
    } @else {
      <ng60-scroll-flex />
    }
  `,
})
export class AppComponent {
  readonly params = parseParams()
}
