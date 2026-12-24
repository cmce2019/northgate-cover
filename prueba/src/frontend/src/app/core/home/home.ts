import { Component } from '@angular/core';
import { ServiceStatus } from '../layout/service-status';

@Component({
  selector: 'app-home',
  imports: [ServiceStatus],
  template: `
    <main>
      <h1>Northgate Cover</h1>
      <app-service-status />
    </main>
  `,
})
export class Home {}
