# DeveloperHub

A unified browser workspace for the independently maintained GameCut and CodeAcademy projects.

## Architecture

- **Frontend:** Vue 3 + TypeScript + Vite on port `5173`.
- **GameCut API:** independent FastAPI process on port `8001`.
- **CodeAcademy API:** independent FastAPI process on port `8000`.
- **Repositories:** GameCut, CodeAcademy and DeveloperHub retain separate Git histories.

The hub is the shared browser entry point. Project backends and their data stores remain independent.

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

Health checks use the real backend routes: GameCut `/health` (exposed as `/api/gamecut/health`) and CodeAcademy `/api/health` (exposed as `/api/codeacademy/health`). Checks repeat every 15 seconds.

## Integration boundaries

- GameCut owns gameplay recordings, media processing and its Human Vision Review tool.
- CodeAcademy owns topics, content and production workflows.
- DeveloperHub owns the shared navigation and browser entry point.
- Keep each project's domain logic, backend, database and Git history independent.
- Do not expose backend ports directly to the LAN unless needed; browser requests should use the Vite proxy.


## CodeAcademy workspace

DeveloperHub embeds the existing CodeAcademy Studio frontend at `http://127.0.0.1:5174` when its workspace is opened. Run the CodeAcademy frontend separately on port 5174 (for example, from `CodeAcademy/studio/frontend`, run `npm run dev -- --host 127.0.0.1 --port 5174`). Its existing backend remains on port 8000 and its database remains owned by CodeAcademy. The standalone link is available in the embedded workspace toolbar.
