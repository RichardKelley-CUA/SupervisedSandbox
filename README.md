# Supervised Learning Demo.

The purpose of this program is to teach the basic idea of supervised learning without requiring any programming.

## Getting Started

1. Install dependencies: `yarn install`
2. Build the TypeScript sources: `yarn build`
3. Launch the Electron app: `yarn start`

The `yarn start` script compiles the project (if needed) and runs Electron in the current directory, opening the canvas-based UI in a desktop window on macOS, Windows, or Linux.

## Project Structure

```
src/
  main/        # Electron main process (TypeScript)
  preload/     # Context bridge exposed to the renderer (TypeScript)
  renderer/    # HTML, CSS, and canvas rendering logic (TypeScript)
  types/       # Global TypeScript declarations
dist/          # Compiled JavaScript emitted by the TypeScript compiler
package.json   # Scripts and dependencies
tsconfig.json  # TypeScript compiler configuration
```

The renderer is a standard HTML canvas application, so you can iterate on visuals or interactivity without touching the Electron main process. The preload bridge exposes a simple `ping` API that demonstrates secure communication between the renderer and main process; extend this with additional functions as the app grows.

## Development Notes

- The main window automatically shows DevTools when `NODE_ENV=development` for easier debugging.
- Canvas size adapts to the window and relies on `requestAnimationFrame` for smooth animation; add your supervised learning visualization in `src/renderer/renderer.ts`.
- Keep context-isolated communication between processes by adding methods to `src/preload/preload.ts` and handling them in `src/main/main.ts`.
- Static renderer assets (HTML/CSS) are copied into `dist/` during `yarn build`; update the `copy:renderer` script in `package.json` if you introduce additional asset types.
