---
paths:
  - "prueba/src/frontend/**"
  - "prueba/tests/frontend/**"
---
# Angular

```
src/app/
  core/        # API error handling, login, layout
  shared/      # reusable UI without business logic
  api/         # client generated from the contract, never edited
  features/    # quotes, policies
```

- Features are lazy loaded and never import each other. `shared` imports from neither `core` nor
  `features`.
- Pages load data and handle actions. Presentational components only use inputs and outputs.
- Standalone components, signals for state, typed reactive forms. RxJS only for streams such as search.
  No state library.
- Never calculate a premium in the browser. Show what the API returns.
- Amounts arrive as strings. Format them for display, never do arithmetic with them.
- Login follows `security.md`. One HTTP interceptor adds the token.
- Map API error codes to messages in one place. Field errors appear next to their field.
- Every page handles four states: loading, empty, error and data.
- Search is debounced, cancels the previous request and keeps its filters in the URL.
- Disable an action while it runs. Retries reuse the same `Idempotency-Key`.
- Use `type` for unions and generated shapes, `interface` for component contracts, classes only for
  Angular components and services. No `any`, no enums: use string unions.
- Forms have labels, errors are announced and everything works with the keyboard.
