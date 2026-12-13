// Fluxo completo como o D.E.C.K (ponte com o Dexie) e o Sofia (importa e exibe Markdown) usam o pacote.
// O "banco" guarda strings JSON, como o Dexie do deck; a ponte converte de/para os objetos tipados.
import { describe, expect, it } from "vitest";
import {
  DOCUMENT_KINDS,
  MockProvider,
  artifactToMarkdown,
  createState,
  exportProject,
  importProject,
  parseDocuments,
  retryArtifact,
  runPipeline,
  type DocumentKind,
  type PipelineState,
} from "../src/index.js";
import { BddSchema } from "../src/index.js";
import { fastOpts, stepOrRepair, validFor } from "./helpers.js";

/** O que o Dexie guarda: documentos e BDD como string JSON, texto parcial no mesmo campo enquanto gera. */
interface Row {
  id: string;
  title: string;
  prompt: string;
  lang: string;
  provider?: string;
  model?: string;
  docs: Partial<Record<DocumentKind, string>>;
  status: PipelineState["status"];
  errors: Record<string, string>;
  epics: {
    id: string;
    name: string;
    description: string;
    features: string[];
    bdd?: string;
    status: PipelineState["epics"][number]["status"];
    userStories: PipelineState["epics"][number]["userStories"];
  }[];
}

const toRow = (s: PipelineState, old?: Row): Row => ({
  id: s.id,
  title: s.title,
  prompt: s.prompt,
  lang: s.language,
  provider: s.provider,
  model: s.model,
  docs: {
    ...Object.fromEntries(DOCUMENT_KINDS.flatMap((k) => (s.documents[k] ? [[k, JSON.stringify(s.documents[k])]] : []))),
    // Em DOING, o parcial que já estava gravado não se perde.
    ...Object.fromEntries(DOCUMENT_KINDS.flatMap((k) => (!s.documents[k] && old?.docs[k] ? [[k, old.docs[k]]] : []))),
  },
  status: { ...s.status },
  errors: { ...s.errors },
  epics: s.epics.map((e) => ({ ...e, bdd: e.bdd ? JSON.stringify(e.bdd) : undefined })),
});

/** Lê o projeto: string JSON → objeto tipado. Texto parcial (JSON incompleto) não vira documento. */
function fromRow(row: Row): PipelineState {
  const state = createState({ id: row.id, title: row.title, prompt: row.prompt, language: row.lang, model: row.model });
  state.provider = row.provider;
  state.documents = parseDocuments(
    Object.fromEntries(DOCUMENT_KINDS.map((k) => [k, row.status[k] === "SUCCESS" ? row.docs[k] : undefined])),
  );
  state.status = { ...row.status };
  state.errors = { ...row.errors };
  state.epics = row.epics.map((e) => ({ ...e, bdd: e.bdd ? BddSchema.parse(JSON.parse(e.bdd)) : undefined }));
  return state;
}

/** Banco em memória + a ponte `generateProject` do deck. */
function makeDb(initial: PipelineState) {
  let row = toRow(initial);
  const writes: PipelineState["status"][] = [];
  return {
    get row() {
      return row;
    },
    writes,
    async generate(
      opts: Parameters<typeof runPipeline>[1],
      retry?: Parameters<typeof retryArtifact> extends [unknown, unknown, ...infer R] ? R : never,
    ) {
      const state = fromRow(row);
      const save = (s: PipelineState) => {
        row = toRow(structuredClone(s), row);
        writes.push({ ...s.status });
      };
      const partials: string[] = [];
      const full = {
        ...opts,
        onChange: save,
        onProgress: (kind: string, partial: string, epicId?: string) => {
          if (!epicId) partials.push(`${kind}:${partial.length}`);
        },
      };
      if (retry) await retryArtifact(state, full, ...retry);
      else await runPipeline(state, full);
      save(state);
      return { state, partials };
    },
  };
}

const seed = () =>
  createState({ title: "App de gastos", prompt: "controle de gastos pessoais", language: "pt-BR", model: "m" });

