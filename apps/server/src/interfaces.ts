import type {
  AiProviderId,
  AppSettings,
  AppSettingsPatch,
  Assessment,
  AssessmentId,
  AssessmentKind,
  AssessmentState,
  Change,
  ChangeField,
  ChangeId,
  ChatEvent,
  ChatGptAuthStatus,
  ChatMessage,
  ChatThread,
  ChatThreadDetail,
  Connection,
  Course,
  CourseColor,
  CourseGradingRules,
  CourseId,
  DueAt,
  ProviderConfig,
  Receipt,
  SaveProviderInput,
  SemesterOrigin,
  SemesterView,
  Source,
  SourceId,
  Task,
  TaskId,
  ThreadId,
  UniversityId,
} from "@hayzen/contracts";

/**
 * OS-encrypted secret storage injected by Desktop (Electron safeStorage) or a clearly-labelled
 * local dev fallback in standalone server mode. Raw secrets never cross into the renderer or LLM.
 */
export interface SecretStore {
  readonly isEncrypted: boolean;
  readonly get: (key: string) => Promise<string | null>;
  readonly set: (key: string, value: string) => Promise<void>;
  readonly delete: (key: string) => Promise<void>;
}

/**
 * Electron-provided persistent browser bridge. Keeps @hayzen/server 100% free of Electron imports
 * while allowing zero-extra-renderer background Brightspace sync via partition session.fetch().
 */
export interface BrightspaceFetchResult {
  readonly status: number;
  readonly data: unknown;
  readonly isJson: boolean;
  readonly redirectedToSso: boolean;
}

export interface BrightspaceBridge {
  readonly openSignInWindow: (universityId: UniversityId) => Promise<void>;
  readonly checkSession: (universityId: UniversityId) => Promise<boolean>;
  readonly beginSync?: (universityId: UniversityId) => Promise<void>;
  readonly endSync?: () => Promise<void>;
  readonly fetchJson: (
    universityId: UniversityId,
    apiPath: string,
    signal?: AbortSignal,
  ) => Promise<BrightspaceFetchResult>;
  readonly clearSession: (universityId: UniversityId) => Promise<void>;
}

export interface ProposeChangeInput {
  readonly courseId?: CourseId | undefined;
  readonly entityType: "assessment" | "course" | "task";
  readonly entityId: string;
  readonly entityTitle: string;
  readonly field: ChangeField;
  readonly oldValue: unknown;
  readonly newValue: unknown;
  readonly oldDisplay: string;
  readonly newDisplay: string;
  readonly reason: string;
  readonly proposedBy: "brightspace_sync" | "ai_assistant" | "reconciler";
  readonly sourceIds: ReadonlyArray<SourceId>;
}

export interface SemesterStore {
  readonly getOrigin: () => Promise<SemesterOrigin>;
  readonly getSemester: () => Promise<SemesterView>;
  readonly subscribe: (listener: (event: { revision: number; origin: SemesterOrigin }) => void) => () => void;

  // Courses & Assessments
  readonly updateCourse: (input: {
    id: CourseId;
    name?: string | undefined;
    color?: CourseColor | undefined;
    instructor?: string | undefined;
    grading?: CourseGradingRules | undefined;
  }) => Promise<Course>;
  readonly createAssessment: (input: {
    courseId: CourseId;
    title: string;
    kind: AssessmentKind;
    due?: DueAt | undefined;
    weight: number | null;
    notes?: string | undefined;
  }) => Promise<Assessment>;
  readonly updateAssessment: (input: {
    id: AssessmentId;
    title?: string | undefined;
    kind?: AssessmentKind | undefined;
    due?: DueAt | null | undefined;
    weight?: number | null | undefined;
    score?: number | null | undefined;
    state?: AssessmentState | undefined;
    notes?: string | undefined;
  }) => Promise<Assessment>;

