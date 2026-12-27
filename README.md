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

CodeAcademy screens are served directly inside DeveloperHub. Run only the CodeAcademy backend on port `8000`; its Vue frontend is maintained in this repository under `frontend/src/modules/codeacademy`. The original CodeAcademy repository retains its lesson-authoring project and backend.
