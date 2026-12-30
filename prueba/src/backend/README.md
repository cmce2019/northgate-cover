# The backend

The Java API, one Maven project for each layer: [design](../../especificacion/hld.md), [how to run it](../README.md#how-to-run-the-tests). This file is about its logs.

## Logs

From the root folder, with the application started, this copies the log of all API containers into `logs/applog.txt`:

```sh
./logs.sh
```



| To see | Command |
|---|---|
| Changes of quotes and policies | `grep '"event":"transaction"' logs/applog.txt` |
| One request | `grep '<correlationId>' logs/applog.txt` |
| Requests with `403` | `grep '"event":"request".*"status":403' logs/applog.txt` |

The 5 slowest requests:

```sh
grep '"event":"request"' logs/applog.txt | sed -n 's/.*"durationMs":\([0-9]*\).*/\1 &/p' | sort -rn | head -5
```

| `outcome` of a change | Meaning |
|---|---|
| `COMMITTED` | Saved |
| `ROLLED_BACK` | Not saved |
| `UNKNOWN` | The commit failed: it may be stored |

- Requests that Nginx refuses, such as `429`, are only in the log of the container `web`.
- A replaced container takes its log with it.
