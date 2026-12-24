import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Navigation } from './core/layout/navigation';
import { ServiceStatus } from './core/layout/service-status';

@Component({
  selector: 'app-root',
  imports: [Navigation, RouterOutlet, ServiceStatus],
  template: '<app-navigation /><router-outlet /><footer><app-service-status /></footer>',
})
export class App {}
