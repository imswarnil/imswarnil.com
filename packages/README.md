# packages

Shared types and schemas used by both the site and the infrastructure go here.

Empty on purpose. Phase 3 has nothing to share yet: the first candidates are the media manifest
schema (Phase 6) and the content schemas in `docs/content-model.md`, which are design only today.
Each package gets its own folder and joins the `workspaces` list in the root `package.json`.
