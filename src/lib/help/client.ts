import { accountGuides } from "./guides/account";
import { clientGuides } from "./guides/client";
import { sharedGuides } from "./guides/shared";
import type { Guide } from "./types";

/** Every guide a client can be shown. Never imports a staff guide file (help.test.ts checks). */
export const guides: Guide[] = [...clientGuides, ...sharedGuides, ...accountGuides].filter((g) => g.audience.includes("client"));
