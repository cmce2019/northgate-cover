# ADR-010: One Maven project for each layer

**Status:** accepted on 2026-12-24, built in S21. Changes how ADR-001 is laid out, not its decision: still one deployable, with the modules `quoting`, `policy` and `rating`.

## Context

The backend is one Maven project, with a folder for each module and the layers inside. Only a test stops the domain from using Spring or the database. The person who delivers knows Clean Architecture with one project per layer, and will
maintain and explain this code.

## Decision

| Project | Content | May use |
|---|---|---|
| `domain` | `shared`, and `domain` and `api` of each module | Only Java |
| `application` | The services: one class for each action, and the interfaces they need | `domain` |
| `infrastructure` | What several projects share and is not business: settings, clock, ids, the current agent | `application`, `domain` |
| `persistence` | JPA and SQL | `application`, `domain`, `infrastructure` |
| `migrations` | The SQL files of Flyway and what runs them, nothing else | None of ours |
| `presentation` | Controllers, payloads, filters and the error format | `application`, `domain`, `infrastructure` |
| `bootstrap` | The start of the application. It joins the parts | All |

Inside each project the code is grouped by module, and inside each module by what a class is: `model`, `error`, `repository`, `service`, `controller` and a few more. The complete list is in S21, and a test checks it. There is no `helpers` or `utils`.

## Changed on 2026-12-26, built in S37

- **A folder does not repeat the layer of its project.** `domain/…/policy/model`, not `domain/…/policy/domain/model`. The public package of a module is `contract`: `api` was read as the REST API.
- **All Java tests are one more project,** `prueba/tests/pom.xml`, with the folders `unit`, `integration` and `architecture`. No project of the application has tests or a library for them. It is built only when the folder exists, so the image needs only `prueba/src/backend`.
- **Cost:** ArchUnit no longer sees the layer in one part of the package, but in a list of folder names. A test of the files keeps each name in its project.
- **Rejected:** tests beside the code of each project, as Maven does by default. The person who delivers found six places with tests too many to explain.

## Rejected

| Option | Why |
|---|---|
| Layers without modules inside | About 50 files of three areas in one folder, and nothing stops one area from using the tables of another |
| One project for each module and layer | More than ten projects for one team |
| All the classes of a layer in one folder | Up to 27 files together, with rules, errors and repositories mixed |
| An `integration` project now | There is no external system. It is added with the first one |

## Consequences

- The compiler checks the direction of the layers: the domain cannot see Spring, and a controller cannot see JPA.
- The compiler does **not** check the limits between modules inside a layer. ArchUnit still does (ARC-3), and keeps every other rule.
- Some classes that only their own folder could use become public inside their project. The projects and ArchUnit limit who can use them.
- A change of one feature touches several projects, and the build has more files to maintain.

## Reconsider when

Teams own different modules. Then a project for each module is better.
