# DeveloperHub

A unified browser workspace for the independently maintained GameCut and CodeAcademy projects.

## Architecture

- **Frontend:** Vue 3 + TypeScript + Vite on port `5173`.
- **GameCut API:** independent FastAPI process on port `8001`.
- **CodeAcademy API:** independent FastAPI process on port `8000`.
- **Repositories:** GameCut, CodeAcademy and DeveloperHub retain separate Git histories.

The hub provides shared navigation and a single browser entry point. It does not combine the two backend processes.

## Frontend setup

```bash
cd frontend
npm ci
npm run dev
```

Vite listens on `0.0.0.0:5173` so other trusted devices on the local network can access it.

## API proxy routes

| Browser path | Backend path | Target |
| --- | --- | --- |
| `/api/gamecut/*` | `/*` | `127.0.0.1:8001` |
| `/api/codeacademy/*` | `/api/*` | `127.0.0.1:8000` |

The dashboard checks GameCut at `/api/gamecut/health` and CodeAcademy at `/api/codeacademy/health`. Checks repeat every 15 seconds.

## Development principles

- Keep each project's domain logic and Git repository independent.
- Restart only the backend being changed.
- Use the hub frontend for shared navigation and integrated project screens.
- Do not expose backend ports directly to the LAN unless there is a specific need; browser requests should go through the Vite proxy.
