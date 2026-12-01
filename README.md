# RUMBLESLAM Digital

Digitale Umsetzung des Tabletop-Spiels **RUMBLESLAM (V2.0)** mit:
- **Online-Multiplayer** (autoritativer Node.js/WebSocket-Server)
- **PC-KI** (basierend auf derselben deterministischen Regel-Engine)
- **Konfigurierbaren Daten** für Ring, Würfel und Wrestler (inkl. Bilder & Fähigkeiten)

## Projektstruktur

- `packages/engine` (`@rumbleslam/engine`): Gemeinsame TypeScript-Datenmodelle, Konfigurations-Validierung und deterministische Spiellogik.
- `packages/data` (`@rumbleslam/data`): JSON-Konfigurationen für Ring (`12×12`), Würfel (`C/S/G/Crowd`) und Wrestler-Teams.
- `apps/server` (`@rumbleslam/server`): Multiplayer-Backend (Lobbies, Raum-Codes, autoritatives Würfeln, State-Sync).
- `apps/web` (`@rumbleslam/web`): Browser-Frontend (React + Canvas, folgt nach dem Backend).

## Voraussetzungen

- Node.js `>= 20` und `npm`

```bash
npm install
npm run typecheck
npm run dev:server
```
