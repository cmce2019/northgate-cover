---
name: change-api
description: Change an endpoint, a payload or an error code of the REST API. Use before touching a controller, a request, a response or a call of the frontend.
---
# Change the API

The contract comes before the code on either side.

1. Change `prueba/especificacion/openapi.yaml`: path, fields, limits and error codes, with the requirement in the summary.
2. Generate the types of the frontend, and never edit them by hand:

   ```bash
   (cd prueba/src/frontend && npm ci && npm run api:generate)
   ```

3. Commit both. Then write the failing test, the backend and the page.
4. Check: `/test frontend` fails if the types do not match the contract. The acceptance tests of the backend compare the answers.

- A new error code needs its message in the one place of the frontend that translates codes.
- Amounts are strings, and dates have no time. Never calculate a premium in the browser.
- Do not break who already uses the API: add an optional field, do not rename or remove one.
