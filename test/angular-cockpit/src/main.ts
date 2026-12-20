// Starts the cockpit. src/zone/change-detection.ts decides whether it runs with zone.js or without.

import { bootstrapApplication } from '@angular/platform-browser';
import { Cockpit } from './cockpit';
import { changeDetection } from './zone/change-detection';

bootstrapApplication(Cockpit, { providers: [changeDetection] }).catch((error: unknown) => console.error(error));
