export interface ComputerUseRuntimeContext {
  sessionId: string;
  runtimeScope: "main" | "subagent";
  workspaceKey: string;
  workspacePath?: string;
  workspaceIdentity?: string;
  remoteSessionId?: string;
  turnId?: string;
  clientMode?: "web-remote-replayable" | "desktop-continuous";
  deliveryKind?: "web-remote-replayable" | "desktop-continuous";
  trace?: Record<string, unknown>;
}

export interface ComputerUseRuntimeExecuteInput {
  toolName: string;
  arguments?: unknown;
  context: ComputerUseRuntimeContext;
  signal?: AbortSignal;
}

export interface ComputerUseRuntime {
  execute(input: ComputerUseRuntimeExecuteInput): Promise<unknown>;
  closeSession(context: ComputerUseRuntimeContext): Promise<void>;
  dispose(): Promise<void>;
}

export interface ComputerUseRuntimeOptions {
  brokerSocketPath?: string;
  refreshMarkerPath?: string;
  ensureBrokerAvailable?: () => Promise<void>;
  env?: Record<string, string | undefined>;
  /** Test and cross-platform packaging override; production uses process.platform. */
  platform?: string;
  arch?: string;
}

export declare function createComputerUseRuntime(
  options?: ComputerUseRuntimeOptions,
): ComputerUseRuntime;

export interface MacComputerUseDoctorResult {
  permissions: { accessibility: boolean; screenRecording: boolean };
  screenLocked?: boolean;
}

export declare function resolveMacComputerUseExecutablePath(
  pluginRoot: string,
  arch?: string,
): string;

export declare function readMacComputerUseDoctor(options: {
  pluginRoot: string;
  arch?: string;
  signal?: AbortSignal;
}): Promise<MacComputerUseDoctorResult>;

export interface ComputerApplication {
  name: string;
  pid: number;
  platform: string;
  bundleId?: string;
  executablePath?: string;
  capturedAt: number;
}
export declare function listComputerApplications(options: {
  pluginRoot: string;
  signal?: AbortSignal;
}): Promise<ComputerApplication[]>;
export declare function resolveCuaDriverPath(
  env: Record<string, string | undefined>,
  platform: string,
  arch: string,
): string;
