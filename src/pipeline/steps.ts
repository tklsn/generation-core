import type { DocumentKind } from "../types.js";

/**
 * Como cada passo monta o contexto (D4):
 * - "accumulated": o prompt + todos os artefatos anteriores (comportamento do D.E.C.K).
 * - "previous": só o artefato imediatamente anterior (comportamento do sofia-engine).
 */
export type ContextMode = "accumulated" | "previous";

export type DocumentInput = "prompt" | DocumentKind;

export interface DocumentStep {
  kind: DocumentKind;
  promptRef: string;
  accumulated: DocumentInput[];
  previous: DocumentInput[];
}

/** Ordem de geração dos documentos. Fonte: deck/.../ArtifactEngineAdapter.ts e sofia-engine/.../ArtifactEngineAdapter.ts */
export const DOCUMENT_STEPS: DocumentStep[] = [
  {
    kind: "expandedPrompt",
    promptRef: "sofia:starter:expand-prompt",
    accumulated: ["prompt"],
    previous: ["prompt"],
  },
  {
    kind: "requirementDocument",
    promptRef: "sofia:starter:requirement-document",
    accumulated: ["prompt", "expandedPrompt"],
    previous: ["expandedPrompt"],
  },
  {
    kind: "projectPlan",
    promptRef: "sofia:starter:project-plan",
    accumulated: ["prompt", "expandedPrompt", "requirementDocument"],
    previous: ["requirementDocument"],
  },
  {
    kind: "projectScope",
    promptRef: "sofia:starter:project-scope",
    accumulated: ["prompt", "expandedPrompt", "requirementDocument", "projectPlan"],
    previous: ["projectPlan"],
  },
  {
    kind: "projectArchitecture",
    promptRef: "sofia:starter:project-architecture",
    accumulated: ["prompt", "expandedPrompt", "requirementDocument", "projectPlan", "projectScope"],
    previous: ["projectScope"],
  },
];

export const DOCUMENT_KINDS = DOCUMENT_STEPS.map((s) => s.kind);

export const EPICS_STEP = {
  promptRef: "sofia:starter:epic-map",
  accumulated: ["prompt", ...DOCUMENT_KINDS] as DocumentInput[],
  previous: ["expandedPrompt"] as DocumentInput[],
};

export type EpicInput = "description" | "features" | "bdd";

export const USER_STORIES_STEP = {
  promptRef: "sofia:starter:user-stories",
  accumulated: ["description", "features", "bdd"] as EpicInput[],
  previous: ["description"] as EpicInput[],
};

export const BDD_STEP = {
  promptRef: "sofia:starter:map-bdd",
  accumulated: ["description", "features"] as EpicInput[],
  previous: ["description"] as EpicInput[],
};
