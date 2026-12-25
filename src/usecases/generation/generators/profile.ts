import { generateByField } from "./compact.js";
import { generateStructured } from "./structured.js";
import type { Generator, Profile } from "./types.js";

export function generatorFor(profile: Profile = "default"): Generator {
  if (typeof profile === "function") return profile;
  return profile === "compact" ? generateByField : generateStructured;
}
