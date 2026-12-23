import { languageIdentity, modelMatchesLanguage, catalog, type CatalogModel } from "@handy-computer/models";

/** The three models OpenDictate offers (docs/designs/dictation.md, "Speech models on the computer"). */
const FIRST_CHOICE = "cohere-transcribe-2.0-nano";
const WIDEST = "whisper-large-v3-turbo";
const OFFERED = [FIRST_CHOICE, "parakeet-ultra", WIDEST];

export const isOffered = (model: CatalogModel) => OFFERED.includes(model.id);

/** The highest measured error over the languages; `null` when the model lacks one of them. */
const worstError = (model: CatalogModel, languages: string[]): number | null => {
  const errors = languages.map((l) =>
    modelMatchesLanguage(model, l) ? catalog.data.results[model.id]?.accuracy[languageIdentity(l)]?.error : undefined,
  );
  return errors.every((e) => e != null) ? Math.max(...(errors as number[])) : null;
};

/**
 * One recommendation. The package recommends among all its models, so with three of them left it
 * often names none. The smallest model wins when it speaks every language, being as accurate
 * as the larger ones there; otherwise the one with the fewest mistakes. Whisper knows the most
 * languages, so it stands in where nothing was measured.
 */
export const recommended = (languages: string[], offered: CatalogModel[]): CatalogModel | undefined => {
  const able = offered
    .map((model) => ({ model, error: worstError(model, languages) }))
    .filter((m): m is { model: CatalogModel; error: number } => m.error != null)
    .sort((a, b) => a.error - b.error);
  return (
    able.find((m) => m.model.id === FIRST_CHOICE)?.model ?? able[0]?.model ?? offered.find((m) => m.id === WIDEST)
  );
};
