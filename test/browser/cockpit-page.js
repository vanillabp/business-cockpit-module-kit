// A small cockpit made of the reference host, to run the conformance test against. It shows the
// page of one user task: ?module=react-module picks the module, ?areas=body,actions gives it areas.
// It follows history.pushState and popstate the way the router of a cockpit does, so the
// conformance test can move to another user task without loading the page again.

import { BcRefusedError, createModuleHost } from '@vanillabp/bc-module-host';

const query = () => new URLSearchParams(location.search);
const page = document.getElementById('page');

const host = createModuleHost({
  modules: ['react-module', 'vue-module', 'angular-module', 'second-angular-module'].map((id) => ({ id, uri: `/wm/${id}` })),
  areas: query().get('areas')?.split(',').filter(Boolean) ?? [],
  properties: { language: 'en', currentUser: { id: 'anna' } },
  actions: {
    'userTask.claim': () => { if (query().has('refuse')) throw new BcRefusedError(409, 'somebody else has it'); },
    'cockpit.showNotification': () => {},
  },
});

let shown;

/** Takes the user task of the last address away and shows the one the address asks for. */
async function render() {
  (await shown)?.remove();
  page.replaceChildren();
  for (const area of host.areas) {
    const slot = document.createElement('div');
    slot.dataset.bcArea = area;
    page.append(slot);
  }
  shown = host.showUserTask(query().get('module'), { id: '4711', title: { en: 'Confirm ride 4711', de: 'Fahrt bestätigen 4711' }, bpmnProcessId: 'TaxiRide', taskDefinition: 'confirmRide' }, page);
}

addEventListener('popstate', render);
render();