  // Tasks
  readonly createTask: (input: {
    title: string;
    courseId?: CourseId | undefined;
    assessmentId?: AssessmentId | undefined;
    due?: DueAt | undefined;
  }) => Promise<Task>;
  readonly toggleTask: (id: TaskId, done?: boolean) => Promise<Task>;
  readonly deleteTask: (id: TaskId) => Promise<boolean>;

  // Sources
  readonly getSource: (id: SourceId) => Promise<Source | null>;
  readonly upsertSources: (sources: ReadonlyArray<Source>) => Promise<void>;

  // Changes & Transactional Receipts
  readonly proposeChange: (input: ProposeChangeInput) => Promise<Change>;
  readonly approveChange: (id: ChangeId) => Promise<{ change: Change; receipt: Receipt }>;
  readonly dismissChange: (id: ChangeId) => Promise<{ change: Change; receipt: Receipt }>;
  readonly undoChange: (id: ChangeId) => Promise<{ change: Change; receipt: Receipt }>;

  // Sync persistence
  readonly getConnection: () => Promise<Connection>;
  readonly saveConnection: (connection: Connection) => Promise<Connection>;
  readonly applyBrightspaceSync: (payload: {
    universityId: UniversityId;
    courses: ReadonlyArray<Course>;
    assessments: ReadonlyArray<Assessment>;
    sources: ReadonlyArray<Source>;
    proposedChanges: ReadonlyArray<ProposeChangeInput>;
    syncedAt: string;
  }) => Promise<{ coursesSynced: number; changesProposed: number }>;

  // Demo isolation (demo.db vs hayzen.db)
  readonly loadDemo: () => Promise<SemesterView>;
  readonly clearDemo: () => Promise<SemesterView>;

  // Settings & Data Management
  readonly getSettings: () => Promise<AppSettings>;
  readonly updateSettings: (patch: AppSettingsPatch) => Promise<AppSettings>;
  readonly wipeAll: () => Promise<void>;

  // AI Provider metadata (non-secret config only)
  readonly getProviderMeta: (id: AiProviderId) => Promise<{
    enabled: boolean;
    isDefault: boolean;
    model: string;
    baseUrl?: string;
    accountEmail?: string;
  } | null>;
  readonly saveProviderMeta: (
    id: AiProviderId,
    meta: {
      enabled: boolean;
      isDefault: boolean;
      model: string;
      baseUrl?: string | undefined;
      accountEmail?: string | undefined;
    },
  ) => Promise<void>;
  readonly listProviderMeta: () => Promise<
    ReadonlyArray<{
      id: AiProviderId;
      enabled: boolean;
      isDefault: boolean;
      model: string;
      baseUrl?: string;
      accountEmail?: string;
    }>
  >;

  // Chat Threads & Messages
  readonly listThreads: () => Promise<ReadonlyArray<ChatThread>>;
  readonly getThread: (threadId: ThreadId) => Promise<ChatThreadDetail | null>;
  readonly createThread: (title: string) => Promise<ChatThread>;
  readonly appendMessage: (message: ChatMessage) => Promise<ChatMessage>;

  readonly close: () => Promise<void>;
}

export interface AiService {
  readonly listProviders: () => Promise<ReadonlyArray<ProviderConfig>>;
  readonly saveProvider: (input: SaveProviderInput) => Promise<ProviderConfig>;
  readonly testProvider: (
    id: AiProviderId,
  ) => Promise<{ ok: boolean; message: string; models?: string[] }>;
  readonly removeProvider: (id: AiProviderId) => Promise<ProviderConfig>;
  readonly chatGptStatus: () => Promise<ChatGptAuthStatus>;
  readonly chatGptSignIn: () => Promise<ChatGptAuthStatus>;
  readonly chatGptSignOut: () => Promise<ChatGptAuthStatus>;
  readonly streamChat: (
    input: {
      threadId?: ThreadId | undefined;
      prompt: string;
      providerId?: AiProviderId | undefined;
      model?: string | undefined;
    },
    signal: AbortSignal,
  ) => AsyncIterable<ChatEvent>;
  readonly cancelChat: (threadId: ThreadId) => boolean;
}
