// The cockpit without zone.js, the way a generated Angular cockpit runs. Signals and the events of
// a template tell Angular when to draw again.

import { provideZonelessChangeDetection } from '@angular/core';

export const changeDetection = provideZonelessChangeDetection();
