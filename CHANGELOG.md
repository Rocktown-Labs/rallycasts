# Changelog

## [Unreleased]

### Added

- Wave 1 casting web UI: two-step request wizard (park/court/mode, ASAP or Later scheduling, hourly or tournament length, tips, notes and checkout), order tickets with transplant meet-up and presence handling, caster order cards, meet-up and recording views, raw footage handoff, Clip it editor with AI suggested rallies and the post sheet.
- Park Mode Sheet with six equal tiles (Find a game, Challenge, Get recorded, Go live, Log a match, Upload video) plus Park page and Hide me today.
- Unit tests for casting order pricing/status helpers, clip editor helpers and the Park Mode Sheet.

### Changed

- Casting navigation points to the new request wizard and order pages; legacy caster browse/profile pages and the old request form in Park Mode are removed.
- Requesters no longer browse or pick casters; caster details appear on the ticket once accepted.
- Caster hub / profile entry points link to RallyCasts casting info instead of removed public caster pages.

### Fixed

- Caster raw footage upload uses the deliver endpoint, and posting the full match uses the video publish endpoint.
