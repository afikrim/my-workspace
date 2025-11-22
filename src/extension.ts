import * as cp from 'child_process';
import * as fs from 'fs/promises';
import * as path from 'path';
import { promisify } from 'util';
import * as vscode from 'vscode';

const execFile = promisify(cp.execFile);
const execAsync = promisify(cp.exec) as (
	command: string,
	options?: cp.ExecOptions
) => Promise<{ stdout: string; stderr: string }>;
const OUTPUT_CHANNEL_NAME = 'My Workspace';

interface ExtensionConfig {
	worktreeRoot?: string;
	postCreateSteps: string[];
	gitBinary: string;
	workspaceFolderPath?: string;
	worktreePathTemplate?: string;
}

interface CreateWorktreeArgs {
	branch?: string;
	worktreePath?: string;
	folderToAdd?: string;
}

export function activate(context: vscode.ExtensionContext) {
	const output = vscode.window.createOutputChannel(OUTPUT_CHANNEL_NAME);
	context.subscriptions.push(output);

	const disposable = vscode.commands.registerCommand('my-workspace.createWorktree', async (args?: CreateWorktreeArgs) => {
		try {
			await createWorktree(args ?? {}, output);
		} catch (error) {
			output.appendLine('');
			output.appendLine(formatError(error));
			vscode.window.showErrorMessage(`Failed to create worktree: ${getErrorMessage(error)} (see "${OUTPUT_CHANNEL_NAME}" output)`);
		}
	});

	context.subscriptions.push(disposable);
}

export function deactivate() {
	// No-op
}

async function createWorktree(args: CreateWorktreeArgs, output: vscode.OutputChannel) {
	const workspaceFile = vscode.workspace.workspaceFile;
	if (!workspaceFile) {
		vscode.window.showErrorMessage('Open VS Code using a workspace (.code-workspace) file before creating worktrees.');
		return;
	}

	const workspaceFolders = vscode.workspace.workspaceFolders;
	if (!workspaceFolders?.length) {
		vscode.window.showErrorMessage('This workspace does not contain any folders.');
		return;
	}

	const repoFolder = workspaceFolders[0].uri.fsPath;
	const config = getExtensionConfig();
	const gitBinary = config.gitBinary;
	const branchName = await resolveBranchName(args.branch);
	if (!branchName) {
		return;
	}

	const folderChoice = await resolveWorkspaceFolderChoice(args.folderToAdd, config.workspaceFolderPath);
	if (!folderChoice) {
		return;
	}

	await ensureGitRepo(repoFolder, gitBinary);
	const worktreeRoot = resolveWorktreeRoot(repoFolder, config.worktreeRoot, workspaceFile.fsPath);
	const worktreePath = resolveWorktreePath(worktreeRoot, branchName, args.worktreePath, config.worktreePathTemplate);
	const folderRelativePath = folderChoice;
	const workspaceFolderName = sanitizeWorkspaceFolderName(branchName);
	let workspaceFolderAbsolute: string;
	try {
		workspaceFolderAbsolute = resolveFolderInsideWorktree(worktreePath, folderRelativePath);
	} catch (error) {
		vscode.window.showErrorMessage(getErrorMessage(error));
		return;
	}

	if (await pathExists(worktreePath)) {
		vscode.window.showErrorMessage(`The folder "${worktreePath}" already exists.`);
		return;
	}

	await vscode.window.withProgress(
		{
				location: vscode.ProgressLocation.Notification,
				title: 'Creating git worktree'
			},
			async (progress) => {
				progress.report({ message: 'Adding worktree via git' });
				await addWorktree(repoFolder, branchName, worktreePath, output, gitBinary);

				if (config.postCreateSteps.length > 0) {
					progress.report({ message: 'Running post-create commands' });
					await runPostCreateSteps(config.postCreateSteps, worktreePath, output);
				}

				progress.report({ message: 'Updating workspace file' });
				await addFolderToWorkspace(workspaceFile.fsPath, workspaceFolderAbsolute, output, workspaceFolderName);
			}
		);

	if (!(await pathExists(workspaceFolderAbsolute))) {
		vscode.window.showWarningMessage(
			`The folder "${folderRelativePath}" does not exist yet inside the new worktree. It was still added to the workspace.`
		);
	}

	const action = await vscode.window.showInformationMessage(
		`Git worktree "${branchName}" created at ${workspaceFolderAbsolute} and added to this workspace.`,
		'Reveal in Explorer'
	);
	if (action === 'Reveal in Explorer') {
		await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(workspaceFolderAbsolute));
	}
}

