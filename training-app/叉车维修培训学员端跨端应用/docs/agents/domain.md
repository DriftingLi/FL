# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

## Glossary filename: canonical is `CONTEXT.md`; `GLOSSARY.md` is only the upstream's new name (ruling 2026-12-10)

Upstream Matt skills renamed the glossary's canonical file to `GLOSSARY.md` as of bundled `v1.3.0`: `setup-matt-pocock-skills` now treats `CONTEXT.md` / `CONTEXT-MAP.md` as **legacy** (it offers `git mv`), and `domain-modeling` / `grill-with-docs` / `codebase-design` look the glossary up by `GLOSSARY.md` — with `domain-modeling` saying "create one lazily" when it is missing. This repo's active bundled layer is `v1.3.2` (27 skills), so skill bodies say `GLOSSARY.md`.

**Ruling: no rename, and never create a `GLOSSARY.md` here.** Wherever a skill body says `GLOSSARY.md`, read it as `CONTEXT.md` (a one-way alias: `GLOSSARY.md` is the upstream's new name, `CONTEXT.md` is this repo's source of truth; the reverse does not hold).

- **Never** create `GLOSSARY.md` / `GLOSSARY-MAP.md` in any directory. When `/domain-modeling` offers to create one lazily, answer "there is already a `CONTEXT.md`, edit that" — otherwise the repo grows a third glossary, and that is exactly the drift surface.
- **Check (measure every time)**: `git ls-files "*GLOSSARY.md"` must be **0 lines**; `git ls-files "*CONTEXT.md"` must be **2 lines** (root + mobile). The root twin of this ruling is the repo-root `docs/agents/domain.md` (not this file).
- **Why the rename is deferred**: 146 tracked files reference `CONTEXT.md` (measured: `git grep -l "CONTEXT\.md" | wc -l`), ADRs and historical handoff docs among them; per `docs/agents/multi-agent-git.md` ("historical facts are not rewritten"), those cannot be bulk-replaced ⇒ a real rename needs its own ticket and a file-by-file classification, not a ride-along.
- **Why not in the root `AGENTS.md`**: that file loads into every session, while this ruling only matters when a domain skill actually runs; `docs/agents/domain.md` is already the skills' documented entry point.

## Before exploring, read these

- **`CONTEXT.md`** at the repo root, or
- **`CONTEXT-MAP.md`** at the repo root if it exists: it points at one `CONTEXT.md` per context. Read each one relevant to the topic.
- **`docs/adr/`**: read ADRs that touch the area you're about to work in. In multi-context repos, also check `src/<context>/docs/adr/` for context-scoped decisions.

If any of these files don't exist, **proceed silently**. Don't flag their absence; don't suggest creating them upfront. The `/domain-modeling` skill (reached via `/grill-with-docs` and `/improve-codebase-architecture`) creates them lazily when terms or decisions actually get resolved.

## File structure

Single-context repo (most repos):

```
/
├── CONTEXT.md
├── docs/adr/
│   ├── 0001-event-sourced-orders.md
│   └── 0002-postgres-for-write-model.md
└── src/
```

Multi-context repo (presence of `CONTEXT-MAP.md` at the root):

```
/
├── CONTEXT-MAP.md
├── docs/adr/                          ← system-wide decisions
└── src/
    ├── ordering/
    │   ├── CONTEXT.md
    │   └── docs/adr/                  ← context-specific decisions
    └── billing/
        ├── CONTEXT.md
        └── docs/adr/
```

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in `CONTEXT.md`. Don't drift to synonyms the glossary explicitly avoids.

If the concept you need isn't in the glossary yet, that's a signal: either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding:

> _Contradicts ADR-0007 (event-sourced orders), but worth reopening because…_
