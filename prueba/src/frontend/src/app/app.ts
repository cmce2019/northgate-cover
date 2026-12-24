import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Navigation } from './core/layout/navigation';

@Component({
  selector: 'app-root',
  imports: [Navigation, RouterOutlet],
  template: '<app-navigation /><router-outlet />',
})
export class App {}