async function resolveBranchName(prefilled?: string): Promise<string | undefined> {
	if (prefilled?.trim()) {
		return prefilled.trim();
	}

	const value = await vscode.window.showInputBox({
		title: 'New branch / worktree name',
		placeHolder: 'feature/my-worktree',
		prompt: 'Provide the git branch name to create (or checkout) for the new worktree.',
		validateInput: (value) => (!value.trim() ? 'Branch name is required' : undefined)
	});

	return value?.trim();
}

async function resolveWorkspaceFolderChoice(
	prefilled?: string,
	configuredDefault?: string
): Promise<string | undefined> {
	const normalizedPrefilled = normalizeWorkspaceFolderInput(prefilled ?? configuredDefault);
	if (normalizedPrefilled) {
		return normalizedPrefilled;
	}

	const result = await vscode.window.showInputBox({
		title: 'Folder inside worktree to add',
		placeHolder: 'e.g. packages/api',
		value: configuredDefault && configuredDefault.trim().length > 0 ? configuredDefault : '.',
		prompt: 'Relative path inside the new worktree to add to the workspace (use "." for the repository root).'
	});

	if (typeof result === 'undefined') {
		return undefined;
	}

	return normalizeWorkspaceFolderInput(result) ?? '.';
}

function getExtensionConfig(): ExtensionConfig {
	const cfg = vscode.workspace.getConfiguration('worktreeCreator');
	const rootValue = cfg.get<string>('worktreeRoot')?.trim();
	const gitBinary = cfg.get<string>('gitBinary')?.trim();
	const folderSetting = cfg.get<string>('workspaceFolderPath');
	const normalizedFolderSetting = normalizeWorkspaceFolderInput(folderSetting);
	const worktreeTemplate = cfg.get<string>('worktreePathTemplate')?.trim();
	return {
		worktreeRoot: rootValue ? rootValue : undefined,
		postCreateSteps: cfg
			.get<string[]>('postCreateSteps', [])
			.map((step) => step.trim())
			.filter((step) => step.length > 0),
		gitBinary: gitBinary && gitBinary.length > 0 ? gitBinary : 'git',
		workspaceFolderPath: normalizedFolderSetting && normalizedFolderSetting.length > 0 ? normalizedFolderSetting : undefined,
		worktreePathTemplate: worktreeTemplate && worktreeTemplate.length > 0 ? worktreeTemplate : undefined
	};
}

function resolveWorktreeRoot(repoFolder: string, override: string | undefined, workspaceFilePath: string): string {
	if (!override) {
		return path.resolve(repoFolder, '..');
	}

	if (path.isAbsolute(override)) {
		return override;
	}

	const workspaceDir = path.dirname(workspaceFilePath);
	return path.resolve(workspaceDir, override);
}

function resolveWorktreePath(
	defaultRoot: string,
	branchName: string,
	requestedPath?: string,
	template?: string
): string {
	if (requestedPath) {
		return resolveConfiguredWorktreePath(requestedPath, defaultRoot, branchName);
	}

	if (template) {
		const rendered = renderWorktreeTemplate(template, branchName);
		return resolveConfiguredWorktreePath(rendered, defaultRoot, branchName);
	}

	return path.resolve(defaultRoot, sanitizeFolderName(branchName));
}

