// The cockpit with zone.js. Angular notices changes through zone.js, as many Angular applications
// still do. zone.js itself is loaded as a polyfill, see angular.json. The build `zoneless` puts
// src/zoneless/change-detection.ts in the place of this file.

import { provideZoneChangeDetection } from '@angular/core';

export const changeDetection = provideZoneChangeDetection({ eventCoalescing: true });
