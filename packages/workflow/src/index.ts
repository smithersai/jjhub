// JJHub workflow components (extend Smithers with triggers, optional output, etc.)
export { Workflow, Task } from "./components";
export type { WorkflowProps, TaskProps } from "./components";
export { createWorkflowArtifactHelpers } from "./artifacts";
export type {
  JJHubWorkflowCtx,
  WorkflowArtifactClient,
  WorkflowArtifactRecord,
  WorkflowArtifactUploadOptions,
} from "./artifacts";
export { createWorkflowCacheHelpers } from "./cache";
export type {
  WorkflowCacheDescriptor,
  WorkflowCacheHelpers,
  WorkflowCacheRestoreDescriptor,
  WorkflowCacheSaveDescriptor,
} from "./cache";

// Schema-driven API (createSmithers pattern).
export { createSmithers } from "./create";
export type { CreateJJHubSmithersApi } from "./create";

// Re-export Smithers components that don't need JJHub extensions.
export { Sequence, Parallel, Branch, Ralph } from "smthrs";

// Re-export Smithers core API for schema-driven workflows.
export { runWorkflow } from "smthrs";
export type { SmithersCtx } from "smthrs";
export type { SmithersWorkflow } from "smthrs";
export type { SmithersWorkflowOptions } from "smthrs";
export type { OutputKey } from "smthrs";
export type { OutputAccessor, InferOutputEntry } from "smthrs";

// Trigger builders.
export { on } from "./triggers";
export type { TriggerDescriptor } from "./triggers";

// Workspace, preview, and CI DSL.
export { defineWorkspace, definePreview, defineCI } from "./workspace";
export type {
  WorkspaceConfig,
  WorkspaceDefinition,
  PreviewConfig,
  PreviewDefinition,
  ServiceConfig,
  WorkspaceHandle,
  CIConfig,
  CIDefinition,
  CIStepConfig,
  CIGroupConfig,
} from "./workspace";
