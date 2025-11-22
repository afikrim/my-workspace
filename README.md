# My Workspace

Create git worktrees that are automatically added to your VS Code workspace. This extension assumes you open VS Code with a `.code-workspace` file whose first folder is your primary repository.

## Features

- Command palette entry **My Workspace: Create Git Worktree** prompts for a branch name, runs `git worktree add`, and updates the workspace file in-place.
- New worktree folders are placed next to the first workspace folder or inside a custom directory.
- Optional shell commands run inside the freshly created worktree (e.g., install dependencies, prepare environment).
- Automatically attaches the worktree to the current VS Code window once creation succeeds.

## Requirements

- Git must be available on your PATH.
- Open the project via a `.code-workspace` file. The first workspace folder is treated as the source repository for new worktrees.

## Usage

1. Open the command palette and run **My Workspace: Create Git Worktree**.
2. Enter the branch name that should back the worktree. The extension creates the branch from the HEAD of the first workspace folder when it does not exist yet.
3. Choose the folder inside the new worktree to add to the workspace (defaults to the worktree root unless `worktreeCreator.workspaceFolderPath` is set).
4. (Optional) Configure post-create shell commands. Each command runs sequentially inside the worktree folder.
5. The resulting folder is appended to the workspace configuration with the branch name as its display name and appears immediately in VS Code.

## Settings

| Setting | Description |
| --- | --- |
| `worktreeCreator.worktreeRoot` | Optional directory where new worktrees will be created. Accepts absolute paths or paths relative to the `.code-workspace` file. Falls back to the parent directory of the first workspace folder. |
| `worktreeCreator.postCreateSteps` | Array of shell commands to run inside every newly created worktree. Commands execute sequentially and halt on the first failure. |
| `worktreeCreator.gitBinary` | Path to the git executable. Configure this when Git is installed in a non-standard location or not available on VS Code's PATH. |
| `worktreeCreator.workspaceFolderPath` | Relative folder within the new worktree to add to the workspace (e.g. `packages/api`). Leave empty to be prompted. Use `.` to add the whole worktree root. |
| `worktreeCreator.worktreePathTemplate` | Optional template that controls where the worktree root directory is created. Supports the `${branch}` placeholder and can be absolute or relative to `worktreeCreator.worktreeRoot`. |

### Example

```json
{
  "worktreeCreator.worktreeRoot": "../worktrees",
  "worktreeCreator.postCreateSteps": [
    "pnpm install",
    "pnpm run lint"
  ],
  "worktreeCreator.workspaceFolderPath": "packages/api",
  "worktreeCreator.worktreePathTemplate": "../worktrees/${branch}"
}
```

## Release Notes

See [CHANGELOG.md](./CHANGELOG.md) for details.