function resolveConfiguredWorktreePath(configValue: string, defaultRoot: string, branchName: string): string {
	const trimmed = configValue.trim();
	if (!trimmed) {
		return path.resolve(defaultRoot, sanitizeFolderName(branchName));
	}

	if (path.isAbsolute(trimmed)) {
		return path.resolve(trimmed);
	}

	return path.resolve(defaultRoot, trimmed);
}

function renderWorktreeTemplate(template: string, branchName: string): string {
	const sanitizedBranch = sanitizeFolderName(branchName);
	return template.replace(/\$\{branch\}/g, sanitizedBranch);
}

function normalizeWorkspaceFolderInput(raw?: string): string | undefined {
	if (!raw) {
		return undefined;
	}

	const trimmed = raw.trim();
	if (trimmed.length === 0) {
		return undefined;
	}

	if (trimmed === '.') {
		return '.';
	}

	const cleaned = trimmed
		.replace(/\\/g, '/')
		.replace(/^\.\/+/, '')
		.replace(/\/+$/, '');

	return cleaned.length === 0 ? '.' : cleaned;
}

function resolveFolderInsideWorktree(worktreePath: string, folder: string): string {
	const normalizedWorktree = path.resolve(worktreePath);
	const resolved = folder === '.'
		? normalizedWorktree
		: path.isAbsolute(folder)
			? path.resolve(folder)
			: path.resolve(normalizedWorktree, folder);

	if (!isSubpath(resolved, normalizedWorktree)) {
		throw new Error(`Folder "${folder}" resolves outside of the worktree root (${normalizedWorktree}).`);
	}

	return resolved;
}

async function ensureGitRepo(cwd: string, gitBinary: string) {
	try {
		await execFile(gitBinary, ['rev-parse', '--show-toplevel'], { cwd });
	} catch (error) {
		if (isMissingGitError(error)) {
			throw new Error(`Git executable "${gitBinary}" was not found. Install Git or set "worktreeCreator.gitBinary".`);
		}
		throw error;
	}
}

async function addWorktree(
	repoFolder: string,
	branch: string,
	worktreePath: string,
	output: vscode.OutputChannel,
	gitBinary: string
) {
	const branchExists = await doesBranchExist(branch, repoFolder, gitBinary);
	const args = branchExists
		? ['worktree', 'add', worktreePath, branch]
		: ['worktree', 'add', '-b', branch, worktreePath, 'HEAD'];
	await runGitCommand(args, repoFolder, output, gitBinary);
}

async function doesBranchExist(branch: string, cwd: string, gitBinary: string): Promise<boolean> {
	try {
		await execFile(gitBinary, ['rev-parse', '--verify', '--quiet', branch], { cwd });
		return true;
	} catch (error: unknown) {
		if (isMissingGitError(error)) {
			throw new Error(`Git executable "${gitBinary}" was not found. Install Git or set "worktreeCreator.gitBinary".`);
		}
		if (isExitCodeError(error)) {
			return false;
		}
		throw error;
	}
}

async function runGitCommand(args: string[], cwd: string, output: vscode.OutputChannel, gitBinary: string) {
	const displayGit = gitBinary.includes(' ') ? `"${gitBinary}"` : gitBinary;
	output.appendLine(`> ${displayGit} ${args.join(' ')}`);
	try {
		const { stdout, stderr } = await execFile(gitBinary, args, { cwd });
		if (stdout.trim()) {
			output.appendLine(stdout.trim());
		}
		if (stderr.trim()) {
			output.appendLine(stderr.trim());
		}
	} catch (error) {
		if (isMissingGitError(error)) {
			const message = `Git executable "${gitBinary}" was not found. Install Git or set "worktreeCreator.gitBinary".`;
			output.appendLine(message);
			throw new Error(message);
		}
		const formatted = formatError(error);
		if (formatted) {
			output.appendLine(formatted);
		}
		throw error;
	}
}

