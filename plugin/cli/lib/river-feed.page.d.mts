/** Reads a text once and answers for whatever is typed whether it has all of the words, in the singular or the plural. */
export function searchText(text: string): (typed: string) => boolean;
/** Filters the releases, covers and assets of a feed preview while somebody types. */
export function feedSearch(find: typeof searchText): void;