describe("fluxo do deck: gerar, persistir, falhar, retomar, exportar", () => {
  it("gera tudo, grava a cada mudança (strings) e relê como objetos tipados", async () => {
    const db = makeDb(seed());
    const { state, partials } = await db.generate(fastOpts(new MockProvider()));

    expect(state.status.projectArchitecture).toBe("SUCCESS");
    expect(partials.length).toBeGreaterThan(0); // o deck recebe texto parcial para a tela
    expect(db.writes.length).toBeGreaterThan(10); // um save por mudança de status
    expect(typeof db.row.docs.expandedPrompt).toBe("string"); // o banco continua guardando string

    const reloaded = fromRow(db.row);
    expect(reloaded.documents.expandedPrompt?.overview).toBeTruthy();
    expect(reloaded.epics[0]!.bdd?.features.length).toBeGreaterThan(0);
  });

  it("falha no meio, a tela mostra o erro; trocar de provedor retoma sem refazer o que já deu certo", async () => {
    const db = makeDb(seed());
    const broken = new MockProvider((call) => {
      if (stepOrRepair(call, "generate_project_scope_section"))
        throw Object.assign(new Error("sem crédito"), { status: 402 });
      return validFor(call);
    });
    const first = await db.generate(fastOpts(broken));
    expect(first.state.status.projectScope).toBe("FAILURE");
    expect(db.row.errors.projectScope).toMatch(/sem crédito/);
    expect(db.row.docs.projectPlan).toBeDefined(); // o que veio antes ficou salvo

    const good = new MockProvider();
    const second = await db.generate(fastOpts(good));
    expect(second.state.status.projectArchitecture).toBe("SUCCESS");
    expect(second.state.status.epics).toBe("SUCCESS");
    // Só o que faltava foi gerado: nenhum documento anterior ao escopo é pedido de novo.
    const asked = good.calls.map((c) => c.tool!.name);
    expect(asked).not.toContain("expand_project_description");
    expect(asked).not.toContain("generate_project_plan_section");
    expect(asked).toContain("generate_project_scope_section");
  });

  it("refazer só o BDD de um épico (botão de tentar de novo)", async () => {
    const db = makeDb(seed());
    await db.generate(fastOpts(new MockProvider()));
    const epicId = db.row.epics[0]!.id;
    const before = db.row.docs.projectPlan;

    const redo = new MockProvider();
    await db.generate(fastOpts(redo), ["bdd", epicId]);
    expect(redo.calls.map((c) => c.tool!.name)).toEqual(["generate_bdd_scenarios"]);
    expect(db.row.docs.projectPlan).toBe(before);
    expect(db.row.epics[0]!.status.bdd).toBe("SUCCESS");
  });

  it("perfil compact (modelo local pequeno) fecha o mesmo fluxo", async () => {
    const db = makeDb(seed());
    const { state } = await db.generate({ ...fastOpts(new MockProvider()), profile: "compact" });
    expect(state.status.epics).toBe("SUCCESS");
    expect(state.epics.every((e) => e.status.bdd === "SUCCESS" && e.status.userStories === "SUCCESS")).toBe(true);
  });
});

describe("export do deck → import no deck e no Sofia", () => {
  it("arquivo .json: reimporta no deck e o Sofia exibe tudo em Markdown", async () => {
    const db = makeDb(seed());
    await db.generate(fastOpts(new MockProvider()));

    const file = JSON.stringify(exportProject(fromRow(db.row))); // o download
    const imported = importProject(file); // deck e sofia

    expect(imported.id).not.toBe(db.row.id);
    for (const kind of DOCUMENT_KINDS) {
      const md = artifactToMarkdown(imported.documents[kind]!); // o Sofia mostra Markdown
      expect(md.length).toBeGreaterThan(20);
      expect(md).not.toContain("[object Object]");
    }
    expect(artifactToMarkdown(imported.epics[0]!.bdd!)).toContain("Cenários");
    // Reexportar o importado dá o mesmo conteúdo (ida e volta estável).
    expect(exportProject(imported).artifacts).toEqual(exportProject(fromRow(db.row)).artifacts);
  });

  it("arquivo antigo (v1, strings) ainda abre nos dois", async () => {
    const db = makeDb(seed());
    await db.generate(fastOpts(new MockProvider()));
    const v2 = JSON.parse(JSON.stringify(exportProject(fromRow(db.row))));
    const v1 = {
      ...v2,
      schemaVersion: 1,
      artifacts: v2.artifacts.map((a: { content: unknown }) => ({ ...a, content: JSON.stringify(a.content) })),
      epics: v2.epics.map((e: { bdd: unknown }) => ({ ...e, bdd: JSON.stringify(e.bdd) })),
    };
    const state = importProject(v1);
    expect(state.documents.projectPlan).toEqual(v2.artifacts[2].content);
    expect(artifactToMarkdown(state.documents.projectPlan!)).toContain("Tarefas");
  });
});
