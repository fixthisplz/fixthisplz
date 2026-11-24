/**
 * The colours a project can take: names of the dashboard's brand tokens (`--purple`…, `grey` being `--muted`), so
 * they follow the light and dark themes. Without Zod, so the dashboard bundles them alone.
 */
export const projectColors = ["purple", "orange", "green", "red", "grey"] as const;

export type ProjectColor = (typeof projectColors)[number];

/** The colour of a project created without one. */
export const DEFAULT_PROJECT_COLOR: ProjectColor = "purple";