async function runPostCreateSteps(steps: string[], cwd: string, output: vscode.OutputChannel) {
	for (const step of steps) {
		output.appendLine(`$ ${step}`);
		try {
			const { stdout, stderr } = await execAsync(step, { cwd });
			if (stdout.trim()) {
				output.appendLine(stdout.trim());
			}
			if (stderr.trim()) {
				output.appendLine(stderr.trim());
			}
		} catch (error) {
			output.appendLine(formatError(error));
			throw error;
		}
	}
}

async function addFolderToWorkspace(
	workspaceFilePath: string,
	worktreePath: string,
	output: vscode.OutputChannel,
	name?: string
) {
	const workspaceDir = path.dirname(workspaceFilePath);
	const raw = await fs.readFile(workspaceFilePath, 'utf8');
	const parsed = JSON.parse(raw) as { folders?: Array<{ path?: string; uri?: string; name?: string }>; [key: string]: unknown };
	parsed.folders = parsed.folders ?? [];

	const normalizedWorktreePath = path.resolve(worktreePath);
	const alreadyInWorkspace = parsed.folders.some((folder) => {
		const folderPath = resolveFolderPath(folder, workspaceDir);
		return folderPath ? path.resolve(folderPath) === normalizedWorktreePath : false;
	});

		if (!alreadyInWorkspace) {
			const relative = path.relative(workspaceDir, normalizedWorktreePath);
			const folderEntryPath = relative && !relative.startsWith('..') ? relative : normalizedWorktreePath;
			const newFolderEntry: { path: string; name?: string } = { path: folderEntryPath };
			if (name && name.trim().length > 0) {
				newFolderEntry.name = name;
			}
			parsed.folders.push(newFolderEntry);
			await fs.writeFile(workspaceFilePath, JSON.stringify(parsed, null, 2));
			output.appendLine(`Workspace file updated: ${workspaceFilePath}`);
		} else {
		output.appendLine('Workspace file already contains this worktree.');
	}

	const openFolders = vscode.workspace.workspaceFolders ?? [];
	const worktreeUri = vscode.Uri.file(normalizedWorktreePath);
		const isOpen = openFolders.some((folder) => path.resolve(folder.uri.fsPath) === normalizedWorktreePath);
		if (!isOpen) {
			vscode.workspace.updateWorkspaceFolders(openFolders.length, 0, { uri: worktreeUri, name });
		}
	}

function resolveFolderPath(folder: { path?: string; uri?: string }, workspaceDir: string): string | undefined {
	if (folder.path) {
		return path.resolve(workspaceDir, folder.path);
	}

	if (folder.uri) {
		try {
			return vscode.Uri.parse(folder.uri).fsPath;
		} catch {
			return undefined;
		}
	}

	return undefined;
}

function sanitizeFolderName(input: string): string {
	const cleaned = input.replace(/[\\/]/g, '-').trim();
	return cleaned || 'worktree';
}

function sanitizeWorkspaceFolderName(branchName: string): string {
	return sanitizeFolderName(branchName);
}
function isSubpath(child: string, parent: string): boolean {
	const relative = path.relative(parent, child);
	return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

async function pathExists(target: string): Promise<boolean> {
	try {
		await fs.access(target);
		return true;
	} catch {
		return false;
	}
}

function formatError(error: unknown): string {
	const message = getErrorMessage(error);
	if (isExitCodeError(error)) {
		return `${message} (exit code ${error.code})`;
	}
	return message;
}

function getErrorMessage(error: unknown): string {
	if (error instanceof Error) {
		return error.message || error.name;
	}
	return typeof error === 'string' ? error : JSON.stringify(error);
}

function isExitCodeError(error: unknown, code?: number): error is cp.ExecFileException & { code: number } {
	return Boolean(
		error &&
			typeof error === 'object' &&
			'code' in error &&
			(typeof code === 'undefined' || (error as cp.ExecFileException).code === code)
	);
}

function isMissingGitError(error: unknown): error is NodeJS.ErrnoException {
	return Boolean(error && typeof error === 'object' && (error as NodeJS.ErrnoException).code === 'ENOENT');
}
