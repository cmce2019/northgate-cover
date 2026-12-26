import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter } from '@angular/router';
import { routes } from './app.routes';
import { apiErrorInterceptor } from './core/errors/api-error';
import { provideLogin } from './core/login/session';
import { tokenInterceptor } from './core/login/token-interceptor';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    // After the one of the errors: an error of the token reaches the page as one of the API.
    provideHttpClient(withInterceptors([apiErrorInterceptor, tokenInterceptor])),
    provideLogin(),
  ],
};
