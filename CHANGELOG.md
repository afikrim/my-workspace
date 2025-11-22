# Change Log

All notable changes to the "my-workspace" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [Unreleased]

### Added
- Initial implementation of the `My Workspace: Create Git Worktree` command.
- Workspace configuration settings for worktree root selection, post-create shell steps, and a customizable git binary path.
- Support for choosing which folder inside the new worktree is added to the workspace, either via `worktreeCreator.workspaceFolderPath` or an inline prompt.
- Configurable worktree path templates so new worktrees can be created under custom directories or naming schemes.
- Workspace folder entries now use the branch name as their display name for easier identification in multi-folder workspaces.

### Fixed
- Detect existing branches using `git rev-parse` to avoid invalid ref errors when branch names contain slashes.
