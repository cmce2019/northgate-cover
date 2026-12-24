# ADR-010: One Maven project for each layer

**Status:** accepted on 2026-12-24, built in S21. Changes how ADR-001 is laid out, not its decision: still one deployable, with the modules `quoting`, `policy` and `rating`.

## Context

The backend is one Maven project, with a folder for each module and the layers inside. Only a test stops the domain from using Spring or the database. The person who delivers knows Clean Architecture with one project per layer, and will
maintain and explain this code.

## Decision

| Project | Content | May use |
|---|---|---|
| `domain` | `shared`, and `domain` and `api` of each module | Only Java |
| `application` | Use cases and query ports | `domain` |
| `persistence` | JPA, SQL and the migrations | `application`, `domain` |
| `presentation` | Controllers, payloads, filters and the error format | `application`, `domain` |
| `bootstrap` | The start of the application, its configuration and the adapters without another home, such as the clock and the ids | All |

Inside each project the code is grouped by module, and inside each module by what a class is: `model`, `error`, `repository`, `usecase`, `controller` and a few more. The complete list is in S21, and a test checks it. There is no `helpers` or `utils`.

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
