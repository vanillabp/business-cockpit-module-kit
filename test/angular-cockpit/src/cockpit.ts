// A small cockpit written in Angular. It draws the parts of the workflow modules with the reference
// host, the way a generated Angular cockpit does, and takes the same query as the cockpit made of
// the reference host in test/browser/cockpit-page.js:
//
// - ?module=angular-module shows the page of one user task, ?areas=body,actions gives it areas, and
//   ?refuse makes the cockpit refuse a claim.
// - ?modules=angular-module,second-angular-module shows the user tasks of several modules side by
//   side, each as the area all.
//
// It follows history.pushState and popstate the way the router of a cockpit does, so a test can
// move to another user task without loading the page again.

import { type AfterViewInit, Component, type DoCheck, type ElementRef, type OnDestroy, ViewEncapsulation, signal, viewChild } from '@angular/core';
import { BcRefusedError, type DrawnPart, createModuleHost } from '@vanillabp/bc-module-host';

/** What the browser test reads from the cockpit. */
interface CockpitProbe {
  /** How often Angular checked the view of the cockpit. */
  checks: number;
  /** Whether zone.js runs in the page. */
  zone: boolean;
}

declare global {
  interface Window {
    bcCockpit: CockpitProbe;
  }
}

window.bcCockpit = { checks: 0, zone: typeof (globalThis as { Zone?: unknown }).Zone !== 'undefined' };

const userTask = (id: string) => ({ id, title: { en: `Confirm ride ${id}`, de: `Fahrt bestätigen ${id}` }, bpmnProcessId: 'TaxiRide', taskDefinition: 'confirmRide' });

@Component({
  selector: 'bc-cockpit',
  // A style of the whole page, as a cockpit has. It must not reach into the shadow root of a module.
  encapsulation: ViewEncapsulation.None,
  styles: ['p, button { color: rgb(0, 0, 255); }'],
  template: `
    <p data-test="cockpit-notifications">{{ notifications() }}</p>
    <main #page></main>
  `,
})
export class Cockpit implements AfterViewInit, DoCheck, OnDestroy {
  /** How many notifications the modules asked for. The cockpit shows the number. */
  readonly notifications = signal(0);
  private readonly page = viewChild.required<ElementRef<HTMLElement>>('page');
  private parts: DrawnPart[] = [];
  private readonly onPopState = () => this.render();

  private readonly host = createModuleHost({
    modules: ['react-module', 'vue-module', 'angular-module', 'second-angular-module'].map((id) => ({ id, uri: `/wm/${id}` })),
    areas: this.query().get('areas')?.split(',').filter(Boolean) ?? [],
    properties: { language: 'en', currentUser: { id: 'anna' } },
    actions: {
      'userTask.claim': () => {
        if (this.query().has('refuse')) throw new BcRefusedError(409, 'somebody else has it');
      },
      'cockpit.showNotification': () => this.notifications.update((count) => count + 1),
    },
  });

  ngAfterViewInit(): void {
    window.addEventListener('popstate', this.onPopState);
    this.render();
  }

  ngDoCheck(): void {
    window.bcCockpit.checks += 1;
  }

  ngOnDestroy(): void {
    window.removeEventListener('popstate', this.onPopState);
  }

  private query(): URLSearchParams {
    return new URLSearchParams(location.search);
  }

  /** Takes the parts of the last page away and draws those the address asks for. */
  private async render(): Promise<void> {
    for (const part of this.parts) part.remove();
    this.parts = [];
    const page = this.page().nativeElement;
    page.replaceChildren();
    const query = this.query();
    const sideBySide = query.get('modules')?.split(',').filter(Boolean);
    const shown = sideBySide ?? [query.get('module') ?? ''];
    const drawn = await Promise.all(shown.map((moduleId, index) => {
      const container = document.createElement('section');
      container.dataset['module'] = moduleId;
      if (!sideBySide) {
        for (const area of this.host.areas) {
          const slot = document.createElement('div');
          slot.dataset['bcArea'] = area;
          container.append(slot);
        }
      }
      page.append(container);
      return this.host.showUserTask(moduleId, userTask(String(4711 + index)), container);
    }));
    this.parts = drawn.filter((part): part is DrawnPart => part !== undefined);
  }
}
