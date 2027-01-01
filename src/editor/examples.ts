const EXAMPLE_ORDER = [
  "rectangle_wall",
  "open_rectangular_prism",
  "cylinder_wall",
  "cylinder",
  "dish",
  "carton",
  "box",
  "chevron",
  "smartphone_stand",
  "headphone_stand",
  "vase1",
  "vase2",
  "vase3",
  "vase4",
  "diamond_vase",
  "wave_wall",
  "sphere_wall",
  "ripple_wall",
  "maker_chip",
  "amateur_radio_maker_chip",
] as const;

declare const __EXAMPLE_FILES__: string[];
export const EXAMPLE_OPTIONS = EXAMPLE_ORDER.filter((key) =>
  __EXAMPLE_FILES__.includes(key + ".py"),
);

export type ExampleKey = (typeof EXAMPLE_ORDER)[number];

export const DEFAULT_EXAMPLE: ExampleKey = "vase2";

export async function loadExampleCode(example: ExampleKey): Promise<string> {
  const response = await fetch(
    `${import.meta.env.BASE_URL}example/${example}.py`,
  );
  if (!response.ok) {
    throw new Error(`Failed to load example "${example}"`);
  }
  return response.text();
}
