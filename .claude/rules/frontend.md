---
paths:
  - "prueba/src/frontend/**"
  - "prueba/tests/frontend/**"
---
# Angular

```
src/app/
  core/        # API errors, login, layout
  shared/      # reusable UI without business logic
  api/         # types generated from the contract, never edited
  features/    # quotes, policies
```

- Features are lazy loaded and never import each other. `shared` imports neither `core` nor `features`.
- Pages load data and handle actions. Other components only have inputs and outputs.
- Standalone components, signals, typed forms. RxJS only for streams. No state library.
- Never calculate a premium in the browser. Amounts are strings: only format them.
- One interceptor adds the token: [`security.md`](security.md).
- Map error codes to messages in one place. Field errors appear next to the field.
- Every page handles loading, empty, error and data.
- Search is debounced, cancels the previous request and keeps filters in the URL.
- Disable a running action. Retries reuse its `Idempotency-Key`.
- `type` for unions, `interface` for component contracts, classes only for components and services. No `any`, no enums.
- Forms have labels, errors are announced, everything works with the keyboard.
