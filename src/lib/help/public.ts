import { accountGuides } from "./guides/account";
import type { Guide } from "./types";

/** What a signed-out visitor can read: how to get in. */
export const guides: Guide[] = accountGuides.filter((g) => g.audience.includes("public"));
